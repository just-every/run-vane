import { nextDue, reportPeriod, type Subscription } from './email-reports'
import { localDay } from './visitors'
import { rows, site, statement, uid, type Env } from './core'

// A restored backup is a picture of an earlier moment. The installation it came from went on after that moment: it sent
// the reports that were due, delivered its webhooks and wrote its daily export files. A restore leaves a row in
// vane_restore whose id starts with `unsettled:<when the backup was made>:`, and the first scheduled run settles it here,
// before any other job: whatever was waiting or came due in between is closed as not sent, never sent a second time, and
// the time nobody measured is recorded as a tracking outage, so that it does not read as days without a visitor.
export const UNSETTLED = 'unsettled:'
export const unsettledRestore = (exportedAt: number) => `${UNSETTLED}${exportedAt}:${uid()}`

const NOT_SENT = 'not sent: it was waiting when this backup was made or came due before the restore, so it may already have been sent'
const MINUTE = 60000, DAY = 86400000

export async function settleRestored(env: Env, now: number) {
  const restores = await rows<{ id: string }>(env, "SELECT id FROM vane_restore WHERE id>=? AND id<'unsettled;'", UNSETTLED)
  if (!restores.length) return
  const madeAt = Math.min(now, ...restores.map(restore => Number(restore.id.split(':')[1])).filter(Number.isFinite))
  const zones = new Map<string, string>()
  const zoneOf = async (siteId: string) => {
    if (!zones.has(siteId)) zones.set(siteId, (await site(env, siteId)).config.timeZone ?? 'UTC')
    return zones.get(siteId)!
  }
  const writes: D1PreparedStatement[] = [
    statement(env, "UPDATE vane_report_sends SET state='failed',next_at=?,reason=? WHERE state='pending'", now, NOT_SENT),
    statement(env, `INSERT OR IGNORE INTO vane_webhook_attempts(delivery_id,attempt,site_id,at,status,outcome)
      SELECT id,attempts+1,site_id,?,NULL,? FROM vane_webhook_deliveries WHERE state='pending'`, now, NOT_SENT),
    statement(env, "UPDATE vane_webhook_deliveries SET state='failed',next_at=? WHERE state='pending'", now),
    statement(env, 'UPDATE vane_webhooks SET last_minute=MAX(last_minute,?)', Math.floor(now / MINUTE) - 1),
    // An open follow-up item stays open; its overdue reminder went out before.
    statement(env, "UPDATE vane_follow_items SET reminded_at=? WHERE state='open' AND reminded_at IS NULL AND due_at<=?", now, now),
    statement(env, "UPDATE vane_follow_items SET escalated_at=? WHERE state='open' AND escalated_at IS NULL AND escalate_at<=?", now, now),
  ]
  for (const due of await rows<Subscription>(env, 'SELECT * FROM vane_report_subscriptions WHERE next_at<=? AND site_id IN (SELECT id FROM vane_sites)', now)) {
    const zone = await zoneOf(due.site_id), [from, to] = reportPeriod(due.frequency, localDay(due.next_at, zone))
    writes.push(
      statement(env, "INSERT INTO vane_report_sends(id,subscription_id,site_id,email,period_from,period_to,state,attempts,next_at,reason,created_at) VALUES(?,?,?,?,?,?,'failed',0,?,?,?)",
        uid(), due.id, due.site_id, due.email, from, to, now, NOT_SENT, now),
      statement(env, 'UPDATE vane_report_subscriptions SET next_at=? WHERE id=?', nextDue(due, zone, now), due.id),
    )
  }
  for (const due of await rows<Pick<Subscription, 'id' | 'site_id' | 'frequency' | 'weekday' | 'hour' | 'next_at'>>(env, 'SELECT id,site_id,frequency,weekday,hour,next_at FROM vane_chat_schedules WHERE next_at<=? AND site_id IN (SELECT id FROM vane_sites)', now)) {
    const zone = await zoneOf(due.site_id)
    writes.push(
      statement(env, `INSERT OR IGNORE INTO vane_chat_log(id,site_id,connection_id,provider,label,kind,period,at,state,reason)
        SELECT ?,s.site_id,c.id,c.provider,c.label,'report',?,?,'failed',? FROM vane_chat_schedules s JOIN vane_chat_connections c ON c.id=s.connection_id WHERE s.id=?`,
        uid(), `${due.id}:${localDay(due.next_at, zone)}`, now, NOT_SENT, due.id),
      statement(env, 'UPDATE vane_chat_schedules SET next_at=? WHERE id=?', nextDue(due, zone, now), due.id),
    )
  }
  // The daily files of the days in between exist already, with the visits this installation never saw.
  for (const { site_id: siteId } of await rows<{ site_id: string }>(env, 'SELECT site_id FROM vane_exports WHERE site_id IN (SELECT id FROM vane_sites)')) {
    const yesterday = localDay(now - DAY, await zoneOf(siteId))
    writes.push(statement(env, 'UPDATE vane_exports SET last_day=?,last_result=? WHERE site_id=? AND last_day<?', yesterday,
      `restored from a backup: files up to ${yesterday} are left as they are`, siteId, yesterday))
  }
  const from = Math.floor(madeAt / MINUTE) * MINUTE, to = Math.floor(now / MINUTE) * MINUTE
  if (to > from) for (const { id } of await rows<{ id: string }>(env, 'SELECT id FROM vane_sites')) {
    writes.push(statement(env, 'INSERT OR IGNORE INTO vane_tracking_outages(id,site_id,start_at,end_at) VALUES(?,?,?,?)', uid(), id, from, to))
  }
  for (const { id } of restores) writes.push(statement(env, 'UPDATE vane_restore SET id=? WHERE id=?', id.split(':').slice(2).join(':'), id))
  await env.DB.batch(writes)
}
