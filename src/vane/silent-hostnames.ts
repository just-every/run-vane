import { rows, type Env } from './core'

export interface SilentHostname { hostname: string; days: string[] }

/** Hostnames that usually send page loads and sent none on a day the site itself was counted. A tag missing from one of
 * several hostnames hides behind the others: their day looks whole, and a goal that is reached there reads 0. */
export async function silentHostnames(env: Env, siteId: string, from: string, to: string): Promise<SilentHostname[]> {
  const since = new Date(Date.parse(from) - 14 * 86400000).toISOString().slice(0, 10)
  const loads = await rows<{ hostname: string; day: string; n: number }>(env, "SELECT hostname,day,COUNT(*) AS n FROM vane_events WHERE site_id=? AND kind='pageview' AND import_job IS NULL AND hostname IS NOT NULL AND day>=? AND day<? GROUP BY hostname,day ORDER BY day", siteId, since, to)
  const counted = [...new Set(loads.map(r => r.day))], byHostname = new Map<string, Map<string, number>>()
  for (const { hostname, day, n } of loads) byHostname.set(hostname, (byHostname.get(hostname) ?? new Map()).set(day, Number(n)))
  if (byHostname.size < 2) return []
  const silent: SilentHostname[] = []
  for (const [hostname, own] of byHostname) {
    let seen = 0, sent = 0, empty = 0
    const days: string[] = []
    for (const day of counted) {
      const n = own.get(day) ?? 0
      if (n) { seen++; sent += n } else if (seen >= 3 && sent / seen >= 5 && seen / (seen + empty) >= 0.75) { if (day >= from) days.push(day) } else if (seen) empty++
    }
    if (days.length) silent.push({ hostname, days })
  }
  return silent
}

export const silentHostnamesText = (silent: SilentHostname[]) => silent.map(s => `${s.hostname} on ${s.days.slice(0, 5).join(', ')}${s.days.length > 5 ? ` and ${s.days.length - 5} more days` : ''}`).join('; ')
