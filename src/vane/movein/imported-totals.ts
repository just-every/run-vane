import { rows, type Env } from '../core'
import { visibleImports } from './cutover'
import { oneCopy } from './overlap'

/** Provenance beside a source row's own grouping. */
export const PROVENANCE = ['date', 'sourceProperty', 'sourceTimeZone', 'sourceCoverage', 'currency']
export const PROVIDERS: Record<string, string> = { ga4: 'Google Analytics', matomo: 'Matomo', plausible: 'Plausible', fathom: 'Fathom', umami: 'Umami', simple: 'Simple Analytics', posthog: 'PostHog' }

/** Daily people add up to more than the people in the period, so their sum carries its own name. Rates, averages, depths and maximums do not add up at all.
 * A measure its source calls a total does: Plausible's seconds and scroll depths of all visits together. */
export const periodMeasure = (metric: string) => /^total_/.test(metric) ? metric : /rate|average|avg|percent|duration|position|scroll|time_on|^max|^min|per[A-Z_]/i.test(metric) ? null
  : /users|visitors|purchasers|unique/i.test(metric) ? `sum_of_daily_${metric}` : metric

export interface MeasureRow { day: string; metrics: Record<string, number> }
export function periodTotals(held: MeasureRow[]) {
  const totals: Record<string, number> = {}, days = new Set(held.map(r => r.day)), seen = new Map<string, Set<string>>()
  for (const { day, metrics } of held) for (const [metric, value] of Object.entries(metrics)) {
    const name = periodMeasure(metric)
    if (!name) continue
    totals[name] = Math.round(((totals[name] ?? 0) + value) * 1e6) / 1e6
    seen.set(name, (seen.get(name) ?? new Set()).add(day))
  }
  const partial = [...seen].filter(([, on]) => on.size < days.size).map(([name, on]) => ({ measure: name, days: on.size }))
  return { days_held: days.size, totals, ...(partial.length ? { measures_missing_on_some_days: partial } : {}) }
}

export const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000)

/** Whole-site daily totals an import brought, as the source counted them. Reports with a breakdown never enter: they hold the same visits again. */
export async function importedTotals(env: Env, siteId: string, from: string, to: string) {
  const held = await rows<{ day: string; provider: string; report: string; dimensions_json: string; metrics_json: string }>(env, `SELECT day,provider,report,dimensions_json,metrics_json FROM ${visibleImports('vane_import_reports')} i
    WHERE site_id=? AND day>=? AND day<? AND NOT EXISTS(SELECT 1 FROM json_each(i.dimensions_json) WHERE key NOT IN (SELECT value FROM json_each(?))) ORDER BY day`,
  siteId, from, to, JSON.stringify(PROVENANCE))
  const groups = new Map<string, MeasureRow[]>()
  const own = (provider: string) => oneCopy(held.filter(r => r.provider === provider).map(r => ({ ...r, dimensions: JSON.parse(r.dimensions_json) as Record<string, string> })))
  for (const { day, provider, report, dimensions, metrics_json } of [...new Set(held.map(r => r.provider))].flatMap(own)) {
    // Two properties are two websites' traffic, and money in two currencies never adds up.
    const key = JSON.stringify([provider, report, dimensions.sourceProperty ?? null, dimensions.currency ?? null])
    groups.set(key, [...groups.get(key) ?? [], { day, metrics: JSON.parse(metrics_json) }])
  }
  return [...groups].map(([key, values]) => {
    const [provider, report, property, currency] = JSON.parse(key) as [string, string, string | null, string | null]
    return { source: PROVIDERS[provider] ?? provider, report, ...(property ? { property } : {}), ...(currency ? { currency } : {}), days_in_window: daysBetween(from, to), ...periodTotals(values) }
  })
}
