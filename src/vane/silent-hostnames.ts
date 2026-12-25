import { rows, type Env } from './core'
import { eventsByDay } from './raw/by-day'

/** `missed` holds how many visitors each of the days usually has. */
export interface SilentHostname { hostname: string; days: string[]; missed: Record<string, number> }
export interface SilentPage { page: string; days: string[] }

const EARLIER_DAYS = 14, PAGE_DAYS = 6, USUAL_LOADS = 5, USUAL_VISITORS = 5
const weekend = (day: string) => [0, 6].includes(new Date(day).getUTCDay())
const since = (from: string) => new Date(Date.parse(from) - EARLIER_DAYS * 86400000).toISOString().slice(0, 10)

/** The days from `from` on which a name that usually sends page loads sent none, though the site itself was counted. What
 * is usual on a weekend is told by earlier weekend days only: a shop for offices is quiet on its first Saturday too. */
function silentDays(own: Map<string, number>, counted: string[], from: string, seenDays: number): string[] {
  let seen = 0, empty = 0
  const days: string[] = [], usual = { working: { seen: 0, sent: 0 }, weekend: { seen: 0, sent: 0 } }
  for (const day of counted) {
    const n = own.get(day) ?? 0, kind = usual[weekend(day) ? 'weekend' : 'working']
    if (n) { seen++; kind.seen++; kind.sent += n } else if (kind.seen && seen >= seenDays && kind.sent / kind.seen >= USUAL_LOADS && seen / (seen + empty) >= 0.75) { if (day >= from) days.push(day) } else if (seen && (kind.seen || kind === usual.working)) empty++
  }
  return days
}
function byName(loads: { name: string; day: string; n: number }[]) {
  const names = new Map<string, Map<string, number>>()
  for (const { name, day, n } of loads) names.set(name, (names.get(name) ?? new Map()).set(day, Number(n)))
  return names
}

/** Hostnames that usually send page loads and sent none on a day the site itself was counted. A tag missing from one of
 * several hostnames hides behind the others: their day looks whole, and a goal that is reached there reads 0. */
export async function silentHostnames(env: Env, siteId: string, from: string, to: string): Promise<SilentHostname[]> {
  const loads = await rows<{ name: string; day: string; n: number; visitors: number }>(env, `SELECT hostname AS name,day,COUNT(*) AS n,COUNT(DISTINCT visitor) AS visitors FROM ${eventsByDay} WHERE site_id=? AND kind='pageview' AND import_job IS NULL AND hostname IS NOT NULL AND day>=? AND day<? GROUP BY hostname,day ORDER BY day`, siteId, since(from), to)
  const counted = [...new Set(loads.map(r => r.day))], names = byName(loads), visitors = byName(loads.map(r => ({ ...r, n: r.visitors })))
  if (names.size < 2) return []
  // A few visitors who read several pages each make enough page loads for a usual day, and still stay away on some Sunday.
  // So a weekend day needs more visitors, unless the hostname was silent on the day before it too.
  const enough = (hostname: string, day: string) => {
    const same = [...visitors.get(hostname)!].filter(([d]) => d < day && weekend(d)).map(([, n]) => n)
    return same.reduce((sum, n) => sum + n, 0) >= USUAL_VISITORS * same.length
  }
  return [...names].map(([hostname, own]) => {
    const told = new Set<string>()
    for (const day of silentDays(own, counted, '', 3)) if (!weekend(day) || told.has(counted[counted.indexOf(day) - 1]!) || enough(hostname, day)) told.add(day)
    const days = [...told].filter(day => day >= from), mine = visitors.get(hostname)!, first = [...mine.keys()][0]!
    // What earlier days of the same kind had, without the empty ones that are told.
    const missed: Record<string, number> = {}, usual = { working: { days: 0, visitors: 0 }, weekend: { days: 0, visitors: 0 } }
    for (const day of counted) if (day >= first) {
      const same = usual[weekend(day) ? 'weekend' : 'working']
      if (told.has(day)) missed[day] = same.visitors / Math.max(1, same.days)
      else { same.days++; same.visitors += mine.get(day) ?? 0 }
    }
    return { hostname, days, missed }
  }).filter(s => s.days.length)
}

/** Whether visitors were expected in a number that chance does not turn into none: that happens by itself once in e^7. */
export const beyondChance = ({ days, missed }: SilentHostname) => days.reduce((sum, day) => sum + missed[day]!, 0) >= 7

/** Pages that usually send page loads and sent none for two counted days in a row, the second of them in the period.
 * One empty day happens to a small page by chance. The pages of a hostname that was silent itself are left to
 * silentHostnames. */
export async function silentPages(env: Env, siteId: string, from: string, to: string, hostnames: SilentHostname[] = []): Promise<SilentPage[]> {
  const counted = (await rows<{ day: string }>(env, `SELECT DISTINCT day FROM ${eventsByDay} WHERE site_id=? AND kind='pageview' AND import_job IS NULL AND day>=? AND day<? ORDER BY day`, siteId, since(from), to)).map(r => r.day)
  // Only a page with enough loads to have a usual day is read, so a site with very many pages costs one grouped read.
  const loads = await rows<{ hostname: string | null; path: string; day: string; n: number }>(env, `SELECT hostname,path,day,n FROM (SELECT hostname,path,day,COUNT(*) AS n,SUM(COUNT(*)) OVER (PARTITION BY hostname,path) AS total FROM ${eventsByDay} WHERE site_id=? AND kind='pageview' AND import_job IS NULL AND day>=? AND day<? GROUP BY hostname,path,day) WHERE total>=? ORDER BY day`, siteId, since(from), to, PAGE_DAYS * USUAL_LOADS)
  const quiet = new Set(hostnames.map(s => s.hostname))
  const pages = byName(loads.filter(r => !r.hostname || !quiet.has(r.hostname)).map(r => ({ name: (r.hostname ?? '') + r.path, day: r.day, n: r.n })))
  return [...pages].flatMap(([page, own]) => {
    const silent = new Set(silentDays(own, counted, '', PAGE_DAYS)), told = new Set<string>()
    for (const [i, day] of counted.entries()) if (i && day >= from && silent.has(day) && silent.has(counted[i - 1]!)) { told.add(counted[i - 1]!); told.add(day) }
    return told.size ? [{ page, days: [...told] }] : []
  })
}

const listed = (name: string, days: string[]) => `${name} on ${days.slice(0, 5).join(', ')}${days.length > 5 ? ` and ${days.length - 5} more day${days.length > 6 ? 's' : ''}` : ''}`
export const silentHostnamesText = (silent: SilentHostname[]) => silent.map(s => listed(s.hostname, s.days)).join('; ')
export const silentPagesText = (silent: SilentPage[]) => silent.slice(0, 5).map(s => listed(s.page, s.days)).join('; ') + (silent.length > 5 ? ` and ${silent.length - 5} more page${silent.length > 6 ? 's' : ''}` : '')
