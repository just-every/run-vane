import { MIN_VISITORS, collectionSettings, matchedInterval } from './agent/results'
import { insist, site, type Env } from './core'
import { goalHistory, goalOutcome } from './goal-outcome'

const DAY = 86400000
const shift = (day: unknown, by: number) => new Date(Date.parse(String(day)) + by).toISOString().slice(0, 10)
const round = (n: number) => Math.round(n * 10000) / 10000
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
  const previous = await read(from, to), reasons: string[] = []
  const counted = 'numerator' in current && 'numerator' in previous
  for (const answer of [previous, current]) for (const { code } of answer.reasons) if (!harmless.includes(code)) reasons.push(code)
  if ((Date.parse(String(args.from)) - Date.parse(String(from))) % (7 * DAY) || Date.parse(String(to)) - Date.parse(String(from)) !== span)
    reasons.push('weekdays_differ')
  // An approval applies until the next one, so include the settings already in force when the baseline began.
  const history = await goalHistory(env, await site(env, args.site_id))
  const applied = history.filter((p, i) => p.approved_at < Date.parse(String(args.to)) && (history[i + 1]?.approved_at ?? Infinity) > Date.parse(String(from)))
  if (new Set(applied.map(p => collectionSettings(p.config))).size > 1) reasons.push('collection_settings_changed')
  let difference: number | null = null, interval: [number, number] | null = null
  if (counted) {
    if (JSON.stringify(current.definition.rule) !== JSON.stringify(previous.definition.rule)) reasons.push('rule_changed')
    // A baseline zero from before the goal ever worked would turn new tracking into growth.
    if (!previous.numerator && current.coverage.first_recorded_day && current.coverage.first_recorded_day >= String(to)) reasons.push('goal_recorded_later')
    if (previous.denominator < MIN_VISITORS || current.denominator < MIN_VISITORS) reasons.push('too_few_visits')
    if (previous.rate !== null && current.rate !== null) {
      difference = round(current.numerator / current.denominator - previous.numerator / previous.denominator)
      const bounds = matchedInterval({ visitors: previous.denominator, conversions: previous.numerator },
        { visitors: current.denominator, conversions: current.numerator })
      interval = bounds && [round(bounds[0]), round(bounds[1])]
    }
  }
  const verdict = reasons.length || !interval ? 'inconclusive'
    : interval[0] > 0 ? 'higher' : interval[1] < 0 ? 'lower' : 'no_detectable_difference'
  return { ...current, comparison: { verdict, reasons: [...new Set(reasons)], difference, interval_95: interval, minimum_visits: MIN_VISITORS, previous,
    meaning: 'Difference in converting visits per visit, measured minus compared window. Timing alone cannot establish what caused it.' } }
}
