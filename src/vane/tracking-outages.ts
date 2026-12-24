import { auditStatement } from './audit'
import { instant } from './email-reports'
import { atomic, inScope, insist, role, rows, site, statement, uid, type Actor, type Env } from './core'

export interface TrackingOutage { start_at: number; end_at: number }

export const siteTrackingOutages = (env: Env, siteId: string) =>
  rows<TrackingOutage & { id: string }>(env, 'SELECT id,start_at,end_at FROM vane_tracking_outages WHERE site_id=? ORDER BY start_at DESC,end_at DESC', siteId)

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

/** The form asks for the site's own clock. A caller that does not say so sends UTC. */
export async function recordTrackingOutage(env: Env, actor: Actor, siteId: string, start: unknown, end: unknown, siteClock = false) {
  role(actor)
  inScope(actor, siteId)
  const zone = siteClock ? (await site(env, siteId)).config.timeZone ?? 'UTC' : (await site(env, siteId), 'UTC')
  const startAt = minuteIn(start, zone), endAt = minuteIn(end, zone)
  insist(startAt < endAt, 'tracking_outage', 'The tracking outage must end after it starts.')
  const id = uid()
  await atomic(env, actor, [
    statement(env, 'INSERT INTO vane_tracking_outages(id,site_id,start_at,end_at) VALUES(?,?,?,?)', id, siteId, startAt, endAt),
    auditStatement(env, actor.id, 'tracking-outage.record', siteId, id),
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
