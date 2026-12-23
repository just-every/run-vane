import { canRetire, management } from '../management'
import { agentWrite } from './write'
import { ownSelection, privateSelection, settingWords } from './selection'
import type { JsonSchemaObject, ToolContext, ToolDefinition } from '../../modules/agent-door/index.ts'
import { allow, digest, inScope, insist, site, statement, type Env, type Site } from '../core'
import { applySetting, type SettingChange } from '../delegated-settings'
import { businessFence, type Recheck } from './business-fence'
import { ownKeyCall } from './own-key'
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
  /** What the agent should still check about a saved change. */
  note?: (change: SettingChange) => Args
  conflict: string
}

export async function access(env: Env, args: Args, ctx: ToolContext, scope: string) {
  insist((ctx.consent || ownKeyCall(ctx)) && ctx.scopes.includes('vane:read') && ctx.scopes.includes(scope),
    'insufficient_scope', 'Request read and the tool scope together through Business, or use a key for looking and working.', 403)
  const actor = await doorActor(env, ctx.person)
  allow(actor, 'analyst')
  inScope(actor, String(args.site_id))
  return { actor, value: await site(env, String(args.site_id)) }
}

// Bind the selection to the original opt-in and Business consent, including
// on held execution and receipt replay. A newer grant cannot authorize it.
async function delegation(env: Env, ctx: ToolContext, siteId: string) {
  insist(ctx.scopes.includes('vane:manage'), 'insufficient_scope', 'Request separate management access.', 403)
  const grant = await management(env, ctx.agent.id, ctx.person.id, siteId)
  if (!grant) return null
  const revision = await digest(JSON.stringify([grant.revision, await askedConsent(env, ctx) ?? ctx.consent, ctx.clientId]))
  return { grant, revision }
}

// A held save is asked about again by a later bearer with a consent of its own.
// That one request, and only that one, stays bound to the consent that asked.
async function askedConsent(env: Env, ctx: ToolContext) {
  if (!ctx.idempotencyKey) return null
  return statement(env, `SELECT json_extract(a.saved,'$.principal.consent') AS consent FROM agent_door_calls c
    JOIN agent_door_approvals a ON json_extract(a.saved,'$.decision_id')=c.decision_id
    WHERE c.agent=? AND c.key=? AND json_extract(a.saved,'$.principal.person.id')=?`,
    ctx.agent.id, ctx.idempotencyKey, ctx.person.id).first<string>('consent')
}

export function inspectManagement(env: Env, recheck: Recheck, native: <T>(call: () => Promise<T>) => Promise<T>): ToolDefinition {
  const scope = 'vane:manage', name = 'vane.management.inspect'
  return {
    name, scope, title: 'Check delegated measurement rights', readOnly: true, classes: ['standard'],
    clauses: ['TEAM-001', 'API-004'], untrusted: true, presentAnswer: true, outputSchema: { type: 'object' },
    description: 'With vane:read and vane:manage, check your own standing rights for one site. Also request vane:goals or vane:funnels. Check retire_goals separately from goals. Only use delegation_revision for the indicated saves. The owner grants and ends delegation in Team. Company live policy still applies.',
    inputSchema: object({ site_id: { type: 'string', minLength: 1, maxLength: 100 } }),
    summary: args => privateSelection(name, args),
    classify: (args, ctx) => native(async () => {
      await access(env, args, ctx, scope)
      return [{ class: 'standard', facts: { measure: 1 } }]
    }),
    run: (args, ctx) => native(async () => {
      const fence = await businessFence(env, ctx)
      const { value } = await access(env, args, ctx, scope)
      const current = await delegation(env, ctx, value.id)
      const goals = !!current?.grant.goals && ctx.scopes.includes('vane:goals')
      const funnels = !!current?.grant.funnels && ctx.scopes.includes('vane:funnels')
      const fresh = await access(env, args, ctx, scope)
      insist(fresh.value.origin === value.origin, 'stale', 'Check the current site.', 409)
      await requireCurrent(env, recheck, ctx, fence)
      return { result: { site_id: value.id, origin: value.origin, goals, funnels, retire_goals: goals && !!current && canRetire(current.grant),
        delegation_revision: current && (goals || funnels) ? current.revision : null } }
    }),
  }
}

export function settingTools(spec: SettingTools, env: Env, recheck: Recheck, native: <T>(call: () => Promise<T>) => Promise<T>): ToolDefinition[] {
  async function saveAccess(args: Args, ctx: ToolContext) {
    const { actor, value } = await access(env, args, ctx, spec.scope)
    const retire = spec.scope === 'vane:goals' && args.mode === 'retire'
    insist(!retire || args.delegation_revision !== undefined, 'forbidden', 'Goal retirement requires explicit delegation.', 403)
    if (args.delegation_revision === undefined) return { actor, value }
    const current = await delegation(env, ctx, value.id)
    insist(current && current.revision === args.delegation_revision &&
      (retire ? canRetire(current.grant) : spec.scope === 'vane:goals' ? current.grant.goals : current.grant.funnels),
      'forbidden', 'Check current delegation for this site.', 403)
    return { actor, value, grant: current.grant }
  }
  const base = { scope: spec.scope, clauses: spec.clauses,
    untrusted: true, presentAnswer: true, outputSchema: { type: 'object' } }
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
    description: spec.saveDescription + ' For standing delegation also request vane:manage and pass the current delegation_revision from vane.management.inspect. Required reviews still apply.',
    inputSchema: { ...spec.inputSchema, properties: { ...spec.inputSchema.properties,
      delegation_revision: { type: 'string', pattern: '^[a-f0-9]{64}$' }, policy: false, authority: false, config: false } },
    target: (args, ctx) => native(async () => {
      const { value } = await access(env, args, ctx, spec.scope)
      return { kind: 'site', id: 'sha256:' + await digest(value.id) }
    }),
    // Reauthorize receipt replay without requiring the already consumed version.
    classify: (args, ctx) => native(async () => {
      await saveAccess(args, ctx)
      return [{ class: 'live', facts: { measure: 1, service: spec.service } }]
    }),
    summary: (args, ctx) => native(async () => {
      const { value } = await saveAccess(args, ctx)
      const change = spec.change(value, args)
      return ownSelection(ctx, value, settingWords(change, args.mode), privateSelection(spec.save, args, change.before))
    }),
    run: (args, ctx) => native(async () => {
      const fence = await businessFence(env, ctx)
      const { actor, value, grant } = await saveAccess(args, ctx)
      const change = spec.change(value, args)
      const approvers = ctx.approvers.map(a => a.id)
      // A held save still needs the current owner's actual approval.
      let owner = actor.access === 'owner' ? actor.id : grant?.owner
      if (actor.access !== 'owner' && approvers.length) {
        owner = await statement(env,
          "SELECT id FROM oa_operators WHERE role='owner' AND status='active' AND id IN (SELECT value FROM json_each(?))",
          JSON.stringify(approvers)).first<string>('id') ?? undefined
      }
      insist(owner, 'forbidden', 'Site analysts and administrators need approval by the current owner.', 403)
      await requireCurrent(env, recheck, ctx, fence)
      const guard = policyGuard(env, ctx, fence)
      return { result: { ...await applySetting(env, actor, value, change, { owner, delegation: grant?.revision, agent: ctx.agent.id, operation: ctx.operationId, approvers }, guard, agentWrite(ctx)), ...spec.note?.(change) } }
    }),
  }]
}

export async function requireCurrent(env: Env, recheck: Recheck, ctx: ToolContext, fence: Awaited<ReturnType<typeof businessFence>>) {
  insist(await recheck(ctx) && await statement(env, 'SELECT 1 WHERE ' + fence.active, ...fence.params).first(),
    'sponsor_unavailable', 'Authority changed. Request fresh access.', 403)
}

export function policyGuard(env: Env, ctx: ToolContext, fence: Awaited<ReturnType<typeof businessFence>>) {
  // The policy can change between admission and the first await in run.
  // Bind the transaction to the revision from the original decision too. A held
  // save is decided again at the yes, and the door's own batch binds that one.
  return statement(env, `INSERT INTO vane_guard(value) SELECT CASE WHEN ${fence.active}
    AND (? OR EXISTS(SELECT 1 FROM agent_door_audit a LEFT JOIN agent_door_state s ON s.id=1
      WHERE a.id=? AND json_extract(a.row,'$.revision')=${fence.revision}))
    AND NOT EXISTS(SELECT 1 FROM vane_security_policy WHERE singleton=1 AND (require_sso=1 OR
      (require_second=1 AND NOT EXISTS(SELECT 1 FROM vane_totp_credentials WHERE operator_id=?))))
    THEN 1 ELSE 0 END`, ...fence.params, ctx.approvalBatch ? 1 : 0, ctx.operationId, ctx.person.id)
}
