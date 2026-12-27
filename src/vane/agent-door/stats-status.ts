import { rows, site, type Env } from '../core'
import { REMOVED_TAG } from '../exclusions'
import { clock } from '../clock'
import { NEVER_COUNTED } from '../goal-outcome'
import { localMidnight } from '../periods'
import type { statsV1 } from '../stats-api'
import { consentChangeText, consentPeriod } from '../consent-change'
import { periodNotes } from '../period-notes'
import { trackingOutagesFor } from '../tracking-outages'
import { amountSql, convertedSql, MICROS } from '../revenue'

type Stats = Awaited<ReturnType<typeof statsV1>>
type Coverage = { admitted: string | null, retained: string | null, last: string | null, erased: string | null, loads: number }

// Checks and faults an agent must be able to see once. Every other reason describes a person's choice, network or place.
const exact = ['bot', 'own-browser', 'collection-error']

/** Page loads Vane refused to count over site-local dates, by reason. A reason that describes a person is rounded down to
 * a multiple of five, or null below five, so an answer never singles out one visitor. Dropped properties, refused events and removed tags are not loads left out. */
export async function excludedLoads(env: Env, siteId: string, from: string, to: string) {
  const counts = await rows<{ reason: string, count: number }>(env, `SELECT reason,SUM(count) AS count FROM vane_exclusions
    WHERE site_id=? AND day>=? AND day<? AND reason NOT IN ('dropped-property','refused-event') AND substr(reason,1,${REMOVED_TAG.length})<>'${REMOVED_TAG}' GROUP BY reason ORDER BY reason`, siteId, from, to)
  return counts.map(({ reason, count }) => ({ reason, count: exact.includes(reason) ? count : Math.floor(count / 5) * 5 || null }))
}

/** Custom events Vane refused for their name, properties or revenue. A goal among them went uncounted. */
export async function refusedEvents(env: Env, siteId: string, from: string, to: string) {
  const [row] = await rows<{ n: number | null }>(env, "SELECT SUM(count) AS n FROM vane_exclusions WHERE site_id=? AND day>=? AND day<? AND reason='refused-event'", siteId, from, to)
  return row?.n ? { count: Number(row.n), detail: 'Goals among them went uncounted. An email address in a property refuses the event. So does a property name with capitals or spaces, or a value over 100 characters, except in a kept Plausible call, where Vane adapts them first. The page\'s request to /api/vane/custom answers with the reason.' } : null
}

/** Money in a currency the site neither reports in nor has a rate for. It is in no revenue figure and in no goal of another currency. */
async function revenueLeftOut(env: Env, value: Awaited<ReturnType<typeof site>>, from: string, to: string) {
  const { config } = value, amounts = await rows<{ currency: string, amount: number, events: number }>(env, `SELECT currency,SUM(${amountSql('revenue_micros')})/${MICROS} AS amount,COUNT(*) AS events FROM vane_custom_events ce
    WHERE site_id=? AND day>=? AND day<? AND revenue_micros IS NOT NULL AND ${convertedSql([value], config.currency ?? 'USD')} IS NULL GROUP BY currency ORDER BY currency`, value.id, from, to)
  return amounts.length ? { amounts, detail: `The whole site's money in these dates that no revenue figure here holds. Reports are in ${config.currency ?? 'USD'} and the site has no exchange rate for these currencies. Tell it beside the revenue, each currency by itself. The owner can enter rates under Settings.` } : null
}

const ONLY_AGREED = 'Visitors who must be asked are counted only after they agree, so every split by source, page or campaign is a sample. What the others bought is in no row. Before one source is called better than another, or a budget or a routine is changed for it, compare the counted orders with the company\'s own books and say how many have no source: they can turn the order around.'

// A zero is an observation only where Vane could have counted something.
const unknownZeros = <T extends object>(figures: T) =>
  Object.fromEntries(Object.entries(figures).map(([key, value]) => [key, value === 0 ? null : value])) as T

/** Qualify the ordinary Stats answer for an agent, which sees no chart, install notice or running-day label. The Stats
 * API keeps its own contract (a missing count is zero). Here a window without any collection has unknown figures. */
export async function qualifiedStats(env: Env, stats: Stats) {
  const value = await site(env, stats.site_id), { config } = value, zone = stats.time_zone, now = clock()
  const [[coverage], excluded, refused, leftOut, notes, asked, both] = await Promise.all([
    rows<Coverage>(env, `SELECT (SELECT MIN(day) FROM vane_admission WHERE site_id=?1) AS admitted,
      (SELECT MIN(day) FROM vane_analytics_cells WHERE site_id=?1) AS retained,
      (SELECT MAX(day) FROM vane_analytics_cells WHERE site_id=?1 AND kind='pageview' AND n>0) AS last,
      (SELECT MAX(before_day) FROM vane_deletions WHERE site_id=?1) AS erased,
      EXISTS(SELECT 1 FROM vane_analytics_cells WHERE site_id=?1 AND kind='pageview' AND n>0 AND day>=?2 AND day<?3) AS loads`,
      stats.site_id, stats.from, stats.to),
    excludedLoads(env, stats.site_id, stats.from, stats.to),
    refusedEvents(env, stats.site_id, stats.from, stats.to),
    revenueLeftOut(env, value, stats.from, stats.to),
    periodNotes(env, value, { from: stats.from, to: stats.to, previousFrom: stats.compare.from, previousTo: stats.compare.to, timeZone: zone }, now, name => name),
    consentPeriod(env, value, stats.from, stats.to),
    consentPeriod(env, value, stats.compare.from < stats.from ? stats.compare.from : stats.from, stats.to),
  ])
  const { admitted, retained, last, erased, loads } = coverage!
  // A moved site brings its history without the admission record, so its earliest retained day counts too.
  const first = [admitted, retained].filter(day => day !== null).sort()[0] ?? null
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
  // Campaign evidence follows the effective visit window, including a running
  // comparison's cutoff. A later page load on that day cannot fill the gap.
  if (current.collected && !loads) reasons.push('no_page_loads')
  else if (current.collected && stats.visit_evidence === 'no_visits') reasons.push('no_visits')
  if (previous.collected && stats.compare.visit_evidence === 'no_visits') previous.reasons.push('no_visits')
  // A lost tag and a quiet time look alike. The figure is given, and never as if it were surely whole.
  if (notes.looks.length) reasons.push('hours_silent')
  if (notes.looksBefore.length) previous.reasons.push('hours_silent')
  if (config.sampleRate < 100) reasons.push('sampled')
  if (asked.rules.includes('required')) reasons.push('consent_required')
  // Two periods with and without the question are no trend, however whole each of them is. The reason stands with the period
  // that holds the change.
  if (both.changes.length) (asked.changes.length ? reasons : previous.reasons).push('consent_changed')
  // Imported history can supply figures for days before native collection.
  const results = current.collected ? stats.results : unknownZeros(stats.results)
  const figures = previous.collected ? stats.previous : unknownZeros(stats.previous)
  const status = (collected: boolean, values: object, why: string[]) =>
    !collected && Object.values(values).every(value => value === null) ? 'no_source' : why.length ? 'partial' : 'recorded'
  return {
    ...stats, status: status(current.collected, results, reasons), reasons, as_of: new Date(now).toISOString(),
    coverage: { first_collected_day: first, last_collected_day: last, sample_rate: config.sampleRate, consent: asked.rules.includes('required') ? 'required' : 'not-required', ...(asked.rules.includes('required') ? { consent_detail: ONLY_AGREED } : {}), ...(both.changes.length ? { consent_changed: consentChangeText(both).join(' ') } : {}), excluded, ...(refused ? { refused_events: refused } : {}), ...(leftOut ? { revenue_left_out: leftOut } : {}), ...(notes.looks.length ? { silent_times: notes.looks } : {}), ...(notes.busy.length ? { one_visitor: notes.busy } : {}), never_counted: NEVER_COUNTED },
    // Every page of a visit has a row, so adding the rows up would count its one sign-up once per page.
    ...(stats.dimension === 'page' ? { rows_overlap: 'A visit and its conversion stand in the row of every page it opened, so these rows never add up to results. For the page where converting visits began, use dimension entry_page.' }
      : stats.dimension === 'hostname' ? { rows_overlap: 'A visit, its conversion and its revenue stand in the row of every hostname it opened, so these rows never add up to results.' } : {}),
    compare: { ...stats.compare, status: status(previous.collected, figures, previous.reasons), reasons: previous.reasons,
      ...(stats.compare.untagged && !previous.collected ? { untagged: unknownZeros(stats.compare.untagged) } : {}),
      ...(notes.looksBefore.length ? { silent_times: notes.looksBefore } : {}) },
    results, previous: figures,
    ...(stats.untagged && !current.collected ? { untagged: unknownZeros(stats.untagged) } : {}),
    ...(stats.breakdown ? { breakdown: stats.breakdown.map(row => ({
      ...(current.collected ? row : unknownZeros(row)),
      ...(previous.collected ? { previous: row.previous, previousMetrics: row.previousMetrics }
        : { previous: row.previous || null, previousMetrics: unknownZeros(row.previousMetrics) }) })) } : {}),
  }
}
