import { MIN_VISITORS, collectionSettings, matchedInterval } from './agent/results'
import { clock } from './clock'
import { insist, site, type Env } from './core'
import { goalHistory, goalOutcome, goalZone } from './goal-outcome'
import { localMidnight } from './periods'
import { localDay } from './visitors'

const DAY = 86400000
const shift = (day: unknown, by: number) => new Date(Date.parse(String(day)) + by).toISOString().slice(0, 10)
const round = (n: number) => Math.round(n * 10000) / 10000
// These qualify a rate without favouring either window. Anything else can move the rate by itself.
const harmless = ['collection_started', 'rule_started', 'sampled', 'consent_required']

type Received = { measured: number, compared: number }

/** Whole weeks on either side of the instant a change went live. The day holding that instant saw both versions, so
 * neither window includes it. */
function aroundChange(args: Record<string, unknown>, zone: string) {
  const { changed_at, weeks = 1 } = args
  const at = typeof changed_at === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(changed_at) ? Date.parse(changed_at) : NaN
  const real = Number.isFinite(at) && new Date(String(changed_at).slice(0, 10)).toISOString().startsWith(String(changed_at).slice(0, 10))
  insist(real && at <= clock(), 'changed_at', 'Send the past instant the change went live, with its UTC offset.')
  const span = Number(weeks) * 7 * DAY, before = localDay(at, zone), after = localMidnight(before, zone) === at ? before : shift(before, DAY)
  return { at, from: after, to: shift(after, span), compare_from: shift(before, -span), compare_to: before }
}

/** One goal over two windows, with the uncertainty of the difference in converting visits per visit. The verdict
 * is withheld when the counts are few or something besides visitors' behaviour differs between the windows. */
export async function goalComparison(env: Env, args: Parameters<typeof goalOutcome>[1] & Record<string, unknown>) {
  insist(args.unit === undefined || args.unit === 'visits', 'unit', 'A goal comparison counts converting visits.')
  const received = args.received as Received | undefined
  insist(!received || !(Array.isArray(args.filters) && args.filters.length), 'received', 'Received counts cover the whole site. Omit filters.')
  const value = await site(env, args.site_id), zone = goalZone(value, args.dates), instant = (day: unknown) => localMidnight(String(day), zone)
  const change = args.compare === 'change' ? aroundChange(args, zone) : null
  if (change) args = { ...args, ...change }
  const read = (from: unknown, to: unknown) => goalOutcome(env, { ...args, from, to, unit: 'visits' })
  const current = await read(args.from, args.to)
  const span = Date.parse(String(args.to)) - Date.parse(String(args.from)), custom = args.compare !== 'previous'
  const from = custom ? args.compare_from : shift(args.from, -span), to = custom ? args.compare_to : args.from
  insist(!custom || String(to) <= String(args.from), 'window', 'End the compared window by the start of the measured one.')
  const previous = await read(from, to), reasons: string[] = []
  const counted = 'numerator' in current && 'numerator' in previous
  for (const answer of [previous, current]) for (const { code } of answer.reasons) if (!harmless.includes(code)) reasons.push(code)
  // Whole weeks hold every weekday equally often, whichever day they start on.
  if (Date.parse(String(to)) - Date.parse(String(from)) !== span || (span % (7 * DAY) && (Date.parse(String(args.from)) - Date.parse(String(from))) % (7 * DAY)))
    reasons.push('weekdays_differ')
  // An approval applies until the next one, so include the settings already in force when the baseline began.
  const siteZone = value.config.timeZone ?? 'UTC', history = await goalHistory(env, value)
  const applied = history.filter((p, i) => p.approved_at < instant(args.to) && (history[i + 1]?.approved_at ?? Infinity) > instant(from))
  if (new Set(applied.map(p => collectionSettings(p.config))).size > 1) reasons.push('collection_settings_changed')
  let difference: number | null = null, interval: [number, number] | null = null
  if (counted) {
    if (JSON.stringify(current.definition.rule) !== JSON.stringify(previous.definition.rule)) reasons.push('rule_changed')
    // A baseline zero from before the goal ever worked would turn new tracking into growth. That day is the site's own.
    if (!previous.numerator && current.coverage.first_recorded_day && current.coverage.first_recorded_day >= localDay(instant(to), siteZone)) reasons.push('goal_recorded_later')
    if (previous.denominator < MIN_VISITORS || current.denominator < MIN_VISITORS) reasons.push('too_few_visits')
    if (previous.rate !== null && current.rate !== null) {
      difference = round(current.numerator / current.denominator - previous.numerator / previous.denominator)
      const bounds = matchedInterval({ visitors: previous.denominator, conversions: previous.numerator },
        { visitors: current.denominator, conversions: current.numerator })
      interval = bounds && [round(bounds[0]), round(bounds[1])]
    }
  }
  const judge = (reasons: string[], interval: [number, number] | null) => reasons.length || !interval ? 'inconclusive'
    : interval[0] > 0 ? 'higher' : interval[1] < 0 ? 'lower' : 'no_detectable_difference'
  // Vane counted only part of such a window, or only some of its visits, while the received count covers them all.
  const partly = [previous, current].flatMap(answer => answer.reasons.map(r => r.code)).filter(code => harmless.includes(code))
  const outside = received && counted ? receivedComparison(received, previous.denominator, current.denominator, [...reasons, ...partly], judge) : undefined
  return { ...current, comparison: { verdict: judge(reasons, interval), reasons: [...new Set(reasons)], difference, interval_95: interval, minimum_visits: MIN_VISITORS, previous,
    ...(change ? { change: { at: new Date(change.at).toISOString(), site_day: localDay(change.at, siteZone), site_time_zone: siteZone,
      judgeable_from: new Date(instant(change.to)).toISOString(), left_out: `The ${args.dates === 'site' ? 'site' : 'UTC'} day holding the change, unless it fell exactly on midnight. It saw both versions.` } } : {}),
    ...(received ? { received: outside ?? { ...received, verdict: 'inconclusive', reasons: ['no_visits_counted'], difference: null, interval_95: null } } : {}),
    meaning: 'Difference in converting visits per visit, measured minus compared window. Timing alone cannot establish what caused it.' } }
}

// These describe Vane's own goal rule. They say nothing about a count kept by the system that received the outcome.
const ruleOnly = ['rule_history_unknown', 'goal_recorded_later', 'goal_never_recorded', 'visit_unlinked', 'imported_untimed']

/** The same windows judged on outcomes another system received, such as inquiries a website accepted. A browser event
 * can count an attempt that was refused. The caller supplies the counts and Vane says so. */
function receivedComparison(received: Received, before: number, after: number, shared: string[], judge: (reasons: string[], interval: [number, number] | null) => string) {
  const reasons = shared.filter(code => !ruleOnly.includes(code)), fits = received.compared <= before && received.measured <= after
  if (!fits) reasons.push('received_exceeds_visits')
  const bounds = fits && before && after ? matchedInterval({ visitors: before, conversions: received.compared }, { visitors: after, conversions: received.measured }) : null
  const interval: [number, number] | null = bounds && [round(bounds[0]), round(bounds[1])]
  return { ...received, verdict: judge(reasons, interval), reasons: [...new Set(reasons)],
    difference: before && after ? round(received.measured / after - received.compared / before) : null, interval_95: interval,
    meaning: 'Supplied by the caller and not checked by Vane. Outcomes received per recorded visit, treating each as one visit. Prefer this verdict to the goal verdict when the goal counts attempts.' }
}
