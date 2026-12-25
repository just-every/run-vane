import { REMOVED_TAG } from '../exclusions'
import { trackingOutagesFor } from '../tracking-outages'
import { periodNotes } from '../period-notes'
import { insist, rows, site, type Env } from '../core'
import { clock } from '../clock'
import { entryFilters, entryWhere } from '../acquisition'
import { visitTimeout } from '../definitions'
import { funnelLoads } from '../funnel-loads'
import { cleanFunnels, walk } from '../funnels'
import { localMidnight } from '../periods'
import { encodeFilter } from '../segments'

// Run an ordered question without changing the site's saved funnels. Return only
// aggregate step counts, never the load keys, example paths or event properties.
export async function queryFunnel(env: Env, args: Record<string, unknown>) {
  const value = await site(env, String(args.site_id)), config = value.config
  const { from, to } = args
  const valid = (s: unknown): s is string => typeof s === 'string' && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().startsWith(s)
  insist(valid(from) && valid(to) && from < to && Date.parse(to) - Date.parse(from) <= 366 * 86400000,
    'window', 'A funnel needs from and to as site dates, up to 366 days, to exclusive.')
  const filters = entryFilters(value, args.filters)
  const entry = entryWhere(value, filters, 'q')
  const goals = [config.goals, config.scrollGoals, config.customGoals].flatMap(g => Object.keys(g ?? {}))
  const funnels = args.steps ? cleanFunnels([
    { name: 'visit', steps: args.steps }, { name: 'across', steps: args.steps, crossVisit: true },
  ], goals) : config.funnels ?? []
  insist(funnels.length, 'funnels', 'There are no saved funnels. Supply steps, for example ["/offer","/start","goal:signup"].')
  const scope = JSON.stringify([value.id]), zone = config.timeZone ?? 'UTC', now = clock()
  const start = localMidnight(from, zone), end = localMidnight(to, zone)
  const read = async (cross: boolean) => {
    if (!funnels.some(f => !!f.crossVisit === cross) || (cross && !config.consentedVisitors)) return []
    const sequences = await funnelLoads(env, scope, from, to, 'vane_events', cross, entry)
    return sequences.map(loads => loads.filter(l => l.at >= start && l.at < end && l.at <= now))
  }
  // Site-wide evidence qualifies both saved and inline counts. Missing or
  // untimed visits cannot establish a zero for an individual entry filter.
  const [visits, linked, outages, notes, [coverage]] = await Promise.all([
    read(false), read(true), trackingOutagesFor(env, scope, start, end),
    periodNotes(env, value, { from, to, previousFrom: from, previousTo: from, timeZone: zone }, now, name => name),
    rows<{ first_day: string | null, erased: string | null, excluded: number, unlinked: number, sampled: number }>(env, `SELECT
      (SELECT MIN(day) FROM vane_admission WHERE site_id=?1) AS first_day,
      (SELECT MAX(before_day) FROM vane_deletions WHERE site_id=?1) AS erased,
      EXISTS(SELECT 1 FROM vane_exclusions WHERE site_id=?1 AND day>=?2 AND day<?3 AND reason NOT IN ('bot','own-browser','refused-event') AND substr(reason,1,${REMOVED_TAG.length})<>'${REMOVED_TAG}') AS excluded,
      MAX(visitor IS NULL OR at IS NULL) AS unlinked, MAX(sample_rate<100) AS sampled
      FROM vane_events WHERE site_id=?1 AND day>=?2 AND day<?3 AND kind='pageview'`, value.id, from, to),
  ])
  const reasons: string[] = []
  if (!coverage.first_day) reasons.push('collection_not_started')
  else if (coverage.first_day > from) reasons.push('collection_started')
  if (coverage.erased && coverage.erased > from) reasons.push('history_erased')
  if (now < end) reasons.push('window_open')
  if (outages.length) reasons.push('tracking_outage')
  if (notes.looks.length) reasons.push('hours_silent')
  if (coverage.unlinked) reasons.push('visit_unlinked')
  if (coverage.excluded) reasons.push('exclusions')
  if (coverage.sampled || config.sampleRate < 100) reasons.push('sampled')
  if (config.consent === 'required') reasons.push('consent_required')
  const hasSource = visits.some(sequence => sequence.length) || linked.some(sequence => sequence.length)
  return {
    site_id: value.id, status: !hasSource ? 'no_source' : reasons.length ? 'partial' : 'recorded',
    reasons, ...(notes.looks.length ? { silent_times: notes.looks } : {}), dimension: 'funnel', filters: filters.map(encodeFilter),
    window: { from, to, time_zone: zone, end: 'exclusive', open: now < end }, as_of: new Date(now).toISOString(),
    current_timeout_minutes: visitTimeout(config), consented_visitors_enabled: !!config.consentedVisitors,
    definition: 'Entry path, device and acquisition filters use the first page of the visit containing step one. Step one counts entrants. Each later count includes only entrants reaching that step in order within the range, once per unit. Subtract adjacent counts for drop-off and divide by the earlier count for its rate. Visits end at local midnight or after inactivity. Only explicit consent links visits. Current steps apply to retained activity. Goal matches reflect the rules at collection. Site coverage is never guaranteed. Withhold rates without entrants and figures for no_source or disabled linking.',
    funnels: funnels.map(f => {
      const { reached } = walk(f, f.crossVisit ? linked : visits)
      return { name: f.name, unit: f.crossVisit ? 'consented_visitors' : 'visits',
        steps: f.steps.map((label, i) => ({ step: i + 1, label, count: reached[i] })) }
    }),
  }
}
