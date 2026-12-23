import { rows, type Config, type Env } from './core'
import { firstRecordedDay } from './goal-outcome'
import { localMidnight } from './periods'
import { localDay } from './visitors'

/** Why a period has no conversions, revenue or visit duration figure. An absent key means Vane counted, so a zero is a real zero. */
export interface NotMeasured { conversions?: string; revenue?: string; visit_duration?: string }

/** A visit of one page load without an engagement signal has a start and no known end. */
export const untimedVisits = ({ visits, averageDuration }: { visits: number; averageDuration: number | null }): NotMeasured => visits && averageDuration === null
  ? { visit_duration: 'Every visit in this period was one page load that sent no engagement signal, so how long they lasted is unknown.' } : {}
interface Period { from: string; to: string }
type Member = { id: string; config: Config }
type Money = { sent: unknown[]; orders: number; unconverted: { currency: string; amount: number; orders: number }[] }

const shown = (amount: number) => amount.toLocaleString('en-US', { maximumFractionDigits: 3 })

const goalNames = ({ goals, scrollGoals, customGoals }: Config) => [goals, scrollGoals, customGoals].flatMap(map => Object.keys(map ?? {}))
const dayBefore = (day: string) => new Date(Date.parse(day) - 86400000).toISOString().slice(0, 10)

/** Without a goal nothing counts conversions, and without an amount on any event nothing counts revenue. Nobody having
 * bought is a different answer, so say which of the two each period is. */
export async function notMeasured(env: Env, sites: Member[], periods: Period[], money: Money[]): Promise<NotMeasured[]> {
  const scope = JSON.stringify(sites.map(s => s.id)), many = sites.length > 1
  const goalSites = sites.filter(s => goalNames(s.config).length)
  // When the site's settings were first approved here, and when a goal first was among them.
  const approved = new Map(goalSites.length ? (await rows<{ id: string; first: number; goal: number | null }>(env, `SELECT json_extract(payload_json,'$.siteId') AS id,MIN(approved_at) AS first,
     MIN(CASE WHEN EXISTS(SELECT 1 FROM json_each(payload_json,'$.config.goals')) OR EXISTS(SELECT 1 FROM json_each(payload_json,'$.config.scrollGoals')) OR EXISTS(SELECT 1 FROM json_each(payload_json,'$.config.customGoals')) THEN approved_at END) AS goal
    FROM vane_proposals WHERE state='approved' AND command IN ('site.create','site.configure') AND json_extract(payload_json,'$.siteId') IN (SELECT value FROM json_each(?))
    GROUP BY 1`, JSON.stringify(goalSites.map(s => s.id)))).map(r => [r.id, r]) : [])
  const goalsSet = async ({ to }: Period) => {
    for (const { id, config } of goalSites) {
      const zone = config.timeZone ?? 'UTC', { first, goal } = approved.get(id) ?? { first: 0, goal: null }
      if (goal === null || goal < localMidnight(to, zone)) return true
      // A site that moved in counted before its first approval here, under goals no approval dates. They are taken as set.
      if (goal === first && (await rows(env, 'SELECT 1 FROM vane_analytics_cells WHERE site_id=? AND day<? AND n>0 LIMIT 1', id, localDay(first, zone))).length) return true
    }
    return false
  }
  // A goal since retired, or an import, can have recorded conversions here.
  const converted = async ({ from, to }: Period) => (await rows(env, `SELECT 1 FROM vane_analytics_cells WHERE site_id IN (SELECT value FROM json_each(?1)) AND day>=?2 AND day<?3 AND kind!='pageview' AND n>0
    UNION ALL SELECT 1 FROM vane_import_events WHERE site_id IN (SELECT value FROM json_each(?1)) AND day>=?2 AND day<?3 AND kind!='pageview' LIMIT 1`, scope, from, to)).length > 0
  const sent = async ({ from, to }: Period) => (await rows(env, `SELECT 1 FROM vane_custom_events WHERE site_id IN (SELECT value FROM json_each(?)) AND day>=? AND day<? AND revenue_micros IS NOT NULL LIMIT 1`, scope, from, to)).length > 0
  const arrived = await Promise.all(periods.map(async (p, i) => money[i]!.sent.length > 0 || sent(p)))
  // A quiet week in a shop is a real zero: its revenue goal has matched before.
  const earned = async ({ to }: Period) => {
    for (const { id, config } of sites) for (const [name, goal] of Object.entries(config.customGoals ?? {}))
      if (goal.revenue && await firstRecordedDay(env, id, name, '0000', dayBefore(to))) return true
    return false
  }
  return Promise.all(periods.map(async (period, i) => {
    const conversions = await goalsSet(period) || await converted(period) ? undefined
      : goalSites.length ? 'No goal was set yet in this period, so nothing counted conversions.'
      : `No goal is set for ${many ? 'these sites' : 'this site'}, so nothing counts conversions.`
    const known = arrived.some((yes, j) => yes && periods[j]!.from < period.to) || await earned(period)
    const revenue = !known ? 'No event sent an amount of money in this period or the one it is compared with, so nothing counted revenue.'
      : money[i]!.sent.length && !money[i]!.orders ? `Every amount in this period is in a currency without an exchange rate, so none is in this figure: ${money[i]!.unconverted.map(u => `${u.currency} ${shown(u.amount)} from ${u.orders} ${u.orders === 1 ? 'event' : 'events'}`).join(', ')}. The owner can change the site's currency in Settings, which counts past days too, or add a rate, which counts from its date.` : undefined
    return { ...(conversions ? { conversions } : {}), ...(revenue ? { revenue } : {}) }
  }))
}

/** A report row whose uncounted figures are unknown rather than zero. */
export function withUnknowns<T extends object>(row: T, missing: NotMeasured): Unknowns<T> {
  const blank = (keys: string[]) => Object.fromEntries(keys.filter(key => key in row).map(key => [key, null]))
  return { ...row, ...(missing.conversions ? blank(['conversions', 'conversionRate']) : {}),
    ...(missing.revenue ? blank(['revenue', 'revenuePerVisitor']) : {}) } as Unknowns<T>
}
type Unknowns<T> = { [K in keyof T]: K extends 'conversions' | 'conversionRate' | 'revenue' | 'revenuePerVisitor' ? T[K] | null : T[K] }
