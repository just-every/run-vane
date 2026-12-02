import { domainToUnicode } from 'node:url'
import { localDate } from '../annotations'
import { insist, VaneError } from '../core'
import { pathAllowed, redactPath, storedPath } from '../paths'
import { canonicalJson } from '../../modules/import-kit/src/provenance/identity'
import type { AggregateRecord } from './aggregate-types'
import { csvRows } from './csv'
import type { SitePolicy } from './types'

export const SITE_EXPORT_MAX_ROWS = 20_000
const traffic = ['visitors', 'visits', 'visit_duration', 'bounces', 'pageviews']
const tables = {
  visitors: { dimensions: [], metrics: traffic },
  sources: { dimensions: ['source', 'referrer', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'], metrics: traffic },
  pages: { dimensions: ['hostname', 'page'], metrics: ['visits', 'visitors', 'pageviews'], optional: ['total_scroll_depth', 'total_scroll_depth_visits', 'total_time_on_page', 'total_time_on_page_visits'] },
  entry_pages: { dimensions: ['entry_page'], metrics: ['visitors', 'entrances', 'visit_duration', 'bounces', 'pageviews'] },
  exit_pages: { dimensions: ['exit_page'], metrics: ['visitors', 'visit_duration', 'exits', 'bounces', 'pageviews'] },
  custom_events: { dimensions: ['name', 'link_url', 'path'], metrics: ['visitors', 'events'] },
  custom_props: { dimensions: ['property', 'value'], metrics: ['visitors', 'events'] },
  locations: { dimensions: ['country', 'region', 'city'], metrics: traffic },
  devices: { dimensions: ['device'], metrics: traffic },
  browsers: { dimensions: ['browser', 'browser_version'], metrics: traffic },
  operating_systems: { dimensions: ['operating_system', 'operating_system_version'], metrics: traffic },
} satisfies Record<string, { dimensions:string[]; metrics:string[]; optional?:string[] }>
type Table = keyof typeof tables
type Spec = { dimensions:string[]; metrics:string[]; optional?:string[] }
const prefix = 'Plausible.imported_'
const limit = 2048
const reasons = {
  plausible_site_date: 'Date is invalid or outside the export range.',
  plausible_site_fields: 'Row does not match the CSV columns.',
  plausible_site_text: 'A dimension exceeds the text limit or contains private text, a raw query or a fragment.',
  plausible_site_path: 'Path needs redaction, rewriting or is excluded by the site.',
  plausible_site_metric: 'A metric is not a non-negative safe integer.',
  duplicate: 'Identical aggregate already occurs in this file.',
  conflicting_duplicate: 'Multiple rows have the same date and dimensions with different metrics.',
} as const
type Reason = keyof typeof reasons
export type PlausibleSiteReceipt = {
  files: { file:string; rows:number; held:number }[]
  omitted: { file:string; row:number; reason:Reason }[]
}
const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
export const siteExportReason = (reason: Reason) => reasons[reason]

export function siteExportName(file: string) {
  const m = /^imported_([a-z_]+)_(\d{8})_(\d{8})\.csv$/.exec(file)
  if (!m || !Object.hasOwn(tables, m[1]!)) return
  const date = (value: string) => value.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3')
  return { table: m[1] as Table, first:date(m[2]!), last:date(m[3]!) }
}

export function isPlausibleSiteReport(report: unknown): report is string {
  return typeof report === 'string' && report.startsWith(prefix) && Object.hasOwn(tables, report.slice(prefix.length))
}

function safeDimensions(values: Record<string, unknown>, spec: Spec, policy: SitePolicy) {
  insist(Object.keys(values).length === spec.dimensions.length, 'plausible_site_fields', reasons.plausible_site_fields)
  const clean: Record<string, string> = {}
  for (const key of spec.dimensions) {
    const value = values[key]
    insist(typeof value === 'string' && value.length <= limit && !/[<>@?#\u0000-\u001f\u007f]|%40/i.test(value) &&
      (key === 'city' || key.endsWith('_version') || !/\b\d[\d ().-]{5,}\d\b/.test(value)),
      'plausible_site_text', reasons.plausible_site_text)
    if (value && ['page', 'entry_page', 'exit_page', 'path'].includes(key)) {
      insist(/^\/(?!\/)[^\s]*$/.test(value) && storedPath(policy, value) === value && pathAllowed(policy, value),
        'plausible_site_path', reasons.plausible_site_path)
    }
    if (value && (key === 'link_url' || key === 'referrer' || value.startsWith('/') || /^https?:\/\//i.test(value))) {
      // Referrers can omit the scheme. Redact the path without treating a hostname as an identifier.
      const label = value.replace(/^(?:https?:\/\/)?[^/]+/i, '')
      insist(redactPath(label) === label, 'plausible_site_path', reasons.plausible_site_path)
    }
    clean[key] = value
  }
  return clean
}

function safeMetrics(values: Record<string, unknown>, spec: Spec) {
  insist(spec.metrics.every(key => Object.hasOwn(values, key)), 'plausible_site_fields', reasons.plausible_site_fields)
  const clean: Record<string, number> = {}
  for (const [key, value] of Object.entries(values)) {
    insist(spec.metrics.includes(key) || spec.optional?.includes(key), 'plausible_site_fields', reasons.plausible_site_fields)
    insist(typeof value === 'number' && Number.isSafeInteger(value) && value >= 0, 'plausible_site_metric', reasons.plausible_site_metric)
    clean[key] = value
  }
  return clean
}

function record(day: string, table: Table, dimensions: Record<string,string>, metrics: Record<string,number>): AggregateRecord {
  return { id:'', day, provider:'plausible', report:prefix+table, dimensions, metrics, definitions:[] }
}

export function validatePlausibleSiteRow(raw: AggregateRecord, policy: SitePolicy) {
  insist(raw.provider === 'plausible' && isPlausibleSiteReport(raw.report) && raw.definitions.length === 0 &&
    isObject(raw.dimensions) && isObject(raw.metrics), 'plausible_site_row', 'Invalid full-history report row.')
  const table = raw.report.slice(prefix.length) as Table, spec = tables[table]
  return record(localDate(raw.day), table, safeDimensions(raw.dimensions, spec, policy), safeMetrics(raw.metrics, spec))
}

export function countSiteExport(receipt: PlausibleSiteReceipt) {
  const counts = new Map(receipt.files.map(({file, rows, held}) => [file, {in:rows, carried:rows-held, reportedNotCarried:held}]))
  for (const issue of receipt.omitted) {
    const count = counts.get(issue.file)!
    count.carried--
    count.reportedNotCarried++
  }
  return Object.fromEntries(counts)
}

export function siteExportReconciliation(receipt: PlausibleSiteReceipt) {
  const codes = new Set(receipt.omitted.map(issue => issue.reason))
  return {...receipt, counts:countSiteExport(receipt), reasons:Object.fromEntries([...codes].map(code => [code, reasons[code]]))}
}

export function readPlausibleSiteReceipt(value: unknown, records: AggregateRecord[]): PlausibleSiteReceipt {
  const invalid = 'Invalid full-history import receipt.'
  insist(isObject(value) && Array.isArray(value.files) && value.files.length <= Object.keys(tables).length &&
    Array.isArray(value.omitted) && value.omitted.length <= SITE_EXPORT_MAX_ROWS, 'plausible_site_receipt', invalid)
  const known = new Map<string, number>()
  const files = value.files.map((f: unknown) => {
    insist(isObject(f) && typeof f.file === 'string' && siteExportName(f.file) && !known.has(f.file) &&
      typeof f.rows === 'number' && Number.isSafeInteger(f.rows) && f.rows >= 0 &&
      typeof f.held === 'number' && Number.isSafeInteger(f.held) && f.held >= 0 && f.held <= f.rows,
      'plausible_site_receipt', invalid)
    known.set(f.file, f.rows)
    return {file:f.file, rows:f.rows, held:f.held}
  })
  const seen = new Set<string>()
  const omitted = value.omitted.map((o: unknown) => {
    insist(isObject(o) && typeof o.file === 'string' && known.has(o.file) && typeof o.row === 'number' &&
      Number.isSafeInteger(o.row) && o.row > 0 && o.row <= known.get(o.file)! &&
      typeof o.reason === 'string' && Object.hasOwn(reasons, o.reason) && !seen.has(o.file+':'+o.row),
      'plausible_site_receipt', invalid)
    seen.add(o.file+':'+o.row)
    return {file:o.file, row:o.row, reason:o.reason as Reason}
  })
  const counts = countSiteExport({files, omitted}), byReport = new Map<string, number>()
  for (const r of records) byReport.set(r.report, (byReport.get(r.report) ?? 0)+1)
  insist(files.reduce((sum, f) => sum+f.rows, 0) <= SITE_EXPORT_MAX_ROWS &&
    files.length === new Set(files.map(f => siteExportName(f.file)!.table)).size &&
    files.every(f => counts[f.file]!.carried === (byReport.get(prefix+siteExportName(f.file)!.table) ?? 0)) &&
    Object.values(counts).reduce((sum, count) => sum+count.carried, 0) === records.length,
    'plausible_site_receipt', invalid)
  return {files, omitted}
}

export function siteExportHeld(receipt: PlausibleSiteReceipt, removed: AggregateRecord[]) {
  const counts = new Map<string, number>()
  for (const r of removed) counts.set(r.report, (counts.get(r.report) ?? 0)+1)
  return {...receipt, files:receipt.files.map(f => ({...f, held:f.held+(counts.get(prefix+siteExportName(f.file)!.table) ?? 0)}))}
}

export function parsePlausibleSiteExport(files: unknown, policy: SitePolicy, origin: string, archiveName: unknown) {
  const host = new URL(origin).hostname
  const source = typeof archiveName === 'string' && /^(.+)_\d{8}\.zip$/i.exec(archiveName)?.[1]?.toLowerCase()
  insist([host, domainToUnicode(host)].some(name => name.replaceAll('.', '_') === source),
    'plausible_zip_site', 'Choose the original Plausible ZIP for the selected site. Its filename includes the source domain.')
  insist(isObject(files), 'plausible_site_export', 'Upload the Plausible site settings ZIP.')
  const receipt: PlausibleSiteReceipt = {files:[], omitted:[]}
  const records: AggregateRecord[] = []
  const seenTables = new Set<Table>()
  let total = 0, range = ''
  for (const [file, text] of Object.entries(files).sort(([a], [b]) => a.localeCompare(b))) {
    const name = siteExportName(file)
    insist(name && typeof text === 'string' && !seenTables.has(name.table), 'plausible_site_export', 'Use the original Plausible site settings CSV names.')
    const {table, first, last} = name, spec: Spec = tables[table]
    seenTables.add(table)
    insist(localDate(first) <= localDate(last) && (!range || range === first+last), 'plausible_site_export', 'The reports must share one export date range.')
    range = first+last
    let parsedRows: string[][]
    try { parsedRows = csvRows(text.replace(/^\uFEFF/, ''), true) }
    catch (error) {
      if (!(error instanceof SyntaxError)) throw error
      insist(false, 'plausible_site_schema', file+' has malformed CSV quoting. Nothing was imported.')
    }
    const [header, ...source] = parsedRows
    const required = ['date', ...spec.dimensions, ...spec.metrics]
    insist(header && new Set(header).size === header.length && required.every(key => header.includes(key)) &&
      header.every(key => required.includes(key) || spec.optional?.includes(key)),
      'plausible_site_schema', file+' has unsupported CSV headers. Nothing was imported.')
    total += source.length
    insist(total <= SITE_EXPORT_MAX_ROWS, 'plausible_site_rows', 'A full-history review accepts up to 20,000 source rows. Nothing was imported.', 413)
    receipt.files.push({file, rows:source.length, held:0})
    const positions = new Map<string, {record:AggregateRecord; rows:number[]; metrics:string; conflicts:boolean}>()
    source.forEach((cells, index) => {
      const row = index+1
      let parsed: AggregateRecord
      try {
        insist(cells.length === header.length, 'plausible_site_fields', reasons.plausible_site_fields)
        const values = Object.fromEntries(header.map((key,i) => [key, cells[i]!]))
        const date = values.date!
        insist(/^\d{4}-\d{2}-\d{2}$/.test(date) && date >= first && date <= last &&
          Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date,
          'plausible_site_date', reasons.plausible_site_date)
        const dims = Object.fromEntries(spec.dimensions.map(key => [key, values[key]]))
        const metrics = Object.fromEntries(header.filter(k => k !== 'date' && !spec.dimensions.includes(k))
          .map(key => [key, /^\d+$/.test(values[key]!) ? Number(values[key]) : NaN]))
        parsed = record(date, table, safeDimensions(dims, spec, policy), safeMetrics(metrics, spec))
      } catch (error) {
        if (!(error instanceof VaneError) || !Object.hasOwn(reasons, error.code)) throw error
        receipt.omitted.push({file, row, reason:error.code as Reason})
        return
      }
      const key = canonicalJson([parsed.day, parsed.dimensions]), metrics = canonicalJson(parsed.metrics)
      const prior = positions.get(key)
      if (!prior) positions.set(key, {record:parsed,rows:[row],metrics,conflicts:false})
      else {
        prior.rows.push(row)
        if (prior.metrics !== metrics) prior.conflicts = true
      }
    })
    for (const entry of positions.values()) {
      if (!entry.conflicts) records.push(entry.record)
      const rejected = entry.conflicts ? entry.rows : entry.rows.slice(1)
      for (const row of rejected) receipt.omitted.push({file,row,reason:entry.conflicts?'conflicting_duplicate':'duplicate'})
    }
  }
  receipt.omitted.sort((a,b) => a.file.localeCompare(b.file) || a.row-b.row)
  return { records, receipt }
}
