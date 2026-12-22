import { expireReplayCalls } from '../../modules/agent-door/index.ts'

// The authority deadline uses the door's clock, independent of report time.
// Leave executions for reconciliation and keep closed claims and results.
export async function expireAgentAuthority(db: D1Database) {
  const now = new Date().toISOString()
  await db.batch([
    db.prepare(`UPDATE agent_door_approvals SET state='expired', version=version+1
      WHERE state='pending' AND json_extract(saved,'$.businessAuthority') IS NOT NULL
        AND json_extract(saved,'$.expires_at')<=?`).bind(now),
    db.prepare(`UPDATE agent_door_approvals SET saved=json_remove(saved,'$.businessAuthority')
      WHERE state='executed' AND json_extract(saved,'$.key') IS NULL
        AND json_extract(saved,'$.businessAuthority') IS NOT NULL
        AND json_extract(saved,'$.expires_at')<=?`).bind(now),
  ])
  // Also drops what an expired call was asked to do, such as a whole imported file.
  await expireReplayCalls({ options: { db }, now: Date.now })
}
