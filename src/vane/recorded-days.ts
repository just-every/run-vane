import { rows, type Env, type Site } from './core'
import { localMidnight } from './periods'
import { eventsByDay } from './raw/by-day'
import { trackingOutagesFor } from './tracking-outages'

const DAY = 86400000, SLOT = 900000, EARLIER_DAYS = 28, COVERED = 0.9
const shift = (day: string, days: number) => new Date(Date.parse(day) + days * DAY).toISOString().slice(0, 10)

/** Whether an empty day of a name (a hostname, or a page after its hostname) is one the owner has recorded as a tracking
 * outage. The outages have to cover the hours in which nine of ten of its hostname's page loads usually arrive: an outage of
 * the morning says nothing about an address that stayed silent in the afternoon too. After four weeks of silence nothing
 * says any more what is usual, and then they have to cover half of the day. */
export async function recordedDays(env: Env, value: Site, silent: { name: string; days: string[] }[]): Promise<(name: string, day: string) => boolean> {
  const zone = value.config.timeZone ?? 'UTC', days = [...new Set(silent.flatMap(s => s.days))].sort()
  if (!days.length) return () => false
  const starts = new Map<string, number>(), midnight = (day: string) => { let at = starts.get(day); if (at === undefined) starts.set(day, at = localMidnight(day, zone)); return at }
  const outages = await trackingOutagesFor(env, JSON.stringify([value.id]), midnight(days[0]!), midnight(shift(days.at(-1)!, 1)))
  const touched = days.filter(day => outages.some(o => o.start_at < midnight(shift(day, 1)) && o.end_at > midnight(day)))
  if (!touched.length) return () => false
  const hostnameOf = (name: string) => name.split('/')[0]!, usual = new Map<string, Map<string, number[]>>()
  // The page loads of each earlier day per quarter of an hour, by the clock of the site.
  for (const { hostname, day, slot, n } of await rows<{ hostname: string; day: string; slot: number; n: number }>(env, `SELECT COALESCE(hostname,'') AS hostname,day,CAST(at/${SLOT} AS INTEGER) AS slot,COUNT(*) AS n FROM ${eventsByDay}
      WHERE site_id=? AND kind='pageview' AND import_job IS NULL AND at IS NOT NULL AND day>=? AND day<? AND COALESCE(hostname,'') IN (SELECT value FROM json_each(?)) GROUP BY 1,day,slot`,
      value.id, shift(touched[0]!, -EARLIER_DAYS), touched.at(-1)!, JSON.stringify([...new Set(silent.map(s => hostnameOf(s.name)))]))) {
    const own = usual.get(hostname) ?? new Map<string, number[]>(), loads = own.get(day) ?? Array<number>(100).fill(0)
    usual.set(hostname, own.set(day, loads))
    loads[Number(slot) - midnight(day) / SLOT] = Number(n)
  }
  const covers = new Map(touched.map(day => [day, Array.from({ length: Math.round((midnight(shift(day, 1)) - midnight(day)) / SLOT) }, (_, slot) => {
    const at = midnight(day) + slot * SLOT
    return outages.some(o => o.start_at < at + SLOT && o.end_at > at)
  })]))
  const recorded = (hostname: string, day: string) => {
    const covered = covers.get(day)
    if (!covered) return false
    let all = 0, during = 0
    for (let ago = 1; ago <= EARLIER_DAYS; ago++) usual.get(hostname)?.get(shift(day, -ago))?.forEach((n, slot) => { all += n; if (covered[Math.min(slot, covered.length - 1)]) during += n })
    return all ? during >= COVERED * all : 2 * covered.filter(Boolean).length >= covered.length
  }
  return (name, day) => recorded(hostnameOf(name), day)
}
