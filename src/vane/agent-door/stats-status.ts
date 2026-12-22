import { rows, site, type Env } from '../core'
import { REMOVED_TAG } from '../exclusions'
import { clock } from '../clock'
import { localMidnight } from '../periods'
import type { statsV1 } from '../stats-api'
import { trackingOutagesFor } from '../tracking-outages'

type Stats = Awaited<ReturnType<typeof statsV1>>
type Coverage = { first: string | null, last: string | null, erased: string | null, loads: number }

/** Page loads Vane refused to count over site-local dates, by reason (bot, own-browser, collection-error and so on). */
export const excludedLoads = (env: Env, siteId: string, from: string, to: string) =>
  rows<{ reason: string, count: number }>(env, `SELECT reason,SUM(count) AS count FROM vane_exclusions
    WHERE site_id=? AND day>=? AND day<? AND substr(reason,1,${REMOVED_TAG.length})<>'${REMOVED_TAG}' GROUP BY reason ORDER BY reason`, siteId, from, to)

// A zero is an observation only where Vane could have counted something.
const unknownZeros = <T extends object>(figures: T) =>
  Object.fromEntries(Object.entries(figures).map(([key, value]) => [key, value === 0 ? null : value])) as T

/** Qualify the ordinary Stats answer for an agent, which sees no chart, install notice or running-day label. The Stats
 * API keeps its own contract (a missing count is zero). Here a window without any collection has unknown figures. */
export async function qualifiedStats(env: Env, stats: Stats) {
  const { config } = await site(env, stats.site_id), zone = stats.time_zone, now = clock()
  const [[coverage], excluded] = await Promise.all([
    rows<Coverage>(env, `SELECT (SELECT MIN(day) FROM vane_admission WHERE site_id=?1) AS first,
      (SELECT MAX(day) FROM vane_analytics_cells WHERE site_id=?1 AND kind='pageview' AND n>0) AS last,
      (SELECT MAX(before_day) FROM vane_deletions WHERE site_id=?1) AS erased,
      EXISTS(SELECT 1 FROM vane_analytics_cells WHERE site_id=?1 AND kind='pageview' AND n>0 AND day>=?2 AND day<?3) AS loads`,
      stats.site_id, stats.from, stats.to),
    excludedLoads(env, stats.site_id, stats.from, stats.to),
  ])
  const { first, last, erased, loads } = coverage!
  const inspect = async (from: string, to: string) => {
    const start = localMidnight(from, zone), end = localMidnight(to, zone), reasons: string[] = []
    if (!first) reasons.push('collection_not_started')
    else if (first >= from) reasons.push('collection_started') // the first day is itself a partial day
    if (erased && erased > from) reasons.push('history_erased')
    if (now < end) reasons.push('window_open')
    if ((await trackingOutagesFor(env, JSON.stringify([stats.site_id]), start, end)).length) reasons.push('tracking_outage')
    return { reasons, collected: !!first && first < to && !(erased && erased >= to) && start < now }
  }
  const { from, to } = stats.compare
  const [current, previous] = await Promise.all([inspect(stats.from, stats.to), inspect(from, to)])
  const reasons = current.reasons
  if (current.collected && !loads) reasons.push('no_page_loads')
  if (config.sampleRate < 100) reasons.push('sampled')
  if (config.consent === 'required') reasons.push('consent_required')
  // Imported history can supply figures for days before native collection.
  const results = current.collected ? stats.results : unknownZeros(stats.results)
  const figures = previous.collected ? stats.previous : unknownZeros(stats.previous)
  const status = (collected: boolean, values: object, why: string[]) =>
    !collected && Object.values(values).every(value => value === null) ? 'no_source' : why.length ? 'partial' : 'recorded'
  return {
    ...stats, status: status(current.collected, results, reasons), reasons, as_of: new Date(now).toISOString(),
    coverage: { first_collected_day: first, last_collected_day: last, sample_rate: config.sampleRate, consent: config.consent, excluded },
    compare: { ...stats.compare, status: status(previous.collected, figures, previous.reasons), reasons: previous.reasons },
    results, previous: figures,
    ...(stats.untagged && !current.collected ? { untagged: unknownZeros(stats.untagged) } : {}),
    ...(stats.breakdown && !previous.collected ? { breakdown: stats.breakdown.map(row =>
      ({ ...row, previous: row.previous || null, previousMetrics: unknownZeros(row.previousMetrics) })) } : {}),
  }
}
