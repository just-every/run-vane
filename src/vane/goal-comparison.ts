import { MIN_VISITORS, collectionSettings, matchedInterval } from './agent/results'
import { insist, site, type Env } from './core'
import { goalHistory, goalOutcome } from './goal-outcome'
import { localMidnight } from './periods'

const DAY = 86400000
const shift = (day: unknown, by: number) => new Date(Date.parse(String(day)) + by).toISOString().slice(0, 10)
// Six places keep a difference between low rates on a busy site visible.
const round = (n: number) => Math.round(n * 1e6) / 1e6
// These qualify a rate without favouring either window. Anything else can move the rate by itself.
const harmless = ['collection_started', 'rule_started', 'sampled', 'consent_required']

/** One goal over two UTC windows, with the uncertainty of the difference in converting visits per visit. The verdict
 * is withheld when the counts are few or something besides visitors' behaviour differs between the windows. */
export async function goalComparison(env: Env, args: Parameters<typeof goalOutcome>[1] & Record<string, unknown>) {
  insist(args.unit === undefined || args.unit === 'visits', 'unit', 'A goal comparison counts converting visits.')
  const read = (from: unknown, to: unknown) => goalOutcome(env, { ...args, from, to, unit: 'visits' })
  const current = await read(args.from, args.to)
  const span = Date.parse(String(args.to)) - Date.parse(String(args.from)), custom = args.compare === 'custom'
  const from = custom ? args.compare_from : shift(args.from, -span), to = custom ? args.compare_to : args.from
  insist(!custom || String(to) <= String(args.from), 'window', 'End the compared window by the start of the measured one.')
  const previous = await read(from, to), reasons = new Set<string>(), cautions = new Set<string>()
  // A window without a figure has nothing to compare, whatever the reason.
  for (const answer of [previous, current]) for (const { code } of answer.reasons)
    (answer.value !== null && harmless.includes(code) ? cautions : reasons).add(code)
  if ((Date.parse(String(args.from)) - Date.parse(String(from))) % (7 * DAY) || Date.parse(String(to)) - Date.parse(String(from)) !== span)
    reasons.add('weekdays_differ')
  let difference: number | null = null, interval: [number, number] | null = null
  if ('numerator' in current && 'numerator' in previous) {
    const { rule, site_time_zone: zone } = current.definition
    // Collection or the goal began on a later day of its window, so that window lacks some weekdays.
    if ([previous, current].some(a => a.coverage.counted.from.slice(0, 10) !== a.window.from.slice(0, 10))) reasons.add('weekdays_differ')
    if (JSON.stringify(rule) !== JSON.stringify(previous.definition.rule)) reasons.add('rule_changed')
    // An approval applies until the next one, so include the settings already in force when the baseline began.
    const history = await goalHistory(env, await site(env, args.site_id))
    const applied = history.filter((p, i) => p.approved_at < Date.parse(String(args.to)) && (history[i + 1]?.approved_at ?? Infinity) > Date.parse(String(from)))
    // A no-code definition decides whether the page sends the goal's event at all.
    if (new Set(applied.map(({ config, origin }) => JSON.stringify([origin, collectionSettings(config),
      rule.kind === 'event' ? (config.eventDefinitions ?? []).filter(d => d.name === rule.event) : [],
    ]))).size > 1) reasons.add('collection_settings_changed')
    // A baseline from before the goal ever worked would turn new tracking into growth. The recorded day is site-local.
    const recorded = current.coverage.first_recorded_day
    if (recorded && !previous.numerator && localMidnight(shift(recorded, DAY), zone) > Date.parse(String(to))) reasons.add('goal_recorded_later')
    else if (recorded && recorded > String(from)) cautions.add('goal_first_recorded_in_baseline')
    if (previous.denominator < MIN_VISITORS || current.denominator < MIN_VISITORS) reasons.add('too_few_visits')
    // A visit that began before its window can convert inside it. Then the counts are not a share of visits.
    if (previous.numerator > previous.denominator || current.numerator > current.denominator) reasons.add('more_conversions_than_visits')
    else if (previous.denominator && current.denominator) {
      difference = current.numerator / current.denominator - previous.numerator / previous.denominator
      interval = matchedInterval({ visitors: previous.denominator, conversions: previous.numerator },
        { visitors: current.denominator, conversions: current.numerator })
    }
  }
  const verdict = reasons.size || !interval ? 'inconclusive'
    : interval[0] > 0 ? 'higher' : interval[1] < 0 ? 'lower' : 'no_detectable_difference'
  return { ...current, comparison: { verdict, reasons: [...reasons], cautions: [...cautions], difference: difference === null ? null : round(difference),
    interval_95: interval && interval.map(round), minimum_visits: MIN_VISITORS, previous,
    meaning: 'Difference in converting visits per visit, measured minus compared window. Timing alone cannot establish what caused it.' } }
}
