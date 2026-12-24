import { settleRestored } from './after-restore'
import { atomic, role, rows, statement, uid, type Actor, type Env } from './core'
import { escape, operation } from './views/html'

// A restored backup knows everybody the original wrote to, and the original may still be running: a rehearsal, or a new
// home before the move. So until an owner says that this copy is the live one, nothing goes to anybody outside the team:
// no report or alert mail to an address that is not an active team member's or that is a client's, no chat message, no
// webhook, no daily file to a bucket and no hourly figure to the company's Business. The first four can be read by
// others; the last two would write over what the original wrote. What comes due is recorded as not sent and never made
// up for. The team's own reports and alerts, and everything on the screens, go on.
// The restore's row in vane_restore says so: its id starts with `unsettled:` until the first scheduled run
// (after-restore.ts), then with `waiting:`, and is a bare id once an owner has answered. A row of an earlier release has
// a bare id, so an installation that already runs keeps sending. A backup of a waiting copy carries its row along.
export const WAITING = 'waiting:'
export const NOT_LIVE = 'not sent: this Vane was restored from a backup, and the owner has not yet said that it is the live one'

export const awaitsOwner = async (env: Env) =>
  (await rows(env, "SELECT 1 FROM vane_restore WHERE id>='unsettled:' AND id<'unsettled;' OR id>='waiting:' AND id<'waiting;' LIMIT 1")).length > 0

/** The addresses that get nothing for now: everybody's but the team's, and a client's people are not the team. */
export async function heldAddresses(env: Env, addresses: string[]): Promise<Set<string>> {
  if (!addresses.length || !await awaitsOwner(env)) return new Set()
  const team = await rows<{ email: string }>(env, `SELECT lower(email) AS email FROM oa_operators
    WHERE status='active' AND id NOT IN (SELECT operator_id FROM vane_agency_members) AND lower(email) IN (SELECT value FROM json_each(?))`, JSON.stringify(addresses.map(address => address.toLowerCase())))
  const known = new Set(team.map(row => row.email))
  return new Set(addresses.filter(address => !known.has(address.toLowerCase())))
}

/** The owner's one word, from their own signed-in page. A second click finds nothing waiting and writes nothing. */
export async function confirmLive(env: Env, actor: Actor, now: number) {
  role(actor)
  // A copy confirmed before its first scheduled run still closes what came due before the restore.
  await settleRestored(env, now)
  await atomic(env, actor, [
    statement(env, `INSERT INTO vane_audit(id,at,actor,action,subject,detail)
      SELECT ?,?,?,'restore.live','installation','' WHERE EXISTS(SELECT 1 FROM vane_restore WHERE id>='waiting:' AND id<'waiting;')`, uid(), Date.now(), actor.id),
    statement(env, "UPDATE vane_restore SET id=substr(id,?) WHERE id>='waiting:' AND id<'waiting;'", WAITING.length + 1),
  ])
}

export const liveCopyBanner = () => `<section class="vane-notice" data-live-copy><p><strong>Is this the live Vane?</strong> It was restored from a backup. Until you say so, nothing goes to anyone outside your team: no reports or alerts to clients and other outside addresses, no chat messages, webhooks or daily export files. What comes due is listed as not sent in each site’s settings and is not sent later. Everything else works.</p><p>If the old Vane still runs, stop it first.</p><form action="/app/action" method="post">${operation('restore.live')}<button>This copy is the live one</button></form></section>`
