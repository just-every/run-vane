import { rows, type Env } from './core'
import { eventsByDay } from './raw/by-day'

// A busy hour or a good day can be one visitor. Vane says so with counts alone: how many page loads, of how many. Who it
// was, where from and which pages stay unsaid, and so does a verdict, because the same count can be a person testing the
// site, a tool that watches it, or an office whose people share one address and one browser.
const MIN_LOADS = 20, SHARE = 3
export interface OneVisitor { day: string; loads: number; of: number }

/** The days on which a single visitor made at least 20 page loads and at least a third of all, most of them first.
 * A cookie-free visitor is counted anew each day, so no longer time is looked at. */
export const oneVisitorDays = (env: Env, siteId: string, from: string, to: string): Promise<OneVisitor[]> =>
  rows<OneVisitor>(env, `SELECT day,loads,total AS "of" FROM (SELECT day,MAX(CASE WHEN visitor IS NOT NULL THEN n END) AS loads,SUM(n) AS total FROM (
    SELECT day,visitor,COUNT(*) AS n FROM ${eventsByDay} WHERE site_id=? AND kind='pageview' AND import_job IS NULL AND day>=? AND day<? GROUP BY day,visitor) GROUP BY day)
    WHERE loads>=${MIN_LOADS} AND loads*${SHARE}>=total ORDER BY loads DESC,day`, siteId, from, to)

/** The same question for a stretch of time inside a day, for an alert. */
export async function oneVisitorBetween(env: Env, siteId: string, from: number, to: number, events = 'vane_events'): Promise<OneVisitor | null> {
  const [found] = await rows<OneVisitor>(env, `SELECT '' AS day,MAX(CASE WHEN visitor IS NOT NULL THEN n END) AS loads,SUM(n) AS "of" FROM (
    SELECT e.day,e.visitor,COUNT(*) AS n FROM ${events} e WHERE e.site_id=? AND e.kind='pageview' AND e.day>=? AND e.at>=? AND e.at<? GROUP BY e.day,e.visitor)`,
    siteId, new Date(from - 86400000).toISOString().slice(0, 10), from, to)
  return found && found.loads >= MIN_LOADS && found.loads * SHARE >= found.of ? found : null
}

const UNKNOWN = 'That can be a person testing the site, a tool that watches it, or an office that shares one address. Vane cannot tell which.'
export const oneVisitorText = (days: OneVisitor[]) => days.length ? `One visitor made a large part of the page loads: ${days.slice(0, 3).map(d => `${d.loads} of ${d.of} on ${d.day}`).join('; ')}${days.length > 3 ? ` and ${days.length - 3} more ${days.length === 4 ? 'day' : 'days'}` : ''}. ${UNKNOWN}` : ''
export const oneVisitorAlertText = (found: OneVisitor | null) => found ? ` One visitor made ${found.loads} of the ${found.of} page loads in this time. ${UNKNOWN}` : ''
