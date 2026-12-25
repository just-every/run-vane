import { siteWindows, windowsOn } from './alert-baseline'
import { closedAddresses } from './closed-addresses'
import { consentChangeText, consentPeriod } from './consent-change'
import { rows, type Env, type Site } from './core'
import { oneVisitorDays, oneVisitorText } from './one-visitor'
import { silentHostnames, silentHostnamesText, silentPages, silentPagesText } from './silent-hostnames'
import { localMidnight } from './periods'
import { eventsByDay } from './raw/by-day'
import { recordText, silentHours, silentHoursText, type SilentTime } from './silent-hours'
import { trackingOutagesFor, type TrackingOutage } from './tracking-outages'
import { unlinked } from './unlinked'
import { outageRange } from './views/tracking-outages'
import { localDay } from './visitors'

// What a reader has to know before comparing two periods: time that was not measured, time that looks as if it was not,
// the day counting began, the day consent changed, and a day made by one visitor. The report mail, the dashboard and the public pages say it in the
// same words. `measured` is false when a part of either period is known to be missing, and `whole` is false as soon as it
// may be, so that no change between them is printed as if it were like for like.
// How sure a report is before it names a quiet time (the `chance` of silent-hours.ts). A daily and a weekly report use the same
// number, so the week does not drop what the day has named. A longer report has more days to be wrong about, so it asks for
// more visitors. An alert, which wakes somebody, stays with its own rule.
const REPORT_CHANCE = 50, REPORT_DAYS = 14
export interface PeriodNotes { known: string[]; looks: string[]; looksBefore: string[]; busy: string[]; whole: boolean; measured: boolean }
export interface Periods { from: string; to: string; previousFrom: string; previousTo: string; timeZone: string; trackingOutages?: TrackingOutage[]; previousTrackingOutages?: TrackingOutage[]
  /** The figures leave imported history out. */ importedOff?: boolean
  /** The reader must not learn how often a page was opened, such as the thank-you page of a shop. */ withoutPages?: boolean }

/** The first day Vane itself counted, which began with the tag and not at midnight, and whether imported days in the figures lie before it. */
const firstCounted = async (env: Env, siteId: string, importedOff = false) =>
  (await rows<{ day: string | null; earlier: number }>(env, `SELECT d AS day,${importedOff ? '0' : 'EXISTS(SELECT 1 FROM vane_import_events WHERE site_id=?1 AND day<d)'} AS earlier FROM (SELECT MIN(d) AS d FROM (
    SELECT MIN(day) AS d FROM vane_admission WHERE site_id=?1 UNION ALL SELECT * FROM (SELECT day FROM ${eventsByDay} WHERE site_id=?1 ORDER BY day LIMIT 1)))`, siteId))[0]!

function outageLines(p: Periods): string[] {
  return ([[p.trackingOutages, 'this period'], [p.previousTrackingOutages, 'the period before']] as const).flatMap(([list, when]) => (list ?? []).length
    ? [`Tracking outage on record in ${when}: ${list!.slice(0, 3).map(o => outageRange(o, p.timeZone)).join('; ')}${list!.length > 3 ? ` and ${list!.length - 3} more` : ''}. What was missed is unknown and in no figure here.`] : [])
}

function firstDayLines(p: Periods, { day, earlier }: Awaited<ReturnType<typeof firstCounted>>): string[] {
  if (!day) return []
  if (day >= p.from && day < p.to) return [`The first day Vane counted is ${day}, which can be only part of a day.${day === p.from || earlier ? '' : ' The days of this period before it are missing.'}`]
  if (day >= p.previousFrom && day < p.previousTo) return [earlier ? `The first day Vane counted is ${day}, in the period before. It can be only part of a day.`
    : `Counting began on ${day}, in the period before. That period is not a whole one, so a change from it says little.`]
  return []
}

/** The notes a public page or shared link may show: what the owner recorded, and when counting began. What only looks
 * wrong, and which address it is about, is for the team. */
export async function publicNotes(env: Env, value: Site, p: Periods): Promise<string[]> {
  const [first, asked] = await Promise.all([firstCounted(env, value.id, p.importedOff), consentPeriod(env, value, p.previousFrom, p.to)])
  return [...outageLines(p), ...firstDayLines(p, first), ...consentChangeText(asked)]
}

/** Beside each change, where it is read, and not only in a note further on. Empty when the periods can be compared. */
export const careText = (notes: PeriodNotes) => notes.whole ? '' : notes.measured ? 'some visits may be missing' : 'not like for like'

/** The same beside a change of the pageviews. One visitor moves those a lot, and the count of visitors by one. */
export const pageviewCare = (notes: PeriodNotes) => [careText(notes), notes.busy.length ? 'one visitor made a large part' : ''].filter(Boolean).join(', and ')

/** A segment's own usual hours are not known, so its report says only what is on record. */
export const segmentNotes = (known: string[]): PeriodNotes => ({ known, looks: [], looksBefore: [], busy: [], measured: !known.length, whole: !known.length })

export async function periodNotes(env: Env, value: Site, p: Periods, now: number, shown: (text: string) => string = unlinked): Promise<PeriodNotes> {
  const today = localDay(now, p.timeZone), wholeTo = p.to < today ? p.to : today
  // The period before is read together with this one when it lies right before it.
  const adjoining = p.previousTo === p.from, since = adjoining ? p.previousFrom : p.from
  const [first, outages, hostnames, hours, busy, windows, asked] = await Promise.all([
    firstCounted(env, value.id, p.importedOff),
    trackingOutagesFor(env, JSON.stringify([value.id]), localMidnight(since, p.timeZone), localMidnight(p.to, p.timeZone)),
    silentHostnames(env, value.id, since, wholeTo),
    silentHours(env, value, since, p.to, now, p.withoutPages ? ['site', 'hostname'] : undefined, REPORT_CHANCE * Math.max(1, (Date.parse(p.to) - Date.parse(since)) / 86400000 / REPORT_DAYS)),
    oneVisitorDays(env, value.id, since, p.to),
    siteWindows(env, value.id),
    consentPeriod(env, value, p.previousFrom, p.to),
  ])
  const pages = p.withoutPages ? [] : await silentPages(env, value.id, since, wholeTo, hostnames)
  // Hours the owner entered as maintenance are no riddle. Half an hour before and after may be quiet by chance.
  const planned = (s: SilentTime) => windowsOn(windows, s.day).some(w => { const from = (s.start - localMidnight(s.day, p.timeZone)) / 60000, to = (s.end - localMidnight(s.day, p.timeZone)) / 60000; return from >= w.start_minute - 30 && to <= w.end_minute + 30 })
  const closed = await closedAddresses(env, value, [...hostnames.map(s => s.hostname), ...pages.map(s => s.page), ...hours.filter(s => s.kind !== 'site').map(s => s.name)], since)
  const dayAfter = (day: string) => localMidnight(new Date(Date.parse(day) + 86400000).toISOString().slice(0, 10), p.timeZone)
  // An empty day that the owner has recorded as a tracking outage, for at least half of it, has its line under what is known.
  const recorded = (day: string) => outages.some(o => Math.min(o.end_at, dayAfter(day)) - Math.max(o.start_at, localMidnight(day, p.timeZone)) >= 12 * 3600000)
  const looksNow: string[] = [], looksBefore: string[] = []
  for (const [start, end, when] of [[p.from, p.to, ''], [since, p.from, ' In the period before:']] as const) {
    if (start >= end) continue
    const looks = when ? looksBefore : looksNow
    const within = <T extends { days: string[] }>(list: T[]) => list.map(s => ({ ...s, days: s.days.filter(d => d >= start && d < end) })).filter(s => s.days.length)
    // A page is named for two empty days in a row, so both stay together, in the period that holds the later one.
    const last = (s: { days: string[] }) => s.days[s.days.length - 1]!, paths = pages.map(s => ({ ...s, days: s.days.filter(d => !closed(s.page, dayAfter(d)) && !recorded(d)) })).filter(s => s.days.length > 1 && last(s) >= start && last(s) < end)
    const hosts = within(hostnames.map(s => ({ ...s, days: s.days.filter(d => !closed(s.hostname, dayAfter(d)) && !recorded(d)) }))), lead = when ? `${when.trim()} no` : 'No'
    if (hosts.length) looks.push(`${lead} page load arrived from ${silentHostnamesText(hosts)}, though the rest of the site was counted. If the tag was missing there, those visits and goals are in no figure here. If the address was closed on purpose, the owner can take it out of Extra allowed origins in Settings, and reports no longer name it.`)
    if (paths.length) looks.push(`${lead} page load arrived from ${shown(silentPagesText(paths))}, though the page usually sends some. If it is still online, look whether its tag is missing.`)
    // A day that is empty from end to end has its line above.
    const told = (s: SilentTime) => (s.kind === 'hostname' ? hosts.some(h => h.hostname === s.name && h.days.includes(s.day)) : paths.some(h => h.page === s.name && h.days.includes(s.day))) || hosts.some(h => s.kind === 'page' && s.name.startsWith(h.hostname + '/') && h.days.includes(s.day))
    const untold = hours.filter(s => !(s.kind !== 'site' && closed(s.name, s.end)) && s.day >= start && s.day < end && !told(s)), maintained = untold.filter(planned).map(s => ({ ...s, around: undefined }))
    // An address that was silent for longer than the maintenance lost those hours to something else.
    const longer = untold.filter(planned).flatMap(s => (s.around ?? []).filter(a => !closed(a.name, a.end)).map((a): SilentTime => ({ kind: 'hostname', day: s.day, ongoing: s.ongoing && a.end === s.end, ...a })))
    const parts = [...untold.filter(s => !planned(s)), ...longer]
    if (maintained.length) looks.push(`${lead} page load arrived from ${silentHoursText(maintained, p.timeZone, shown)}. That is the maintenance time entered in Settings, so the figures are lower by the visits it cost.`)
    if (parts.length) looks.push(`${lead} page load arrived from ${silentHoursText(parts, p.timeZone, shown)}. That is either a very quiet time or a lost tag. If the tag was missing, those visits are in no figure here. ${recordText(parts)}`)
  }
  const known = [...outageLines(p), ...firstDayLines(p, first), ...consentChangeText(asked)]
  const own = busy.filter(d => d.day >= p.from), before = busy.filter(d => d.day < p.from)
  return { known, looks: looksNow, looksBefore, busy: [oneVisitorText(own), before.length ? `In the period before: ${oneVisitorText(before).replace(/^One/, 'one')}` : ''].filter(Boolean), measured: !known.length, whole: !known.length && !looksNow.length && !looksBefore.length }
}
