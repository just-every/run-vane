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
    // A held import keeps its whole file for the decision, labels Vane would never store included. Nothing reads it afterwards.
    db.prepare(`UPDATE agent_door_approvals SET saved=json_remove(saved,'$.args.document')
      WHERE json_extract(saved,'$.tool') IN ('vane.history.apply','vane.history.preview') AND json_type(saved,'$.args.document') IS NOT NULL
        AND state!='executing' AND (state!='pending' OR json_extract(saved,'$.expires_at')<=?)`).bind(now),
  ])
  await expireReplayCalls({ options: { db }, now: Date.now })
}
