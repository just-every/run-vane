import { prepareBearerWrite, type ToolContext } from '../../modules/agent-door/index.ts'
import type { NativeBatch } from '../core'

// Use the original Business binding on a held change, even when the request
// carrying the approval belongs to the owner. Never retry a failed batch.
export function agentWrite(ctx: ToolContext): NativeBatch {
  if (ctx.approvalBatch) return ctx.approvalBatch
  return (effect, dependents) => {
    // Immediate calls can lose the bearer during a crawl. The CHECK on
    // vane_guard aborts the transaction on a zero-row admission or effect.
    const bearer = prepareBearerWrite(ctx, 'INSERT INTO vane_guard(value) SELECT 1 WHERE')
    const exactlyOne = ctx.db.prepare('INSERT INTO vane_guard(value) VALUES(changes())')
    return ctx.db.batch([bearer, exactlyOne, effect, exactlyOne, ...dependents])
  }
}
