import { rows, type Env, type Site } from './core'
import { eventsByDay } from './raw/by-day'

const open = (value: Site) => [value.origin, ...(value.config.origins ?? [])].map(origin => new URL(origin).hostname)
const hostnameOf = (name: string) => name.split('/')[0]!

/** Whether the silence of a name (a hostname, or a page after its hostname) that ended at `end` is that of an address the owner
 * closed: one taken out of the site's allowed origins that has sent no page load since. Vane refuses page loads from there,
 * so its silence is no riddle and lowers no figure. A silence it came back from was one of a site in use, and stays named.
 * `from` is the first day of the silences asked about. */
export async function closedAddresses(env: Env, value: Site, names: string[], from: string): Promise<(name: string, end: number) => boolean> {
  const allowed = new Set(open(value)), taken = [...new Set(names.map(hostnameOf))].filter(hostname => hostname && !allowed.has(hostname))
  const last = new Map(taken.length ? (await rows<{ hostname: string; at: number }>(env, `SELECT hostname,MAX(at) AS at FROM ${eventsByDay}
    WHERE site_id=? AND kind='pageview' AND import_job IS NULL AND day>=? AND hostname IN (SELECT value FROM json_each(?)) GROUP BY hostname`, value.id, from, JSON.stringify(taken))).map(r => [r.hostname, Number(r.at)]) : [])
  return (name, end) => taken.includes(hostnameOf(name)) && (last.get(hostnameOf(name)) ?? 0) < end
}

/** The hostnames the site still allows, for a query that leaves the closed ones out. */
export const allowedHostnames = (value: Site) => JSON.stringify([...new Set(open(value))])
