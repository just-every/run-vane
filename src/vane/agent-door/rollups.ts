import { agentWrite } from './write'
import type { JsonSchemaObject, ToolContext, ToolDefinition } from '../../modules/agent-door/index.ts'
import { allow, digest, insist, statement, type Env } from '../core'
import { rollup, rollupInput, rollupReport, saveRollup, visibleRollups } from '../rollups'
import { businessFence, type Recheck } from './business-fence'
import { ownKeyCall } from './own-key'
import { doorActor } from './people'

type Args = Record<string, unknown>
const id = { type: 'string', minLength: 1, maxLength: 100 }
const date = { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' }
const schema = (properties: Args): JsonSchemaObject => ({
  type: 'object', properties, required: Object.keys(properties), additionalProperties: false,
} as JsonSchemaObject)
// Count one operation. Audit and decision history can outlive any member grant.
// Bind the exact selection without putting private labels or IDs in those queues.
const standard = () => [{ class: 'standard' as const, facts: { measure: 1 } }]
const selection = async (values: unknown[]) => 'Selection SHA-256 ' + await digest(JSON.stringify(values))

async function manager(env: Env, ctx: ToolContext) {
  const actor = await doorActor(env, ctx.person)
  allow(actor, 'admin')
  insist((ctx.consent || ownKeyCall(ctx)) && ctx.scopes.includes('vane:read') && ctx.scopes.includes('vane:rollup'),
    'insufficient_scope', 'Request vane:read and vane:rollup together.', 403)
  return actor
}

export function rollupTools(env: Env, recheck: Recheck, native: <T>(fn: () => Promise<T>) => Promise<T>): ToolDefinition[] {
  const base = { scope: 'vane:rollup', classes: ['standard'] as ['standard'], clauses: ['DASH-010', 'TEAM-001', 'API-004'],
    untrusted: true, presentAnswer: true, outputSchema: { type: 'object' } }
  const plan = async (args: Args, ctx: ToolContext) => {
    const actor = await manager(env, ctx)
    return { actor, input: await rollupInput(env, actor, args.name, args.site_ids) }
  }
  const list = async (ctx: ToolContext) => visibleRollups(env, await manager(env, ctx))
  const open = async (args: Args, ctx: ToolContext) => rollup(env, await manager(env, ctx), String(args.rollup_id))
  const current = async (ctx: ToolContext, fence: Awaited<ReturnType<typeof businessFence>>) => {
    insist(await recheck(ctx) && await statement(env, 'SELECT 1 WHERE ' + fence.active, ...fence.params).first(),
      'sponsor_unavailable', 'Authority changed. Request fresh access.', 403)
  }
  return [{
    ...base, name: 'vane.rollups.create', title: 'Save a local roll-up', readOnly: false,
    description: 'With vane:read and vane:rollup, a site admin or owner can save a named view over two or more distinct accessible site_ids in order. First site sets time zone and currency. No sharing or delivery. Retry the same arguments and idempotency_key for the original rollup_id.',
    inputSchema: schema({ name: { type: 'string', minLength: 1, maxLength: 80 }, site_ids: { type: 'array', items: id, minItems: 2 } }),
    // Base reclassifies completed writes before disclosing their original receipt.
    classify: (args, ctx) => native(async () => { await plan(args, ctx); return standard() }),
    summary: (args, ctx) => native(async () => {
      const { input } = await plan(args, ctx)
      return { items: ['Save a named local roll-up without sharing or sending.', await selection([input.name, args.site_ids])] }
    }),
    run: (args, ctx) => native(async () => {
      const fence = await businessFence(env, ctx)
      const { actor, input } = await plan(args, ctx)
      await current(ctx, fence)
      const guard = statement(env, `INSERT INTO vane_guard(value) SELECT CASE WHEN ${fence.active}
        AND NOT EXISTS(SELECT 1 FROM vane_security_policy WHERE singleton=1 AND (require_sso=1 OR
          (require_second=1 AND NOT EXISTS(SELECT 1 FROM vane_totp_credentials WHERE operator_id=?))))
        THEN 1 ELSE 0 END`, ...fence.params, actor.id)
      const rollup_id = await saveRollup(env, actor, input, { guard, operationId: ctx.operationId, write: agentWrite(ctx) })
      return { result: { rollup_id } }
    }),
  }, {
    ...base, name: 'vane.rollups.list', title: 'Find saved roll-ups', readOnly: true,
    description: 'List local views whose entire ordered membership the admin or owner can open now. Use rollup_id with vane.rollups.read. Requires vane:read and vane:rollup.',
    inputSchema: schema({}),
    classify: (_, ctx) => native(async () => { await list(ctx); return standard() }),
    run: (_, ctx) => native(async () => {
      const fence = await businessFence(env, ctx)
      const rollups = (await list(ctx)).map(({ id, name, site_ids }) => ({ rollup_id: id, name, site_ids }))
      await current(ctx, fence)
      return { result: { rollups } }
    }),
  }, {
    ...base, name: 'vane.rollups.read', title: 'Read combined roll-up totals', readOnly: true,
    description: 'Read dashboard totals and the preceding period for [from,to) in first-site dates. Each event keeps its site-local date. Visitors and visits sum per site. Rates and durations use combined observations. A null goals or revenue figure is unknown, not zero: not_measured says why. Requires vane:read and vane:rollup and admin or owner access to every site.',
    inputSchema: schema({ rollup_id: id, from: date, to: date }),
    classify: (args, ctx) => native(async () => { await open(args, ctx); return standard() }),
    summary: async args => ({ items: [
      `Read combined totals from ${args.from} to ${args.to} exclusive.`,
      await selection([args.rollup_id, args.from, args.to]),
    ] }),
    run: (args, ctx) => native(async () => {
      const fence = await businessFence(env, ctx)
      const view = await open(args, ctx)
      const r = await rollupReport(env, view, { from: args.from, to: args.to }, false)
      const fresh = await open(args, ctx)
      insist(fresh.name === view.name && fresh.sites.length === view.sites.length &&
        fresh.sites.every((s, i) => s.id === view.sites[i]!.id && s.version === view.sites[i]!.version),
        'rollup_missing', 'Roll-up unavailable.', 403)
      await current(ctx, fence)
      // Only aggregate fields. Keep annotations, observed metro places, source
      // reports, stored configuration and visitor-level data off this door.
      const { currency, total, previous, unconverted } = r.revenue
      return { result: {
        rollup_id: view.id, name: view.name, site_ids: view.sites.map(s => s.id),
        from: r.from, to: r.to, timeZone: r.timeZone, previousFrom: r.previousFrom, previousTo: r.previousTo,
        running: r.running, visitors: r.visitors, previousVisitors: r.previousVisitors,
        visits: r.visits, previousVisits: r.previousVisits, pageviews: r.pageviews, previousPageviews: r.previousPageviews,
        goals: r.goals, previousGoals: r.previousGoals, conversionRate: r.conversionRate,
        bounceRate: r.bounceRate, averageDuration: r.averageDuration, medianDuration: r.medianDuration,
        revenue: { currency, total, previous, unconverted },
        ...(Object.keys(r.notMeasured).length ? { not_measured: r.notMeasured } : {}),
        ...(Object.keys(r.previousNotMeasured).length ? { previous_not_measured: r.previousNotMeasured } : {}), imported: r.imported, unknownCoverage: r.unknownCoverage,
        complete: r.complete, explanation: r.explanation,
        aggregation: 'Visitors and visits summed per site. One person on two sites counts once per site.',
      } }
    }),
  }]
}
