import type { ToolDefinition } from '../../modules/agent-door/index.ts'
import { digest, insist, type Env } from '../core'
import { applyNote, listNotes, planNote } from '../manual-notes'
import { businessFence, type Recheck } from './business-fence'
import { changeWords, ownSelection, privateSelection } from './selection'
import { access, object, policyGuard, requireCurrent } from './settings'
import { agentWrite } from './write'

const scope = 'vane:annotations', list = 'vane.annotations.list', save = 'vane.annotations.save'
const date = { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' }
const site_id = { type: 'string', minLength: 1, maxLength: 100 }

export function annotationTools(env: Env, recheck: Recheck, native: <T>(fn: () => Promise<T>) => Promise<T>): ToolDefinition[] {
  const base = { scope, clauses: ['DASH-009', 'TEAM-001', 'API-004'], untrusted: true, presentAnswer: true, outputSchema: { type: 'object' } }
  return [{
    ...base, name: list, title: 'Inspect your manual chart notes', readOnly: true, classes: ['standard'],
    description: 'With vane:read and vane:annotations and site analyst access, inspect your own current chart notes over site-local dates from inclusive to exclusive (up to 366 days). In day then ID order, limit 1–100 (default 100). Repeat the same query with cursor set to next_cursor until null. Restart after changes or conflict. Check time_zone, origin, site_version, history_version and revision. Saved investigations are historical snapshots. Ask a current owner to rerun. Timing alone cannot establish attribution.',
    inputSchema: object({ site_id, from: date, to: date,
      limit: { type: 'integer', minimum: 1, maximum: 100 },
      cursor: { type: 'string', minLength: 1, maxLength: 512 },
    }, ['site_id', 'from', 'to']),
    summary: args => privateSelection(list, args),
    classify: (args, ctx) => native(async () => {
      await access(env, args, ctx, scope)
      return [{ class: 'standard', facts: { measure: 1 } }]
    }),
    run: (args, ctx) => native(async () => {
      const fence = await businessFence(env, ctx)
      const { actor, value } = await access(env, args, ctx, scope)
      const result = await listNotes(env, actor, value, ctx.agent.id, args,
        { sponsor: ctx.person.id, client: ctx.clientId, consent: ctx.consent })
      const fresh = await access(env, args, ctx, scope)
      insist(fresh.value.version === value.version, 'annotation_conflict', 'Site changed.', 409)
      await requireCurrent(env, recheck, ctx, fence)
      return { result }
    }),
  }, {
    ...base, name: save, title: 'Create, replace or retire one manual chart note', readOnly: false, classes: ['live', 'destructive'],
    description: 'With vane:read and vane:annotations and site analyst access, send origin, site_version and history_version from vane.annotations.list. Create with site-local day and plain text visible in native reports. Replace your note with annotation_id, revision, day and text. Retire with annotation_id and revision only under live and destructive policy. Retry identical arguments and idempotency_key. Changes leave saved investigations unchanged. Recheck the current chart. No links, traffic matching or automatic evidence.',
    inputSchema: object({ site_id, origin: { type: 'string', minLength: 1, maxLength: 1024 },
      site_version: { type: 'integer', minimum: 1 }, history_version: { type: 'integer', minimum: 0 },
      mode: { type: 'string', enum: ['create', 'replace', 'retire'] },
      annotation_id: { type: 'string', minLength: 1, maxLength: 128 }, revision: { type: 'string', pattern: '^[a-f0-9]{64}$' },
      day: date, text: { type: 'string', minLength: 1, maxLength: 280 },
      // Base projects declared fields. Explicitly reject provenance overrides.
      kind: false, author: false, at: false, url: false, dimension: false, match: false, id: false,
      launch_dimension: false, launch_value: false, fix_id: false, run_id: false, verified_at: false,
    }, ['site_id', 'origin', 'site_version', 'history_version', 'mode']),
    target: (args, ctx) => native(async () => {
      const { value } = await access(env, args, ctx, scope)
      return { kind: 'site', id: 'sha256:' + await digest(value.id) }
    }),
    classify: (args, ctx) => native(async () => {
      await access(env, args, ctx, scope)
      return [{ class: 'live', facts: { measure: 1, service: 'Vane chart notes' } },
        ...(args.mode === 'retire' ? [{ class: 'destructive' as const, facts: { measure: 1 } }] : [])]
    }),
    summary: (args, ctx) => native(async () => {
      const { actor, value } = await access(env, args, ctx, scope)
      const { before, after } = await planNote(env, actor, value, ctx.agent.id, args)
      const words = (note: { day: string, text: string } | null) => note && `${note.day}, ${note.text}`
      return ownSelection(ctx, value, changeWords(args.mode, 'a chart note', words(before), words(after)), privateSelection(save, args))
    }),
    run: (args, ctx) => native(async () => {
      const fence = await businessFence(env, ctx)
      const { actor, value } = await access(env, args, ctx, scope)
      const plan = await planNote(env, actor, value, ctx.agent.id, args)
      await requireCurrent(env, recheck, ctx, fence)
      const authority = { agent: ctx.agent.id, operation: ctx.operationId, approvers: ctx.approvers.map(a => a.id) }
      return { result: await applyNote(env, actor, value, plan, authority, policyGuard(env, ctx, fence), agentWrite(ctx)) }
    }),
  }]
}
