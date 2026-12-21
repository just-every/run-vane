import { agentWrite } from './write'
import { privateSelection } from './selection'
import type { JsonSchemaObject, ToolContext, ToolDefinition } from '../../modules/agent-door/index.ts'
import { allow, digest, inScope, insist, site, statement, type Env, type Site } from '../core'
import { applySetting, type SettingChange } from '../delegated-settings'
import { businessFence, type Recheck } from './business-fence'
import { doorActor } from './people'

type Args = Record<string, unknown>
export const object = (properties: Args, required = Object.keys(properties)): JsonSchemaObject =>
  ({ type: 'object', properties, required, additionalProperties: false } as JsonSchemaObject)
export interface SettingTools {
  scope: 'vane:goals' | 'vane:funnels'
  clauses: string[]
  list: string
  save: string
  service: string
  listTitle: string
  saveTitle: string
  listDescription: string
  saveDescription: string
  inputSchema: JsonSchemaObject
  inspect: (env: Env, value: Site) => Promise<Args> | Args
  change: (value: Site, args: Args) => SettingChange
  conflict: string
}

export async function access(env: Env, args: Args, ctx: ToolContext, scope: string) {
  insist(ctx.consent && ctx.scopes.includes('vane:read') && ctx.scopes.includes(scope),
    'insufficient_scope', 'Request read and the tool scope together through Business.', 403)
  const actor = await doorActor(env, ctx.person)
  allow(actor, 'analyst')
  inScope(actor, String(args.site_id))
  return { actor, value: await site(env, String(args.site_id)) }
}

export function settingTools(spec: SettingTools, env: Env, recheck: Recheck, native: <T>(call: () => Promise<T>) => Promise<T>): ToolDefinition[] {
  const base = { scope: spec.scope, clauses: spec.clauses,
    untrusted: true, outputSchema: { type: 'object' } }
  return [{
    ...base, name: spec.list, title: spec.listTitle, readOnly: true, classes: ['standard'],
    description: spec.listDescription,
    inputSchema: object({ site_id: { type: 'string', minLength: 1, maxLength: 100 } }),
    summary: args => privateSelection(spec.list, args),
    classify: (args, ctx) => native(async () => {
      await access(env, args, ctx, spec.scope)
      return [{ class: 'standard', facts: { measure: 1 } }]
    }),
    run: (args, ctx) => native(async () => {
      const fence = await businessFence(env, ctx)
      const { value } = await access(env, args, ctx, spec.scope)
      const result = await spec.inspect(env, value)
      const fresh = await access(env, args, ctx, spec.scope)
      insist(fresh.value.version === value.version, spec.conflict, 'Settings changed during the read.', 409)
      await requireCurrent(env, recheck, ctx, fence)
      return { result }
    }),
  }, {
    ...base, name: spec.save, title: spec.saveTitle, readOnly: false, classes: ['live'],
    description: spec.saveDescription,
    inputSchema: spec.inputSchema,
    target: (args, ctx) => native(async () => {
      const { value } = await access(env, args, ctx, spec.scope)
      return { kind: 'site', id: 'sha256:' + await digest(value.id) }
    }),
    // Reauthorize receipt replay without requiring the already consumed version.
    classify: (args, ctx) => native(async () => {
      await access(env, args, ctx, spec.scope)
      return [{ class: 'live', facts: { measure: 1, service: spec.service } }]
    }),
    summary: (args, ctx) => native(async () => {
      const { value } = await access(env, args, ctx, spec.scope)
      const { before } = spec.change(value, args)
      return privateSelection(spec.save, args, before)
    }),
    run: (args, ctx) => native(async () => {
      const fence = await businessFence(env, ctx)
      const { actor, value } = await access(env, args, ctx, spec.scope)
      const change = spec.change(value, args)
      const approvers = ctx.approvers.map(a => a.id)
      const owner = actor.access === 'owner' ? actor.id : await statement(env,
        "SELECT id FROM oa_operators WHERE role='owner' AND status='active' AND id IN (SELECT value FROM json_each(?))",
        JSON.stringify(approvers)).first<string>('id')
      insist(owner, 'forbidden', 'Site analysts and administrators need approval by the current owner.', 403)
      await requireCurrent(env, recheck, ctx, fence)
      const guard = policyGuard(env, ctx, fence)
      return { result: await applySetting(env, actor, value, change, { owner, agent: ctx.agent.id, operation: ctx.operationId, approvers }, guard, agentWrite(ctx)) }
    }),
  }]
}

export async function requireCurrent(env: Env, recheck: Recheck, ctx: ToolContext, fence: Awaited<ReturnType<typeof businessFence>>) {
  insist(await recheck(ctx) && await statement(env, 'SELECT 1 WHERE ' + fence.active, ...fence.params).first(),
    'sponsor_unavailable', 'Authority changed. Request fresh access.', 403)
}

export function policyGuard(env: Env, ctx: ToolContext, fence: Awaited<ReturnType<typeof businessFence>>) {
  // The policy can change between admission and the first await in run.
  // Bind the transaction to the revision from the original decision too.
  return statement(env, `INSERT INTO vane_guard(value) SELECT CASE WHEN ${fence.active}
    AND EXISTS(SELECT 1 FROM agent_door_audit a JOIN agent_door_state s ON s.id=1
      WHERE a.id=? AND json_extract(a.row,'$.revision')=json_extract(s.envelope,'$.revision'))
    AND NOT EXISTS(SELECT 1 FROM vane_security_policy WHERE singleton=1 AND (require_sso=1 OR
      (require_second=1 AND NOT EXISTS(SELECT 1 FROM vane_totp_credentials WHERE operator_id=?))))
    THEN 1 ELSE 0 END`, ...fence.params, ctx.operationId, ctx.person.id)
}
