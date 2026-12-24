import { auditStatement } from './audit'
import { instant } from './email-reports'
import { atomic, inScope, insist, role, rows, site, statement, uid, type Actor, type Env } from './core'
import { oneLine } from './paths'

export interface TrackingOutage { start_at: number; end_at: number }
export const NOTE_LENGTH = 200

/** With its note, for the owner's Settings. No report, message, shared page or agent answer reads a note. */
export const siteTrackingOutages = (env: Env, siteId: string) =>
  rows<TrackingOutage & { id: string; note: string | null }>(env, 'SELECT id,start_at,end_at,note FROM vane_tracking_outages WHERE site_id=? ORDER BY start_at DESC,end_at DESC', siteId)

export const trackingOutagesFor = (env: Env, scope: string, start: number, end: number) =>
  rows<TrackingOutage>(env, `SELECT DISTINCT start_at,end_at FROM vane_tracking_outages
    WHERE site_id IN (SELECT value FROM json_each(?)) AND start_at<? AND end_at>? ORDER BY start_at,end_at`, scope, end, start)

/** Whether part of [start, end) was not measured. A low or empty count of such a time is unknown, not a drop. */
export async function unmeasured(env: Env, siteId: string, from: number, to: number) {
  const outages = await trackingOutagesFor(env, JSON.stringify([siteId]), from, to)
  return (start: number, end: number) => outages.some(outage => outage.start_at < end && outage.end_at > start)
}

function minuteIn(value: unknown, zone: string): number {
  const text = String(value ?? '')
  const at = Date.parse(text + 'Z')
  insist(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(text) && Number.isFinite(at) && new Date(at).toISOString().slice(0, 16) === text,
    'tracking_outage', `Choose a valid start and end date and time in ${zone}.`)
  return zone === 'UTC' ? at : instant(text.slice(0, 10), Number(text.slice(11, 13)) + Number(text.slice(14)) / 60, zone)
}

/** An instant as the form's date and time field writes it, on the site's own clock. */
export const localMinute = (at: number, zone: string) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(at).map(x => [x.type, x.value]))
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`
}

export interface OutageInput { start?: unknown; end?: unknown; note?: unknown; clock?: unknown }

/** The form asks for the site's own clock. A caller that does not say so sends UTC. */
async function checkedOutage(env: Env, siteId: string, input: OutageInput, own = '', old?: TrackingOutage) {
  const value = await site(env, siteId), zone = input.clock === 'site' ? value.config.timeZone ?? 'UTC' : 'UTC'
  // When the clocks go back, an hour comes twice. A time left as it stood stays the instant it was.
  const kept = (text: unknown, at?: number) => at !== undefined && text === localMinute(at, zone) ? at : minuteIn(text, zone)
  const startAt = kept(input.start, old?.start_at), endAt = kept(input.end, old?.end_at), note = oneLine(String(input.note ?? '')).trim()
  insist(startAt < endAt, 'tracking_outage', 'The tracking outage must end after it starts.')
  insist(note.length <= NOTE_LENGTH, 'tracking_outage', `Write a note of at most ${NOTE_LENGTH} characters.`)
  insist(!(await rows(env, 'SELECT 1 FROM vane_tracking_outages WHERE site_id=? AND start_at=? AND end_at=? AND id<>?', siteId, startAt, endAt, own)).length,
    'tracking_outage', 'This tracking outage is already on record.', 409)
  return { startAt, endAt, note: note || null }
}

export async function recordTrackingOutage(env: Env, actor: Actor, siteId: string, input: OutageInput) {
  role(actor)
  inScope(actor, siteId)
  const { startAt, endAt, note } = await checkedOutage(env, siteId, input), id = uid()
  await atomic(env, actor, [
    statement(env, 'INSERT INTO vane_tracking_outages(id,site_id,start_at,end_at,note) VALUES(?,?,?,?,?)', id, siteId, startAt, endAt, note),
    auditStatement(env, actor.id, 'tracking-outage.record', siteId, id),
  ])
}

/** The audit history keeps the times it had before. It names no note: a note can hold anything the owner wrote. */
export async function correctTrackingOutage(env: Env, actor: Actor, siteId: string, id: string, input: OutageInput) {
  role(actor)
  inScope(actor, siteId)
  const [old] = await rows<TrackingOutage & { note: string | null }>(env, 'SELECT start_at,end_at,note FROM vane_tracking_outages WHERE id=? AND site_id=?', id, siteId)
  insist(old, 'tracking_outage', 'This tracking outage is no longer on record.', 404)
  const { startAt, endAt, note } = await checkedOutage(env, siteId, input, id, old), iso = (at: number) => new Date(at).toISOString().slice(0, 16) + 'Z'
  const moved = startAt !== old.start_at || endAt !== old.end_at
  await atomic(env, actor, [
    statement(env, 'INSERT INTO vane_guard(value) SELECT CASE WHEN EXISTS(SELECT 1 FROM vane_tracking_outages WHERE id=? AND site_id=? AND start_at=? AND end_at=?) THEN 1 ELSE 0 END', id, siteId, old.start_at, old.end_at),
    statement(env, 'UPDATE vane_tracking_outages SET start_at=?,end_at=?,note=? WHERE id=? AND site_id=?', startAt, endAt, note, id, siteId),
    auditStatement(env, actor.id, 'tracking-outage.correct', siteId, `${id}${moved ? `: ${iso(old.start_at)} to ${iso(old.end_at)} became ${iso(startAt)} to ${iso(endAt)}` : ''}${note === old.note ? '' : `${moved ? ',' : ':'} note changed`}`),
  ])
}

export async function removeTrackingOutage(env: Env, actor: Actor, siteId: string, id: string) {
  role(actor)
  inScope(actor, siteId)
  await atomic(env, actor, [
    statement(env, 'INSERT INTO vane_guard(value) SELECT CASE WHEN EXISTS(SELECT 1 FROM vane_tracking_outages WHERE id=? AND site_id=?) THEN 1 ELSE 0 END', id, siteId),
    statement(env, 'DELETE FROM vane_tracking_outages WHERE id=? AND site_id=?', id, siteId),
    auditStatement(env, actor.id, 'tracking-outage.remove', siteId, id),
  ])
}
