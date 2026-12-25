import { holiday, windowsOn, type Window } from './alert-baseline'
import { rows, type Env, type Site } from './core'
import { localMidnight } from './periods'
import { eventsByDay } from './raw/by-day'
import { trackingOutagesFor } from './tracking-outages'
import { localDay } from './visitors'

// A tag that is lost at eleven and back at three leaves a day that only looks quiet: its other hours were counted. What
// gives it away is the silence itself. A stretch without one page load is compared with the same local hours on earlier
// days of the same kind (working days with working days, weekends with weekends).
//
// It is named only when visitors usually arrive in those hours, in a number that chance does not turn into none:
// - at least 5 earlier working days, or 4 earlier weekend days, of the last 28, after the first day it was counted;
// - at least 3 visitors in those hours on every one of them (one exception is allowed from 8 days on);
// - on average more visitors than ln(300 × a day's visitors × the names compared), and at least 5, after taking off as
//   much as the site was quieter than usual that day.
// The last line is the chance rule: a day has about as many places for a pause to begin as it has visitors, and a pause
// in which n visitors were expected comes about by itself once in e^n. So a new or a quiet site raises nothing.
// A report of a day or two passes a smaller `chance` than 300 and takes 2 visitors on each day: it wakes nobody, and it
// says that the time can have been a quiet one.
const DAY = 86400000, SLOT = 900000, DAY_SLOTS = DAY / SLOT, MIN_SLOTS = 4
const FEW = 4, EARLIER_DAYS = 28, JUDGED_DAYS = 62, MIN_WORKING_DAYS = 5, MIN_WEEKEND_DAYS = 4, MIN_VISITORS = 3, REPORT_MIN_VISITORS = 2, MIN_USUAL = 5, CHANCE = 300, PAGE_LOADS = 60

/** Per quarter of an hour of a local day: page loads, and visitors whose first page load of the day this was. */
export interface DayProfile { loads: number[]; arrivals: number[] }
export type Profiles = Map<string, DayProfile>
/** `busy` is the part of a silence in which its visitors usually arrive, without the empty hours before and after it. */
export interface Silence { start: number; end: number; usual: number; busy: { start: number; end: number } }
export interface SilentTime { kind: 'site' | 'hostname' | 'page'; name: string; day: string; start: number; end: number; usual: number; ongoing: boolean; busy?: { start: number; end: number }; around?: { name: string; start: number; end: number; usual: number; busy: { start: number; end: number } }[] }

const shift = (day: string, days: number) => new Date(Date.parse(day) + days * DAY).toISOString().slice(0, 10)
const weekend = (day: string) => [0, 6].includes(new Date(day).getUTCDay())
/** How many quarters at the start of a silence hold next to none of its visitors: a tenth of them, and two at most. */
const edge = (arrivals: number[], all: number) => { let sum = 0; return Math.max(0, arrivals.findIndex(n => (sum += n) > Math.min(all / 10, 2))) }
const between = (counts: number[] | undefined, start: number, end: number) => (counts ?? []).slice(start, end).reduce((sum, n) => sum + n, 0)

/** The silent stretches of a day, in quarters of an hour from its midnight. `through` is where a running day ends for now, and
 * `whole` holds the days of the whole site when `profiles` are those of one of its names. The visitors of a `planned` quarter
 * were not to be expected, so a silence is weighed by the others. */
export function silences(profiles: Profiles, day: string, comparable: string[], names: number, through = DAY_SLOTS, chance = CHANCE, whole = profiles, planned: boolean[] = []): Silence[] {
  const first = [...profiles.keys()].sort()[0]
  if (first === undefined) return []
  const days = comparable.filter(d => d > first && d < day && weekend(d) === weekend(day))
  // Empty days right before this one belong to the same silence, and must not make it the usual one. A day that is always
  // empty, such as a Wednesday the shop is shut, still tells that empty is usual.
  while (days.length && !profiles.get(days[days.length - 1]!)?.loads.some(Boolean)) days.pop()
  if (days.length < (weekend(day) ? MIN_WEEKEND_DAYS : MIN_WORKING_DAYS)) return []
  const daily = days.reduce((sum, d) => sum + between(profiles.get(d)?.arrivals, 0, DAY_SLOTS), 0) / days.length
  const enough = Math.max(MIN_USUAL, Math.log(chance * Math.max(1, daily) * Math.max(1, names)))
  const loads = profiles.get(day)?.loads ?? [], found: Silence[] = []
  for (let start = 0; start < through;) {
    if (loads[start]) { start++; continue }
    let end = start
    while (end < through && !loads[end]) end++
    const open = Array.from({ length: end - start }, (_, i) => start + i).filter(slot => !planned[slot])
    if (open.length >= MIN_SLOTS) {
      const usual = days.map(d => open.reduce((sum, slot) => sum + (profiles.get(d)?.arrivals[slot] ?? 0), 0)).sort((a, b) => a - b)
      const mean = usual.reduce((sum, n) => sum + n, 0) / usual.length
      // On a quiet day fewer visitors were to be expected in these hours too. What the whole site counted besides them tells
      // how quiet it was: a small address alone has too few visitors to tell.
      const rest = between(whole.get(day)?.arrivals, 0, through)
      const usualRest = days.reduce((sum, d) => sum + between(whole.get(d)?.arrivals, 0, through), 0) / days.length - mean
      const quiet = Math.min(1, (rest + FEW) / (usualRest + FEW))
      if (usual[usual.length >= 8 ? 1 : 0]! >= (chance < CHANCE ? REPORT_MIN_VISITORS : MIN_VISITORS) && mean * quiet >= enough) {
        const arrivals = Array.from({ length: end - start }, (_, i) => days.reduce((sum, d) => sum + (profiles.get(d)?.arrivals[start + i] ?? 0), 0) / days.length)
        // A planned quarter has its reason on record, so what is left to explain begins and ends with the others.
        const unplanned = arrivals.map((n, i) => planned[start + i] ? 0 : n), left = unplanned.reduce((sum, n) => sum + n, 0)
        found.push({ start, end, usual: Math.round(arrivals.reduce((sum, n) => sum + n, 0)), busy: { start: start + edge(unplanned, left), end: end - edge(unplanned.reverse(), left) } })
      }
    }
    start = end
  }
  return found
}

type Level = SilentTime['kind']
const NAME: Record<Level, string> = { site: "''", hostname: 'hostname', page: "COALESCE(hostname,'')||path" }

async function profilesOf(env: Env, siteId: string, level: Level, from: string, to: string, midnight: (day: string) => number) {
  // One read of the days: each visitor's page loads per quarter of an hour, marked where the visitor's day began.
  const counted = await rows<{ name: string; day: string; slot: number; loads: number; arrivals: number }>(env, `SELECT name,day,slot,loads,arrivals FROM (
    SELECT name,day,slot,SUM(n) AS loads,SUM(visitor IS NOT NULL AND slot=began) AS arrivals,SUM(SUM(n)) OVER (PARTITION BY name) AS total FROM (
      SELECT name,day,slot,visitor,COUNT(*) AS n,MIN(slot) OVER (PARTITION BY name,day,visitor) AS began FROM (
        SELECT ${NAME[level]} AS name,day,CAST(at/${SLOT} AS INTEGER) AS slot,visitor FROM ${eventsByDay}
        WHERE site_id=? AND kind='pageview' AND import_job IS NULL AND at IS NOT NULL AND day>=? AND day<?${level === 'hostname' ? ' AND hostname IS NOT NULL' : ''}
      ) GROUP BY name,day,slot,visitor
    ) GROUP BY name,day,slot
  ) WHERE total>=?`, siteId, from, to, level === 'page' ? PAGE_LOADS : 1)
  const names = new Map<string, Profiles>()
  for (const { name, day, slot, loads, arrivals } of counted) {
    const at = Number(slot) - midnight(day) / SLOT
    if (at < 0 || at >= DAY_SLOTS) continue
    let days = names.get(name)
    if (!days) names.set(name, days = new Map())
    let profile = days.get(day)
    if (!profile) days.set(day, profile = { loads: Array(DAY_SLOTS).fill(0), arrivals: Array(DAY_SLOTS).fill(0) })
    profile.loads[at]! += Number(loads)
    profile.arrivals[at]! += Number(arrivals)
  }
  return names
}

/** The hours in which a site, one of its hostnames or one of its pages was silent though visitors usually arrive then.
 * A silence of the whole site is told once, not again for each hostname, and one of a hostname not again for its pages. When
 * a hostname fell silent an hour or more before the rest, or came back after it, the whole site's silence says so (`around`).
 * Of a long range the last 62 days are read, which holds a month and the month before it. A holiday, a closed day, and a day the clock changes are neither judged nor compared with.
 * A day with a recorded tracking outage is not compared with either, and of a silence only the hours outside the outage are weighed. A warning passes the site's maintenance windows, so that announced
 * hours wake nobody; a report does not, because its figures are too low all the same. */
export async function silentHours(env: Env, value: Site, from: string, to: string, now: number, levels: Level[] = ['site', 'hostname', 'page'], chance = CHANCE, maintenance: Window[] = []): Promise<SilentTime[]> {
  const zone = value.config.timeZone ?? 'UTC', starts = new Map<string, number>()
  const midnight = (day: string) => { let at = starts.get(day); if (at === undefined) starts.set(day, at = localMidnight(day, zone)); return at }
  const tomorrow = shift(localDay(now, zone), 1), end = tomorrow < to ? tomorrow : to, judgedFrom = [from, shift(end, -JUDGED_DAYS)].sort()[1]!, since = shift(judgedFrom, -EARLIER_DAYS)
  if (judgedFrom >= end) return []
  const [closed, outages] = await Promise.all([
    rows<{ day: string }>(env, 'SELECT day FROM vane_closed_days WHERE site_id=? AND day>=? AND day<?', value.id, since, end),
    trackingOutagesFor(env, JSON.stringify([value.id]), midnight(since), midnight(end)),
  ])
  const shut = new Set(closed.map(r => r.day)), days: string[] = []
  for (let day = since; day < end; day = shift(day, 1)) if (midnight(day) < now && !shut.has(day) && !holiday(day) && midnight(shift(day, 1)) - midnight(day) === DAY) days.push(day)
  const missed = (start: number, stop: number) => outages.some(o => o.start_at < stop && o.end_at > start)
  const comparable = days.filter(day => !missed(midnight(day), midnight(day) + DAY)), judged = days.filter(day => day >= judgedFrom)
  if (!judged.length) return []
  const found: SilentTime[] = [], read = new Map<Level, Map<string, Profiles>>()
  const load = async (level: Level) => { let names = read.get(level); if (!names) read.set(level, names = await profilesOf(env, value.id, level, since, end, midnight)); return names }
  for (const level of levels) {
    const names = await load(level)
    // A hostname beside no other is the site itself.
    if (level === 'hostname' && names.size < 2) continue
    const around = level === 'site' ? null : (await load('site')).get('')
    for (const [name, profiles] of names) for (const day of judged) {
      const start = midnight(day), through = Math.min(DAY_SLOTS, Math.floor((now - start) / SLOT)), windows = windowsOn(maintenance, day)
      const planned = Array.from({ length: DAY_SLOTS }, (_, slot) => windows.some(w => w.start_minute < (slot + 1) * 15 && w.end_minute > slot * 15) || missed(start + slot * SLOT, start + (slot + 1) * SLOT))
      for (const silence of silences(profiles, day, comparable.filter(d => d >= shift(day, -EARLIER_DAYS)), names.size, through, chance, around ?? profiles, planned)) {
        const [at, stop] = [start + silence.start * SLOT, start + silence.end * SLOT]
        const busy = { start: start + silence.busy.start * SLOT, end: start + silence.busy.end * SLOT }
        // The rest of the site has to be counted in those hours, or nothing says that it is this name.
        if (around && !between(around.get(day)?.loads, silence.start, silence.end)) continue
        // One that lasted much longer is a fault of its own, and is not hidden behind the short one.
        const told = found.find(f => 2 * (Math.min(f.end, stop) - Math.max(f.start, at)) >= stop - at && (f.kind === 'site' || f.kind === 'hostname' && level === 'page' && name.startsWith(f.name + '/')))
        if (told) {
          if (level === 'hostname' && at <= told.start && stop >= told.end && stop - at - (told.end - told.start) >= MIN_SLOTS * SLOT) (told.around ??= []).push({ name, start: at, end: stop, usual: silence.usual, busy })
          continue
        }
        found.push({ kind: level, name, day, start: at, end: stop, usual: silence.usual, busy, ongoing: through < DAY_SLOTS && silence.end === through })
      }
    }
  }
  return found.sort((a, b) => a.start - b.start || a.name.localeCompare(b.name))
}

/** Whether a silence is the maintenance that the owner entered, and no riddle. Half an hour before and after may be quiet by
 * chance, and the hours in which nobody usually comes, such as the night before a morning's work, say nothing. Work that was
 * entered in two windows, one after the other, is one stretch. */
function inMaintenance(s: SilentTime, windows: Window[], zone: string): boolean {
  const spans: { from: number; to: number }[] = []
  for (const w of windowsOn(windows, s.day).sort((a, b) => a.start_minute - b.start_minute)) {
    const last = spans.at(-1)
    if (last && w.start_minute <= last.to) last.to = Math.max(last.to, w.end_minute)
    else spans.push({ from: w.start_minute, to: w.end_minute })
  }
  const midnight = localMidnight(s.day, zone), { start, end } = s.busy ?? s
  return spans.some(span => start >= midnight + (span.from - 30) * 60000 && end <= midnight + (span.to + 30) * 60000)
}

/** The silences that are maintenance, and those that are not. An address that was silent for longer than the maintenance of
 * the whole site lost those hours to something else, so it stands among the second, unless `settled` says that the owner
 * closed it or that its day is named already. */
export function byMaintenance(silent: SilentTime[], windows: Window[], zone: string, settled: (s: SilentTime) => boolean) {
  const planned = silent.filter(s => inMaintenance(s, windows, zone))
  const longer = planned.flatMap(s => (s.around ?? []).map((a): SilentTime => ({ kind: 'hostname', day: s.day, ongoing: s.ongoing && a.end === s.end, ...a })))
  return { maintained: planned.map((s): SilentTime => ({ ...s, around: undefined })), unexplained: [...silent.filter(s => !planned.includes(s)), ...longer.filter(s => !settled(s) && !inMaintenance(s, windows, zone))] }
}

const clockOf = (zone: string) => { const format = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }); return (at: number) => format.format(at) }

/** Where the owner writes down that a tag was missing. A tracking outage takes the time of every address out of a comparison
 * with the old product, so it is for the whole site. */
export function recordText(silent: { kind: SilentTime['kind'] }[]): string {
  const whole = silent.some(s => s.kind === 'site'), part = silent.some(s => s.kind !== 'site')
  return whole && part ? 'The owner can record the time in Settings as a tracking outage if the whole site was silent, and otherwise write a note on the chart.'
    : whole ? 'The owner can record the time in Settings as a tracking outage.' : 'The owner can write a note on the chart for that time.'
}

/** "shop.example.com on 2026-12-22 from 10:15 to 14:00, when about 12 visitors usually arrive", for the first five. */
export function silentHoursText(silent: SilentTime[], zone: string, shown: (name: string) => string = name => name): string {
  const clock = clockOf(zone)
  const until = (end: number, ongoing: boolean) => ongoing ? 'until now' : `to ${clock(end) === '00:00' ? '24:00' : clock(end)}`
  const around = (s: SilentTime) => s.around?.length ? ` (${s.around.map(a => `${shown(a.name)} from ${clock(a.start)} ${until(a.end, s.ongoing && a.end === s.end)}`).join(', ')})` : ''
  const one = (s: SilentTime) => `${s.kind === 'site' ? 'the whole site' : shown(s.name)} on ${s.day} from ${clock(s.start)} ${until(s.end, s.ongoing)}${around(s)}, when about ${s.usual} visitors usually arrive`
  return silent.slice(0, 5).map(one).join('; ') + (silent.length > 5 ? ` and ${silent.length - 5} more times` : '')
}
