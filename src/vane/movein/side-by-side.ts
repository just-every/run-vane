import { rows, type Env, type Site } from '../core'
import { createInsightsService } from '../reports'
import { goalSettings } from '../goal-settings'
import { excludedLoads } from '../agent-door/stats-status'
import { clock } from '../clock'
import { localMidnight } from '../periods'
import { daysBetween } from './imported-totals'
import { MoveinError } from './types'
import { oneCopy } from './overlap'

const MEASURES = [['visits', 'sessions'], ['pageviews', 'screenPageViews'], ['visitors', 'totalUsers'], ['visitors', 'activeUsers']] as const

/** GA4 against Vane on days both collected, with each cause Vane can measure. The rest is named as unexplained, never assigned. */
export async function sideBySide(env: Env, value: Site, from: string, to: string) {
  const zone = value.config.timeZone ?? 'UTC'
  const held = oneCopy((await rows<{ day: string; report: string; dimensions_json: string; metrics_json: string }>(env,
    "SELECT day,report,dimensions_json,metrics_json FROM vane_import_reports WHERE site_id=? AND provider='ga4' AND report IN ('GA4.totals','GA4.eventName') AND day>=? AND day<? ORDER BY day", value.id, from, to))
    .map(r => ({ ...r, dimensions: JSON.parse(r.dimensions_json) as Record<string, string> }))).map(r => ({ ...r, metrics: JSON.parse(r.metrics_json) as Record<string, number> }))
  const properties = [...new Set(held.map(r => r.dimensions.sourceProperty))]
  if (properties.length > 1) throw new MoveinError('TWO_SOURCE_PROPERTIES', 409, `These days hold ${properties.length} Google Analytics properties (${properties.join(', ')}), so there is no one count to compare. Read each with vane.history.read and its report.`)
  const totals = held.filter(r => r.report === 'GA4.totals')
  const collected = new Set((await rows<{ day: string }>(env, 'SELECT DISTINCT day FROM vane_analytics_cells WHERE site_id=? AND day>=? AND day<? AND n>0', value.id, from, to)).map(r => r.day))
  const both = totals.map(r => r.day).filter(day => collected.has(day))
  const missing = { days_only_in_google: totals.length - both.length, days_only_in_vane: [...collected].filter(day => !totals.some(r => r.day === day)).length }
  if (!both.length) return { status: 'no_common_days' as const, days_in_window: daysBetween(from, to), ...missing }
  const report = await createInsightsService(env, value, clock(), { from, to, interval: 'day', imported: 'off' }).list() as any
  const vane = new Map<string, any>(report.series.map((b: any) => [b.key, b]))
  const days = totals.filter(r => collected.has(r.day)).map(({ day, metrics }) => {
    const own = vane.get(day)
    return { day, vane: { visits: own?.visits ?? null, pageviews: own?.pageviews ?? null, visitors: own?.visitors ?? null }, google: metrics }
  })
  const measures = MEASURES.flatMap(([ours, theirs]) => {
    // A measure the export left blank on some days is compared only over the days that hold it.
    const on = days.filter(d => d.google[theirs] !== undefined)
    if (!on.length) return []
    const google = on.reduce((n, d) => n + d.google[theirs]!, 0), mine = on.reduce((n, d) => n + Number(d.vane[ours] ?? 0), 0)
    return [{ ...(on.length < both.length ? { days_compared: on.length } : {}), vane: ours === 'visitors' ? 'sum_of_daily_visitors' : ours, google: ours === 'visitors' ? `sum_of_daily_${theirs}` : theirs, vane_total: mine, google_total: google, difference: mine - google, percent: google ? Math.round((mine - google) / google * 1000) / 10 : null }]
  })
  const zones = [...new Set(totals.map(r => r.dimensions.sourceTimeZone).filter(z => z !== undefined))]
  const causes: Record<string, unknown>[] = []
  if (zones.length === 1 && zones[0] !== zone) {
    // The same page loads, counted again on Google's days.
    const [recount] = await rows<{ n: number }>(env, `SELECT COUNT(*) AS n FROM vane_events WHERE site_id=? AND kind='pageview' AND (${both.map(() => '(at>=? AND at<?)').join(' OR ')})`, value.id,
      ...both.slice(0, 31).flatMap(day => [localMidnight(day, zones[0]!), localMidnight(new Date(Date.parse(day) + 86400000).toISOString().slice(0, 10), zones[0]!)]))
    const mine = days.reduce((n, d) => n + Number(d.vane.pageviews ?? 0), 0)
    causes.push({ cause: 'time_zone', google: zones[0], vane: zone, vane_pageviews_on_google_days: Number(recount!.n), moved_pageviews: Number(recount!.n) - mine })
  } else if (!zones.length) causes.push({ cause: 'time_zone', google: null, vane: zone, detail: 'The export did not carry its time zone. Check Admin > Property details.' })
  const excluded = await excludedLoads(env, value.id, from, to)
  if (excluded.length) causes.push({ cause: 'loads_vane_left_out', excluded, detail: 'Google may have counted some of these. Its own bot filter does not say how many it removed.' })
  if (value.config.consent === 'required') causes.push({ cause: 'consent', detail: 'Vane counts nobody before consent on this site. Google can add modelled figures for people who declined.' })
  else causes.push({ cause: 'consent', detail: 'Vane counts cookie-free visits here without asking. A Google tag held back by a consent banner never sees people who decline. The consent manager knows that share. Vane does not. Vane event tags in Tag Manager also wait for consent, so goals sent that way miss the same people.' })
  if (value.config.sampleRate < 100) causes.push({ cause: 'sampling', vane_sample_rate: value.config.sampleRate })
  causes.push({ cause: 'definition', detail: 'A Vane visit ends at local midnight and after its inactivity limit. A Google session runs on past midnight. Google total users share an ID across days. Vane visitors without consent are counted per day.' })
  // Goals follow the same event name in both, over the days both can speak for.
  const eventRows = held.filter(r => r.report === 'GA4.eventName'), lastEvent = eventRows.at(-1)?.day ?? '', eventDays = both.filter(day => day >= (eventRows[0]?.day ?? '') && day <= lastEvent)
  const goalOf = new Map(Object.entries(value.config.customGoals ?? {}).map(([name, rule]: [string, any]) => [String(rule.event).toLowerCase(), name]))
  const counted = new Map((await rows<{ kind: string; n: number }>(env, 'SELECT kind,COUNT(*) AS n FROM vane_events WHERE site_id=? AND day IN (SELECT value FROM json_each(?)) AND kind IN (SELECT value FROM json_each(?)) GROUP BY kind',
    value.id, JSON.stringify(eventDays), JSON.stringify([...goalOf.values()]))).map(r => [r.kind, Number(r.n)]))
  const events = new Map<string, number>(), keyEvents = new Set<string>()
  for (const r of eventRows) if (eventDays.includes(r.day)) {
    events.set(r.dimensions.eventName!, (events.get(r.dimensions.eventName!) ?? 0) + (r.metrics.keyEvents ?? r.metrics.eventCount ?? 0))
    // Only the key event column says that Google treats an event as one.
    if (r.metrics.keyEvents) keyEvents.add(r.dimensions.eventName!)
  }
  // Google writes no row for a day without the event, and a missing file looks the same.
  const without = eventDays.filter(day => !eventRows.some(r => r.day === day)).length
  const since = new Map((await goalSettings(env, value)).goals.map(g => [g.goal, g.since])), opened = new Date(localMidnight(from, zone)).toISOString()
  const goals = [...events].filter(([event]) => goalOf.has(event.toLowerCase())).map(([event, google]) => {
    const goal = goalOf.get(event.toLowerCase())!
    return { goal, event, vane: counted.get(goal) ?? 0, google, ...(since.get(goal) && since.get(goal)! > opened ? { goal_counts_since: since.get(goal) } : {}) }
  })
  return { status: missing.days_only_in_google || missing.days_only_in_vane ? 'partial' as const : 'complete' as const, common_days: both.length, days_in_window: daysBetween(from, to), ...missing,
    measures, days, goals, ...(eventDays.length && (eventDays.length < both.length || without) ? { goals_compared: { from_day: eventDays[0], to_day: eventDays.at(-1), ...(without ? { days_without_google_event_rows: without, detail: 'No event on those days, or days the file left out. Vane counts them in goals.' } : {}) } } : {}), google_key_events_without_a_goal: eventRows.some(r => r.metrics.keyEvents !== undefined) ? [...keyEvents].filter(event => !goalOf.has(event.toLowerCase())) : null, causes,
    unexplained: 'Whatever the measured causes leave over is unexplained. Blocked scripts, tag order and consent timing leave no count in either tool.' }
}
