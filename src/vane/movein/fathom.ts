import { canonicalJson } from '../../modules/import-kit/src/provenance/identity'
import { keptValue, pathAllowed, redactPath } from '../paths'
import type { AggregateRecord } from './aggregate-types'
import { csvRows, CsvSyntaxError } from './csv'
import { MoveinError, type SitePolicy } from './types'

// Fathom's daily Custom Export labels, plus the labels in its earlier dated CSVs.
// https://usefathom.com/docs/features/exporting
const columns: Record<string, string> = {
  date: 'day', timestamp: 'day',
  page: 'page', pathname: 'page', hostname: 'hostname',
  referrer: 'referrer', 'referrer hostname': 'referrer',
  'referrer pathname': 'discarded_referrer_path', 'referrer url': 'discarded_referrer_url',
  browser: 'browser', 'operating system': 'operating_system', 'device type': 'device_type',
  country: 'country', region: 'region', city: 'city', 'ai source': 'ai_source',
  'utm source': 'utm_source', 'utm campaign': 'utm_campaign', 'utm medium': 'utm_medium',
  'utm term': 'utm_term', 'utm content': 'utm_content',
  'event name': 'event_name', 'goal name': 'event_name', 'goal code': 'discarded_goal_code',
  currency: 'currency',
  pageviews: 'pageviews', 'page views': 'pageviews', views: 'pageviews',
  'site visitors': 'visitors', visitors: 'visitors', 'page visitors': 'uniques', uniques: 'uniques', visits: 'visits',
  'bounce rate': 'bounce_rate', 'avg time on site': 'avg_time_on_site', 'avg duration': 'avg_time_on_site',
  'avg time on page': 'avg_time_on_page',
  completions: 'completions', 'unique completions': 'unique_completions',
  value: 'event_value', 'event value': 'event_value', 'total value': 'event_value',
}
export const fathomNamedEventReports = ['Fathom.events', 'Fathom.byEventName', 'Fathom.byCurrencyAndEventName']

export function fathomEventTotals<T extends Pick<AggregateRecord, 'day' | 'report' | 'dimensions'>>(records: T[]): T[] {
  const group = (row: T) => canonicalJson([row.day, row.dimensions.event_name])
  const allCurrencies = new Set(records.filter(row => row.report === 'Fathom.byEventName').map(group))
  return records.filter(row => fathomNamedEventReports.includes(row.report) &&
    (row.report !== 'Fathom.byCurrencyAndEventName' || !allCurrencies.has(group(row))))
}

const countMetrics = new Set(['pageviews', 'visitors', 'uniques', 'visits', 'completions', 'unique_completions'])
const pageMetrics = new Set(['pageviews', 'visitors', 'uniques', 'visits', 'bounce_rate', 'avg_time_on_site', 'avg_time_on_page'])
const eventMetrics = new Set(['completions', 'unique_completions', 'event_value'])
const dimensionKeys = new Set(Object.values(columns).filter(key =>
  key !== 'day' && !key.startsWith('discarded_') && !pageMetrics.has(key) && !eventMetrics.has(key)))
function column(name: string) {
  const key = name.trim().toLowerCase().replaceAll('_', ' ')
  return Object.hasOwn(columns, key) ? columns[key]! : ''
}
const dailyDate = /^(\d{4}-\d{2}-\d{2})(?:[T ]00:00(?::00(?:\.0+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/

export function fathomReportName(keys: string[], isEvent: boolean) {
  const suffix = keys.slice().sort().map(key => key.split('_').map(word => word[0]!.toUpperCase() + word.slice(1)).join('')).join('And')
  if (isEvent && !keys.includes('event_name')) return 'Fathom.' + (suffix ? 'eventsBy' + suffix : 'eventTotals')
  return 'Fathom.' + (suffix ? 'by' + suffix : 'totals')
}

function dimension(key: string, value: string, policy: SitePolicy, fail: (code: string) => never) {
  if (!value) {
    if (key === 'event_name' || key === 'page') return fail('MISSING_DIMENSION')
    return value
  }
  if (key === 'currency') {
    if (!/^[a-z]{3}$/i.test(value)) return fail('INVALID_CURRENCY')
    return value.toUpperCase()
  }
  if (key === 'page') {
    if (/^https?:\/\//i.test(value)) {
      let url: URL
      try { url = new URL(value) } catch { return fail('INVALID_OR_EXCLUDED_PAGE') }
      if (url.username || url.password) return fail('INVALID_OR_EXCLUDED_PAGE')
      value = url.pathname
    }
    const path = redactPath(value.split(/[?#]/, 1)[0]!)
    if (!/^\/(?!\/)[^<>@\u0000-\u001f\\]{0,199}$/.test(path) || /%40/i.test(path) || !pathAllowed(policy, path)) {
      return fail('INVALID_OR_EXCLUDED_PAGE')
    }
    return path
  }
  if (key === 'referrer' || key === 'hostname') {
    // Referrer exports can contain full URLs. Only keep the hostname.
    if (key === 'referrer' && /^direct\/unknown$/i.test(value)) return 'Direct/unknown'
    let url: URL
    try { url = new URL(value.includes('://') ? value : 'https://' + value) }
    catch { return fail('INVALID_HOSTNAME') }
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password ||
        !/^(?:[a-z0-9-]+\.)+[a-z0-9-]{2,63}$/.test(url.hostname) || /^\d+(?:\.\d+){3}$/.test(url.hostname) ||
        url.hostname.length > 200) return fail('INVALID_HOSTNAME')
    return url.hostname
  }
  let decoded = value
  try { decoded = decodeURIComponent(value) } catch { /* Plain text may contain percent signs. */ }
  if (value.length > 100 || /[<>@\u0000-\u001f?#]/.test(decoded) || !keptValue(decoded)) {
    return fail('UNSUPPORTED_OR_PRIVATE_DIMENSION')
  }
  return value
}

function validMetrics(keys: string[], isEvent: boolean) {
  const allowed = isEvent ? eventMetrics : pageMetrics
  return keys.length > 0 && keys.every(key => allowed.has(key))
}

function metric(key: string, value: number, fail: (code: string) => never) {
  if (!Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER ||
      (key !== 'event_value' && value < 0) || (key === 'bounce_rate' && value > 100) ||
      (countMetrics.has(key) && !Number.isSafeInteger(value))) return fail('INVALID_METRIC')
  return value
}

/** Recheck every allowed field when the browser sends back a reviewed carry. */
export function validateFathomRecord(row: AggregateRecord, policy: SitePolicy): AggregateRecord {
  const fail = () => { throw new MoveinError('INVALID_FATHOM_REPORT') }
  if (typeof row.dimensions !== 'object' || typeof row.metrics !== 'object' ||
      Array.isArray(row.dimensions) || Array.isArray(row.metrics)) return fail()
  const keys = Object.keys(row.dimensions)
  const metrics = Object.keys(row.metrics)
  const isEvent = metrics.some(key => eventMetrics.has(key))
  if (row.report !== fathomReportName(keys, isEvent) ||
      (!isEvent && (keys.includes('event_name') || keys.includes('currency'))) || row.definitions.length || !validMetrics(metrics, isEvent) ||
      !keys.every(key => dimensionKeys.has(key))) return fail()
  for (const [key, value] of Object.entries(row.dimensions)) {
    if (dimension(key, value, policy, fail) !== value) return fail()
  }
  for (const [key, value] of Object.entries(row.metrics)) metric(key, value, fail)
  return { id: '', day: row.day, provider: 'fathom', report: row.report, dimensions: row.dimensions, metrics: row.metrics, definitions: [] }
}

export function readFathomCsv(text: string, policy: SitePolicy): AggregateRecord[] | null {
  // Leave the existing document readers in charge of other source formats.
  const firstLine = text.replace(/^\uFEFF/, '').split(/\r\n|[\r\n]/, 1)[0]!
  const hints = firstLine.split(',').map(value => column(value.replaceAll('"', '')))
  if (!hints.includes('day') || !hints.some(key => pageMetrics.has(key) || eventMetrics.has(key))) return null
  if (new TextEncoder().encode(text).length > 2_000_000) throw new MoveinError('DOCUMENT_TOO_LARGE')

  let rows: string[][]
  try {
    rows = csvRows(text.replace(/^\uFEFF/, ''), { strict: true })
  } catch (error) {
    if (error instanceof CsvSyntaxError) throw new MoveinError(`FATHOM_ROW_${error.row}_INVALID_CSV_QUOTES`)
    throw error
  }
  const header = rows.shift()!.map(column)
  const keys = header.filter(key => dimensionKeys.has(key))
  const measures = header.filter(key => pageMetrics.has(key) || eventMetrics.has(key))
  const isEvent = measures.some(key => eventMetrics.has(key))
  if (header.some(key => !key) || new Set(header).size !== header.length ||
      (!isEvent && (keys.includes('event_name') || keys.includes('currency'))) || !validMetrics(measures, isEvent)) {
    throw new MoveinError('FATHOM_UNSUPPORTED_OR_DUPLICATE_CSV_COLUMNS', 400,
      'Choose a daily Fathom Custom Export with one type of data, Pageviews or Events, and no unsupported or duplicate columns.')
  }
  if (!rows.length || rows.length > 500) throw new MoveinError('FATHOM_CSV_REQUIRES_1_TO_500_ROWS')

  const report = fathomReportName(keys, isEvent)
  const records = new Map<string, { record: AggregateRecord; sourceGroup: string }>()
  for (const [index, cells] of rows.entries()) {
    const fail = (code: string): never => { throw new MoveinError(`FATHOM_ROW_${index + 2}_${code}`) }
    if (cells.length !== header.length) fail('WRONG_COLUMN_COUNT')
    const fields = Object.fromEntries(header.map((key, i) => [key, cells[i]!.trim()]))
    const date = dailyDate.exec(fields.day ?? '')
    const day = date?.[1]
    if (!day || !Number.isFinite(Date.parse(day)) || new Date(day).toISOString().slice(0, 10) !== day) {
      throw new MoveinError(`FATHOM_ROW_${index + 2}_INVALID_DAILY_DATE`)
    }
    const dimensions = Object.fromEntries(keys.map(key => [key, dimension(key, fields[key]!, policy, fail)]))
    const metrics: Record<string, number> = {}
    for (const key of measures) {
      const raw = fields[key]!
      if (!raw) continue
      const numeric = key === 'bounce_rate' ? raw.replace(/%$/, '') : raw
      if (!/^-?\d+(?:\.\d+)?$/.test(numeric)) fail('INVALID_METRIC')
      metrics[key] = metric(key, Number(numeric), fail)
    }
    if (!validMetrics(Object.keys(metrics), isEvent)) fail('MISSING_METRICS')
    const id = canonicalJson([day, dimensions])
    const sourceGroup = canonicalJson(header.filter(key => keys.includes(key) || key.startsWith('discarded_')).map(key => fields[key]!))
    const prior = records.get(id)
    if (prior) {
      if (sourceGroup !== prior.sourceGroup || canonicalJson(metrics) !== canonicalJson(prior.record.metrics)) {
        fail('CONFLICTING_GROUP')
      }
      continue
    }
    records.set(id, { sourceGroup, record: { id: '', day, provider: 'fathom', report, dimensions, metrics, definitions: [] } })
  }
  return Array.from(records.values(), entry => entry.record)
}
