import type { JsonSchemaObject, ToolContext, ToolDefinition } from '../../modules/agent-door/index.ts'
import { allow, inScope, insist, site, statement, type Env } from '../core'
import { applyGoal, goalChange, goalSettings } from '../goal-settings'
import { businessFence, type Recheck } from './business-fence'
import { doorActor } from './people'

type Args = Record<string, unknown>
const object = (properties: Args, required = Object.keys(properties)): JsonSchemaObject =>
  ({ type: 'object', properties, required, additionalProperties: false } as JsonSchemaObject)
const site_id = { type: 'string', minLength: 1, maxLength: 100 }
const path = { type: 'string', minLength: 1, maxLength: 1024 }
const label = { type: 'string', minLength: 1, maxLength: 60 }
const inputSchema = object({
  site_id, origin: { type: 'string', minLength: 1, maxLength: 1024 }, site_version: { type: 'integer', minimum: 1 },
  mode: { type: 'string', enum: ['create', 'replace'] }, goal: label,
  rule: { oneOf: [
    object({ kind: { const: 'page' }, path }),
    object({ kind: { const: 'scroll' }, path, depth: { type: 'integer', minimum: 1, maximum: 100 } }),
    object({ kind: { const: 'event' }, event: label, revenue: { type: 'boolean' },
      currency: { type: 'string', pattern: '^[A-Z]{3}$' },
      props: { type: 'object', maxProperties: 30, additionalProperties: { type: 'string', minLength: 1, maxLength: 100 } },
    }, ['kind', 'event', 'revenue']),
  ] },
})

async function access(env: Env, args: Args, ctx: ToolContext) {
  insist(ctx.consent && ctx.scopes.includes('vane:read') && ctx.scopes.includes('vane:goals'),
    'insufficient_scope', 'Request vane:read and vane:goals together through Business.', 403)
  const actor = await doorActor(env, ctx.person)
  allow(actor, 'analyst')
  inScope(actor, String(args.site_id))
  return { actor, value: await site(env, String(args.site_id)) }
}

export function goalTools(env: Env, recheck: Recheck, native: <T>(call: () => Promise<T>) => Promise<T>): ToolDefinition[] {
  const base = { scope: 'vane:goals', clauses: ['CONV-001', 'CONV-002', 'TEAM-001', 'API-004'],
    untrusted: true, outputSchema: { type: 'object' } }
  const current = async (ctx: ToolContext, fence: Awaited<ReturnType<typeof businessFence>>) => {
    insist(await recheck(ctx) && await statement(env, 'SELECT 1 WHERE ' + fence.active, ...fence.params).first(),
      'sponsor_unavailable', 'Authority changed. Request fresh access.', 403)
  }
  return [{
    ...base, name: 'vane.goals.list', title: 'Inspect site goals', readOnly: true, classes: ['standard'],
    description: 'With vane:read and vane:goals and site analyst access or higher, inspect current rules with revisions and UTC start times (null if unknown). Check origin, site_id and site_version before saving. Use the exact goal with vane.stats.query and UTC dates.',
    inputSchema: object({ site_id }),
    classify: (args, ctx) => native(async () => {
      await access(env, args, ctx)
      return [{ class: 'standard', facts: { measure: 1 } }]
    }),
    run: (args, ctx) => native(async () => {
      const fence = await businessFence(env, ctx)
      const { value } = await access(env, args, ctx)
      const result = await goalSettings(env, value)
      const fresh = await access(env, args, ctx)
      insist(fresh.value.version === value.version, 'goal_conflict', 'Settings changed during the read.', 409)
      await current(ctx, fence)
      return { result }
    }),
  }, {
    ...base, name: 'vane.goals.save', title: 'Create or correct one site goal', readOnly: false, classes: ['live'],
    description: 'With vane:read and vane:goals, an owner sponsor or owner-approved site analyst or admin can create or replace one exact goal from vane.goals.list. Send the current origin and site_version. Use a path or wildcard, scroll depth 1–100, or an existing event with optional property matches and currency only for revenue. Future collection only. Browser amounts are unconfirmed. Retry identical arguments and idempotency_key.',
    inputSchema,
    target: (args, ctx) => native(async () => {
      const { value } = await access(env, args, ctx)
      return { kind: 'site', id: value.id }
    }),
    // Reauthorize receipt replay without requiring the already consumed version.
    classify: (args, ctx) => native(async () => {
      await access(env, args, ctx)
      return [{ class: 'live', facts: { measure: 1, service: 'Vane conversion goals' } }]
    }),
    summary: (args, ctx) => native(async () => {
      const { value } = await access(env, args, ctx)
      const { goal, before, after } = goalChange(value, args)
      return { target: { id: value.id, name: value.name }, items: [
        value.origin + ' version ' + value.version + ' in ' + value.config.timeZone,
        args.mode + ' ' + JSON.stringify(goal) + ' for future collection',
        JSON.stringify(before) + ' → ' + JSON.stringify(after),
      ] }
    }),
    run: (args, ctx) => native(async () => {
      const fence = await businessFence(env, ctx)
      const { actor, value } = await access(env, args, ctx)
      const change = goalChange(value, args)
      const approvers = ctx.approvers.map(a => a.id)
      const owner = actor.access === 'owner' ? actor.id : await statement(env,
        "SELECT id FROM oa_operators WHERE role='owner' AND status='active' AND id IN (SELECT value FROM json_each(?))",
        JSON.stringify(approvers)).first<string>('id')
      insist(owner, 'forbidden', 'Site analysts and administrators need approval by the current owner.', 403)
      await current(ctx, fence)
      // The policy can change between admission and the first await in run.
      // Bind the transaction to the revision from the original decision too.
      const guard = statement(env, `INSERT INTO vane_guard(value) SELECT CASE WHEN ${fence.active}
        AND EXISTS(SELECT 1 FROM agent_door_audit a JOIN agent_door_state s ON s.id=1
          WHERE a.id=? AND json_extract(a.row,'$.revision')=json_extract(s.envelope,'$.revision'))
        AND NOT EXISTS(SELECT 1 FROM vane_security_policy WHERE singleton=1 AND (require_sso=1 OR
          (require_second=1 AND NOT EXISTS(SELECT 1 FROM vane_totp_credentials WHERE operator_id=?))))
        THEN 1 ELSE 0 END`, ...fence.params, ctx.operationId, actor.id)
      return { result: await applyGoal(env, actor, value, change, { owner, agent: ctx.agent.id, operation: ctx.operationId, approvers }, guard) }
    }),
  }]
}
