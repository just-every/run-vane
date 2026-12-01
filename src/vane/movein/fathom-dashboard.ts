import { VaneError } from '../core'
import { cleanCurrency } from '../ecommerce'
import { keptValue, pathAllowed, redactPath, storedPath } from '../paths'
import { eventName } from '../properties'
import type { AggregateRecord, ImportedDefinition } from './aggregate-types'
import { csvRows } from './csv'
import type { SitePolicy } from './types'

export const fathomSource = 'Fathom Events CSV'

export function isFathomDashboardReport(report: unknown): report is Report {
  return reports.some(candidate => candidate === report)
}
const reports = ['Fathom.traffic', 'Fathom.breakdown', 'Fathom.events'] as const
type Report = typeof reports[number]
type Row = Omit<AggregateRecord, 'id'>

const dimensions = [
  'page', 'entry_page', 'exit_page', 'domain', 'referrer', 'source', 'ref', 'country', 'region',
  'city', 'browser', 'device_type', 'operating_system', 'ai_source', 'utm_campaign', 'utm_source',
  'utm_medium', 'utm_term', 'utm_content',
] as const
const trafficCounts = ['pageviews', 'visitors', 'unique_pageviews', 'visits']
const eventCounts = ['completions', 'unique_completions']
const trafficMeasures = ['bounce_rate', 'avg_time_on_site']
const eventMeasures = ['conversion_rate', 'revenue']
const aliases: Record<string, string> = {
  timestamp: 'date', day: 'date', views: 'pageviews', page_views: 'pageviews',
  site_visitors: 'visitors', unique_visitors: 'visitors', uniques: 'unique_pageviews',
  avg_duration: 'avg_time_on_site', average_time_on_site: 'avg_time_on_site',
  path: 'page', pathname: 'page', referrer_hostname: 'referrer', referrer_url: 'referrer',
  country_code: 'country', device: 'device_type', os: 'operating_system', ai: 'ai_source',
  name: 'event_name', event: 'event_name', event_completions: 'completions', conversions: 'completions',
  unique_conversions: 'unique_completions', value_in_cents: 'value_cents', event_value_in_cents: 'value_cents',
  event_value_cents: 'value_cents', total_value_cents: 'value_cents', revenue_cents: 'value_cents',
  value: 'revenue', event_value: 'revenue', total_value: 'revenue', currency_code: 'currency',
}
const breakdownAliases: Record<string, string> = {
  campaign: 'utm_campaign', medium: 'utm_medium', term: 'utm_term', content: 'utm_content',
}
const invalid = (message: string): never => { throw new VaneError('INVALID_FATHOM_CSV', message) }
const object = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value))

function sourceDay(value: unknown) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
      !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value)
    return invalid('Choose Daily grouping in Fathom or enter the dashboard CSV’s source date.')
  return value
}

function label(key: string, value: unknown, policy: SitePolicy): string {
  if (typeof value !== 'string' || value.length > 200 || /[<>@\u0000-\u001f\u007f]/.test(value))
    return invalid('A Fathom breakdown contains an invalid or personal label.')
  if (key === 'event_name') return eventName(value)
  if (key === 'currency') return cleanCurrency(value)
  if (key === 'page' || key === 'entry_page' || key === 'exit_page') {
    if (!/^\/(?!\/)[^?#\s]*$/.test(value) || !pathAllowed(policy, value) || storedPath(policy, value) !== value)
      return invalid('A Fathom page falls outside this site’s path and privacy settings.')
  } else if (key === 'referrer' || key === 'domain') {
    if (!value || (key === 'referrer' && /^(?:\(direct\)|direct(?: \/ none)?)$/i.test(value))) return value
    if (!/^(?:[a-z0-9-]+\.)+[a-z0-9-]{2,63}$/i.test(value) || /^(?:\d+\.){3}\d+$/.test(value))
      return invalid('Fathom domains and referrers must have a hostname.')
    return value.toLowerCase()
  } else if (value && (!keptValue(value) || redactPath(value) !== value || /[?#]/.test(value))) {
    return invalid('A Fathom breakdown contains an invalid or personal label.')
  }
  return value
}

function row(report: Report, day: unknown, rawDimensions: unknown, rawMetrics: unknown, policy: SitePolicy): Row {
  if (!object(rawDimensions) || !object(rawMetrics)) return invalid('A Fathom report row is invalid.')
  const events = report === 'Fathom.events'
  const allowed = events ? ['event_name', 'currency'] : report === 'Fathom.breakdown' ? dimensions : []
  const cleanDimensions: Record<string, string> = {}
  for (const [key, value] of Object.entries(rawDimensions)) {
    if (!(allowed as readonly string[]).includes(key)) return invalid('A Fathom report dimension is unsupported.')
    cleanDimensions[key] = label(key, value, policy)
  }
  if (report === 'Fathom.breakdown' && !Object.keys(cleanDimensions).length)
    return invalid('Select at least one supported dimension for a Fathom traffic breakdown.')
  const counts = events ? eventCounts : trafficCounts
  const measures = events ? eventMeasures : trafficMeasures
  const metrics: Record<string, number> = {}
  for (const [key, value] of Object.entries(rawMetrics)) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 ||
        !(counts.includes(key) ? Number.isSafeInteger(value) : measures.includes(key) && value <= 1e10) ||
        (key === 'revenue' && Math.round(value * 100) / 100 !== value))
      return invalid('A Fathom count or value is invalid.')
    metrics[key] = value
  }
  if (!(events ? Number.isSafeInteger(metrics.completions) : trafficCounts.some(key => key in metrics)))
    return invalid('Include Completions for events or a traffic count for pageviews.')
  const definitions: ImportedDefinition[] = []
  if (events) {
    const name = eventName(cleanDimensions.event_name)
    if ((metrics.revenue ?? 0) > 0 && !cleanDimensions.currency)
      return invalid('Enter the Fathom source currency for event values.')
    const revenue = metrics.revenue !== undefined && Boolean(cleanDimensions.currency)
    definitions.push({ name, event: name, kind: revenue ? 'revenue' : 'event',
      currency: cleanDimensions.currency ?? policy.currency ?? 'USD', source: fathomSource })
  }
  return { provider: 'fathom', report, day: sourceDay(day), dimensions: cleanDimensions, metrics, definitions }
}

function readCsv(csv: unknown, report: Report, options: Record<string, unknown>, policy: SitePolicy): Row[] {
  if (csv === undefined || csv === '') return []
  if (typeof csv !== 'string') return invalid('Upload a Fathom CSV file.')
  let parsed: string[][]
  try {
    parsed = csvRows(csv.replace(/^\uFEFF/, ''), { strict: true })
  } catch {
    return invalid('The Fathom CSV has a malformed quoted cell.')
  }
  const [header, ...data] = parsed
  if (!header || !data.length) return invalid('The Fathom CSV has no report rows.')
  const keys = header.map(cell => {
    if (cell.trim() === '_value') return 'value_cents'
    const key = cell.trim().toLowerCase().replaceAll(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')
    if (report === 'Fathom.breakdown' && Object.hasOwn(breakdownAliases, key)) return breakdownAliases[key]!
    return Object.hasOwn(aliases, key) ? aliases[key]! : key
  })
  const events = report === 'Fathom.events'
  const allowed = ['date', ...(events ? ['event_name', 'currency', 'value_cents', ...eventCounts, ...eventMeasures]
    : [...trafficCounts, ...trafficMeasures, ...(report === 'Fathom.breakdown' ? dimensions : [])])]
  if (keys.some(key => !allowed.includes(key)) || new Set(keys).size !== keys.length ||
      (keys.includes('revenue') && keys.includes('value_cents')))
    return invalid('The Fathom CSV has unsupported or duplicate columns. No rows were imported. Check the selected report or fields.')
  if (data.length > 500) return invalid('Upload at most 500 Fathom report rows per review.')
  const rows: Row[] = []
  const referrers = new Map<string, { row: Row; sourceLabels: Set<string> }>()
  for (const cells of data) {
    if (cells.length !== keys.length) return invalid('A Fathom CSV row does not match its header.')
    const values = Object.fromEntries(keys.map((key, i) => [key, cells[i]!.trim()]))
    const day = keys.includes('date') ? values.date : options.day
    const details: Record<string, unknown> = {}
    if (values.currency) details.currency = values.currency
    const metrics: Record<string, number> = {}
    for (const key of keys) {
      const value = values[key]!
      if (key === 'date' || key === 'currency') continue
      if (key === 'event_name' || dimensions.some(d => d === key)) {
        // Keep referring hostnames only, even when a source CSV includes the full URL.
        if (key === 'referrer' && /^https?:\/\//i.test(value)) {
          const url = URL.parse(value)
          if (!url || url.username || url.password) return invalid('The Fathom CSV contains an invalid referrer.')
          details[key] = url.hostname
        } else details[key] = value
        continue
      }
      if (value === '') continue
      const cents = key === 'value_cents' || key === 'revenue' && options.valueUnit === 'cents'
      if (!/^\d+(?:\.\d+)?%?$/.test(value) ||
          (value.endsWith('%') && !key.endsWith('_rate')) ||
          (cents && !/^\d+$/.test(value)))
        return invalid('Use numeric counts and values in the Fathom CSV.')
      const number = Number(value.replace(/%$/, ''))
      // Fathom tracking values are in cents. Plain Value/Revenue columns use
      // currency units unless the upload identifies them as cents.
      if (key === 'value_cents' || key === 'revenue') {
        if (!details.currency && (number > 0 || key === 'value_cents')) {
          if (!options.currency) return invalid('Enter the Fathom source currency for event values.')
          details.currency = options.currency
        }
        metrics.revenue = cents ? number / 100 : number
      } else metrics[key] = number
    }
    const clean = row(report, day, details, metrics, policy)
    const sourceReferrer = values.referrer
    if (sourceReferrer) {
      const group = JSON.stringify([clean.day, clean.dimensions])
      const previous = referrers.get(group)
      if (previous) {
        if (previous.sourceLabels.has(sourceReferrer)) return invalid('The same Fathom referrer row appears twice.')
        // Pageviews are additive across referrer URLs. Visitor counts and
        // rates cannot be reconstructed for the hostname from those rows.
        const sum = previous.row.metrics.pageviews! + clean.metrics.pageviews!
        if (Object.keys(previous.row.metrics).length !== 1 || Object.keys(clean.metrics).length !== 1 ||
            !Number.isSafeInteger(sum))
          return invalid('Multiple Fathom referrer URLs share a hostname. Export Pageviews alone for this breakdown.')
        previous.row.metrics.pageviews = sum
        previous.sourceLabels.add(sourceReferrer)
        continue
      }
      referrers.set(group, { row: clean, sourceLabels: new Set([sourceReferrer]) })
    }
    rows.push(clean)
  }
  return rows
}

export function normalizeFathom(input: unknown, policy: SitePolicy): Row[] | null {
  if (!object(input)) return null
  if (input.format === 'vane-fathom-normalized/1') {
    if (!Array.isArray(input.records)) return invalid('The reviewed Fathom rows are invalid.')
    return input.records.map(r => {
      if (r?.provider !== 'fathom' || !isFathomDashboardReport(r?.report)) return invalid('The reviewed Fathom report type is invalid.')
      return row(r.report, r.day, r.dimensions, r.metrics, policy)
    })
  }
  if (input.format !== 'vane-fathom-csv/1') return null
  const { valueUnit } = input
  if (valueUnit !== undefined && valueUnit !== 'currency' && valueUnit !== 'cents')
    return invalid('Choose currency units or cents for the Fathom Value column.')
  const rows = [
    ...readCsv(input.traffic, 'Fathom.traffic', input, policy),
    ...readCsv(input.breakdown, 'Fathom.breakdown', input, policy),
    ...readCsv(input.events, 'Fathom.events', input, policy),
  ]
  if (!rows.length || rows.length > 500) return invalid('Upload between 1 and 500 Fathom report rows per review.')
  return rows
}
