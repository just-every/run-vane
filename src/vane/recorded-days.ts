import { rows, type Env, type Site } from './core'
import { localMidnight } from './periods'
import { eventsByDay } from './raw/by-day'
import { trackingOutagesFor } from './tracking-outages'

const DAY = 86400000, SLOT = 900000, EARLIER_DAYS = 28, COVERED = 0.9
const shift = (day: string, days: number) => new Date(Date.parse(day) + days * DAY).toISOString().slice(0, 10)

/** Whether an empty day of a name (a hostname, or a page after its hostname) is one the owner has recorded as a tracking
 * outage. The outages have to cover the hours in which nine of ten of its hostname's page loads usually arrive: an outage of
 * the morning says nothing about an address that stayed silent in the afternoon too. */
export async function recordedDays(env: Env, value: Site, silent: { name: string; days: string[] }[]): Promise<(name: string, day: string) => boolean> {
  const zone = value.config.timeZone ?? 'UTC', days = [...new Set(silent.flatMap(s => s.days))].sort()
  if (!days.length) return () => false
  const outages = await trackingOutagesFor(env, JSON.stringify([value.id]), localMidnight(days[0]!, zone), localMidnight(shift(days.at(-1)!, 1), zone))
  const recorded = new Set<string>(), key = (name: string, day: string) => `${day} ${name.split('/')[0]!}`, asked = new Set<string>()
  for (const { name, days } of outages.length ? silent : []) for (const day of days) {
    const start = localMidnight(day, zone), end = localMidnight(shift(day, 1), zone)
    if (asked.has(key(name, day)) || !outages.some(o => o.start_at < end && o.end_at > start)) continue
    asked.add(key(name, day))
    const loads = await rows<{ day: string; slot: number; n: number }>(env, `SELECT day,CAST(at/${SLOT} AS INTEGER) AS slot,COUNT(*) AS n FROM ${eventsByDay}
      WHERE site_id=? AND kind='pageview' AND import_job IS NULL AND at IS NOT NULL AND day>=? AND day<? AND COALESCE(hostname,'')=? GROUP BY day,slot`, value.id, shift(day, -EARLIER_DAYS), day, name.split('/')[0]!)
    let usual = 0, covered = 0
    for (const { day: earlier, slot, n } of loads) {
      // The same quarter of an hour, by the clock of the site, on the day asked about.
      const at = start + Number(slot) * SLOT - localMidnight(earlier, zone)
      usual += Number(n)
      if (outages.some(o => o.start_at < at + SLOT && o.end_at > at)) covered += Number(n)
    }
    if (covered && covered >= COVERED * usual) recorded.add(key(name, day))
  }
  return (name, day) => recorded.has(key(name, day))
}
