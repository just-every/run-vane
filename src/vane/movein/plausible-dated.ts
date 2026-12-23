import { localDate } from '../annotations'
import { clock } from '../clock'
import { publicTag } from '../paths'
import { localDay } from '../visitors'
import { csvRows } from './csv'
import { API_METRICS, apiReport, dimension, historyRow, number } from './plausible-history'
import { plausibleCurrency } from './plausible-definitions'
import { MoveinError, type SitePolicy } from './types'
import { withheldMark } from './withheld'
import type { AggregateRecord } from './aggregate-types'

// What a Plausible customer can take away with days in it: the CSVs of Site settings > Imports & exports > Export data,
// the dashboard export's visitors.csv, and a Stats API v2 answer that has time:day among its dimensions. Read on 2026-12-23:
// https://github.com/plausible/analytics/blob/master/lib/plausible/exports.ex (the columns of every file)
// https://github.com/plausible/docs/blob/master/docs/csv-import.md and docs/stats-api.md
interface Table { report: string; labels: Record<string, string>; counts: string[]; optional?: string[]; ignored?: string[] }
const VISIT = ['visitors', 'visits', 'visit_duration', 'bounces', 'pageviews']
const TABLES: Record<string, Table> = {
  visitors: { report: 'visitors', labels: {}, counts: VISIT },
  sources: { report: 'acquisition', labels: Object.fromEntries(['source', 'referrer', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'].map(k => [k, k])), counts: VISIT },
  // Plausible writes one arbitrary hostname for a path that exists on several, so the column says nothing about its counts.
  pages: { report: 'pages', labels: { page: 'page' }, counts: ['visitors', 'visits', 'pageviews'], optional: ['total_scroll_depth', 'total_scroll_depth_visits', 'total_time_on_page', 'total_time_on_page_visits'], ignored: ['hostname'] },
  entry_pages: { report: 'entry_pages', labels: { entry_page: 'entry_page' }, counts: ['visitors', 'entrances', 'visit_duration', 'bounces', 'pageviews'] },
  exit_pages: { report: 'exit_pages', labels: { exit_page: 'exit_page' }, counts: ['visitors', 'exits', 'visit_duration', 'bounces', 'pageviews'] },
  custom_events: { report: 'events', labels: { name: 'name', link_url: 'link_url', path: 'path' }, counts: ['visitors', 'events'] },
  custom_props: { report: 'propertyHistory', labels: { property: 'property', value: 'value' }, counts: ['visitors', 'events'] },
  locations: { report: 'locations', labels: { country: 'country_code', region: 'region_code', city: 'city_geoname_id' }, counts: VISIT },
  devices: { report: 'devices', labels: { device: 'device' }, counts: VISIT },
  browsers: { report: 'browser_versions', labels: { browser: 'browser', browser_version: 'browser_version' }, counts: VISIT },
  operating_systems: { report: 'operating_system_versions', labels: { operating_system: 'os', operating_system_version: 'os_version' }, counts: VISIT },
}
// The dashboard's own visitors.csv: averages and rates per day, with a row of zeros for a day without data.
const DASHBOARD = ['visitors', 'pageviews', 'visits', 'views_per_visit', 'bounce_rate', 'visit_duration']
// An empty first label is a visit without one. The others are left out when they are empty.
const UNLABELLED: Record<string, string> = { source: 'Direct / None', country_code: '(unknown)', device: '(not set)', browser: '(not set)', os: '(not set)', value: '(empty)' }
export interface PlausibleNotes { withheld_labels: number; days_without_data: number; engagement_rows: number; unfinished_day?: { day: string; rows: number; detail: string }; last_day?: { day: string; detail: string }; left_out: string[] }

const refuse = (code: string, message: string): never => { throw new MoveinError(code, 400, message) }
const same = (a: string[], b: string[]) => a.length === b.length && a.every(x => b.includes(x))

function tableOf(header: string[]): Table | null {
  return Object.values(TABLES).find(t => {
    const must = ['date', ...Object.keys(t.labels), ...t.counts], may = [...t.optional ?? [], ...t.ignored ?? []]
    return must.every(name => header.includes(name)) && header.every(name => must.includes(name) || may.includes(name))
  }) ?? null
}

/** Counts stay when a label looks personal. The mark in its place keeps rows apart, so nothing is added up. */
function reader(policy: SitePolicy, labelKey: string, notes: PlausibleNotes) {
  return (day: string, key: string, raw: string) => {
    try {
      if (raw.startsWith('(withheld ') || key.startsWith('utm_') && raw && raw !== '(not set)' && !publicTag(raw)) throw new Error()
      return dimension(raw, key, policy)
    } catch { notes.withheld_labels++; return withheldMark(labelKey, day, key, raw) }
  }
}

function finish(all: AggregateRecord[], notes: PlausibleNotes, policy: SitePolicy) {
  // Every export ends with the day it was made on, half counted. A later export states that day again.
  const today = localDay(clock(), policy.timeZone ?? 'UTC'), records = all.filter(r => r.day < today), open = all.length - records.length
  if (open) notes.unfinished_day = { day: today, rows: open, detail: 'This day is not over at the site, so Plausible is still counting it. These rows are not imported. Send a later export for them.' }
  if (!records.length) refuse('PLAUSIBLE_NO_ENDED_DAYS', open ? `Every row is on ${today}, which is not over yet. Export again tomorrow.` : 'This file holds no rows with a day.')
  // The file does not say when it was made, so one imported a day or more later can still end half counted.
  const last = records.reduce((day, r) => r.day > day ? r.day : day, '')
  if (!open) notes.last_day = { day: last, detail: 'If the export was made on this day, Plausible was still counting it, and the file does not say so. Then leave the rows of this day out and send them from a later export: a changed row for a held day needs an undo of its whole import.' }
  if (records.length > 20000) refuse('IMPORT_FILE_TOO_LARGE', `This file has ${records.length} rows. Nothing was saved. Send it in parts of about 1,000 rows, by month or quarter, and repeat the heading line in each.`)
  return { records, notes }
}

/** One dated Plausible CSV, recognised by its columns. Null when the text is not one. */
export function readPlausibleCsv(text: string, policy: SitePolicy, labelKey: string): { records: AggregateRecord[]; notes: PlausibleNotes } | null {
  const [header, ...rows] = csvRows(text.replace(/^\uFEFF/, ''))
  if (!header || new Set(header).size !== header.length) return null
  const daily = same(header, ['date', ...DASHBOARD]), table = tableOf(header)
  if (!daily && !table) {
    if (header.length > 1 && (header[0] === 'name' || header[0] === 'property' && header[1] === 'value') && header.slice(1).some(name => ['visitors', 'unique_conversions', 'unique_entrances', 'unique_exits'].includes(name)))
      refuse('PLAUSIBLE_CSV_UNDATED', 'This is a file of Plausible\'s dashboard export. It holds one total for the whole period, and days cannot be recovered from it. Use Site settings > Imports & exports > Export data, whose imported_*.csv files have a date on every row, or a Stats API v2 answer with time:day among its dimensions.')
    return null
  }
  const notes: PlausibleNotes = { withheld_labels: 0, days_without_data: 0, engagement_rows: 0, left_out: [] }, label = reader(policy, labelKey, notes), records: AggregateRecord[] = []
  const at = Object.fromEntries(header.map((name, i) => [name, i])), measures = daily ? DASHBOARD : [...table!.counts, ...table!.optional ?? []].filter(name => header.includes(name))
  for (const name of table?.ignored ?? []) if (header.includes(name)) notes.left_out.push(`column ${name}: Plausible names one hostname for a path that exists on several`)
  rows.forEach((cells, index) => {
    const line = index + 2, repeated = cells.length === header.length && cells.every((c, i) => c === header[i])
    if (repeated) return
    if (cells.length !== header.length) refuse('PLAUSIBLE_CSV_ROW', `Row ${line} has ${cells.length} cells and the heading has ${header.length}. Send the file as Plausible made it.`)
    const day = cells[at.date!]!
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) refuse('PLAUSIBLE_CSV_DATE', `Row ${line} has no day like 2026-01-31.${daily ? ' Export the period by day.' : ''}`)
    const metrics: Record<string, number> = {}, dimensions: Record<string, string> = {}
    for (const name of measures) {
      const raw = cells[at[name]!]!
      if (raw === '' || raw === '\\N' || raw === 'null') continue // unknown, never zero
      // The dashboard gives an average visit in visit_duration, these files the seconds of all visits together.
      const metric = !daily && name === 'visit_duration' ? 'total_visit_duration' : name
      try { if (!/^\d+(?:\.\d+)?$/.test(raw)) throw new Error(); metrics[metric] = number(Number(raw), metric) } catch { refuse('PLAUSIBLE_CSV_NUMBER', `Row ${line}, column ${name} is not a plain number.`) }
    }
    if (daily && Object.values(metrics).every(n => n === 0)) { notes.days_without_data++; return }
    // Plausible's own record of time and scrolling, which its reports never show as an event.
    if (table?.report === 'events' && cells[at.name!] === 'engagement') { notes.engagement_rows++; return }
    if (daily || !Object.keys(table!.labels).length) dimensions.date = day
    Object.entries(table?.labels ?? {}).forEach(([column, key], place) => {
      const raw = cells[at[column]!]!, empty = raw === '' || raw === '\\N' || key === 'city_geoname_id' && raw === '0'
      if (!empty) dimensions[key] = label(day, key, raw)
      else if (place === 0 || key === 'value' || key.endsWith('_version')) dimensions[key] = UNLABELLED[key] ?? ''
    })
    records.push(historyRow(localDate(day), daily ? 'visitors' : table!.report, dimensions, metrics))
  })
  return finish(records, notes, policy)
}

/** One Stats API v2 answer as Plausible returned it, with time:day among the dimensions of its query. */
export function readPlausibleAnswer(input: any, policy: SitePolicy, labelKey: string): { records: AggregateRecord[]; notes: PlausibleNotes } | null {
  const query = input?.query, dims = query?.dimensions, keys = query?.metrics
  if (!Array.isArray(input?.results) || !Array.isArray(dims) || !Array.isArray(keys) || !Array.isArray(query.date_range)) return null
  const time = dims.indexOf('time:day')
  if (time < 0) refuse('PLAUSIBLE_ANSWER_UNDATED', 'This Stats API answer has no days in it, and Vane cannot recover them. Ask again with "time:day" first among the dimensions.')
  if (query.filters?.length) refuse('PLAUSIBLE_ANSWER_FILTERED', 'This answer was filtered, so its counts leave visits out that nobody could see later. Ask without filters and add what you filtered by as a dimension.')
  if (query.include?.imports && input.meta?.imports_included === false) refuse('PLAUSIBLE_ANSWER_WITHOUT_IMPORTS', 'Plausible could not include the history imported into it in this query. Ask for one dimension beside time:day, or ask without include.imports and only for days Plausible counted itself.')
  const rest = dims.filter((_: unknown, i: number) => i !== time), found = apiReport(rest)
  if (!found || !keys.length || !keys.every((k: unknown) => API_METRICS.includes(String(k)))) refuse('PLAUSIBLE_ANSWER', 'Vane does not know a dimension or metric of this answer. Use the names in Plausible\'s Stats API v2, at most three dimensions beside time:day, and no hours, weeks or months.')
  const notes: PlausibleNotes = { withheld_labels: 0, days_without_data: 0, engagement_rows: 0, left_out: [] }, label = reader(policy, labelKey, notes)
  const { limit, offset } = query.pagination ?? {}, total = input.meta?.total_rows, last = (offset ?? 0) + input.results.length
  if (Number.isSafeInteger(total) ? total > last : input.results.length > 0 && input.results.length === limit) notes.left_out.push(`${Number.isSafeInteger(total) ? `${total - last} more rows` : 'possibly more rows'} of this answer: ask for the next page with pagination.offset ${last}`)
  const records = input.results.map((row: any): AggregateRecord => {
    if (!Array.isArray(row?.dimensions) || row.dimensions.length !== dims.length || !Array.isArray(row.metrics) || row.metrics.length !== keys.length) refuse('PLAUSIBLE_ANSWER', 'Rows of this answer do not match its query. Send the answer as Plausible returned it.')
    const day = localDate(row.dimensions[time]), dimensions: Record<string, string> = found!.fixed, metrics: Record<string, number> = {}, labels = { ...dimensions }
    rest.forEach((name: string) => { const key = found!.keys[name]!; labels[key] = label(day, key, String(row.dimensions[dims.indexOf(name)] ?? '') || (UNLABELLED[key] ?? '')) })
    if (!rest.length) labels.date = day
    keys.forEach((key: string, i: number) => {
      const value = row.metrics[i]
      if (value === null || value === undefined) return // unknown, never zero
      if (key.endsWith('revenue')) { labels.currency = plausibleCurrency(value.currency); metrics[key] = number(value.value, key) } else metrics[key] = number(value, key)
    })
    return historyRow(day, found!.name, labels, metrics)
  })
  return finish(records, notes, policy)
}
