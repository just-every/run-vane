import { auditStatement } from './audit'
import { clock } from './clock'
import { configurationUpdate, proposedSite } from './commands'
import { allow, atomic, inScope, insist, statement, uid, type Actor, type Config, type Env, type Site, type NativeBatch } from './core'
import { goalHistory, goalRule, ruleRevisions, type Rule } from './goal-outcome'

export async function goalSettings(env: Env, value: Site) {
  const { config } = value, history = await goalHistory(env, value)
  const names = [config.goals, config.scrollGoals, config.customGoals].flatMap(map => Object.keys(map ?? {}))
  const goals = names.map(goal => {
    const rule = goalRule(config, goal)
    const current = ruleRevisions(history, goal, rule)?.at(-1)
    return { goal, rule, revision: current?.revision ?? null, since: current ? new Date(current.since).toISOString() : null }
  })
  return { site_id: value.id, origin: value.origin, site_version: value.version, time_zone: config.timeZone ?? 'UTC', goals }
}

// Replace one named rule, even across kinds. Never accept a settings document
// or replay an older proposal over more recent instrumentation.
export function goalChange(value: Site, input: Record<string, unknown>) {
  insist(value.version === input.site_version && value.origin === input.origin,
    'goal_conflict', 'Check the site origin and current version.', 409)
  const goal = String(input.goal), rule = input.rule as Rule
  insist(goal !== '__proto__' && goal.trim() === goal, 'goals', 'Use an exact native goal name.')
  const before = goalRule(value.config, goal)
  insist((input.mode === 'create') === !before, 'goal_conflict', 'Check the exact goal name and create or replace mode.', 409)
  const goals = { ...value.config.goals }, scrollGoals = { ...value.config.scrollGoals }, customGoals = { ...value.config.customGoals }
  delete goals[goal]
  delete scrollGoals[goal]
  delete customGoals[goal]
  if (rule.kind === 'page') goals[goal] = rule.path
  else if (rule.kind === 'scroll') scrollGoals[goal] = { path: rule.path, depth: rule.depth }
  else {
    insist(rule.revenue === (rule.currency !== undefined), 'custom_goals', 'Supply currency only for a revenue goal, where it is required.')
    customGoals[goal] = { event: rule.event, props: rule.props, revenue: rule.revenue, currency: rule.currency ?? value.config.currency ?? 'USD' }
  }
  const { config: checked } = proposedSite({ name: value.name, origin: value.origin,
    config: { ...value.config, goals, scrollGoals, customGoals } }, value)
  const after = goalRule(checked, goal)
  insist(after && after.kind === rule.kind, 'goals', 'Use the native rule kind for this goal.')
  insist(JSON.stringify(before) !== JSON.stringify(after), 'goal_conflict', 'This goal already has that rule.', 409)
  // Carry every other setting verbatim, including older optional fields.
  if (after.kind === 'event' && checked.customGoals && Object.hasOwn(checked.customGoals, goal))
    customGoals[goal] = checked.customGoals[goal]!
  const config: Config = { ...value.config, goals, scrollGoals, customGoals }
  if (!Object.keys(customGoals).length) delete config.customGoals
  return { goal, before, after, config }
}

type Authority = { agent: string, operation: string, owner: string, approvers: string[] }

export async function applyGoal(env: Env, actor: Actor, value: Site, change: ReturnType<typeof goalChange>,
  authority: Authority, guard: D1PreparedStatement, write: NativeBatch) {
  allow(actor, 'analyst')
  inScope(actor, value.id)
  const { goal, config, after } = change, at = clock(), id = uid()
  const preparer = 'agent:' + authority.agent
  const payload = { siteId: value.id, version: value.version, name: value.name, origin: value.origin,
    config, goal, authority: { ...authority, sponsor: actor.id } }
  // The company decision and native approvals are distinct. Autonomous work
  // has no human approver. The settings timeline and audits commit together.
  await atomic(env, actor, [
    statement(env, `INSERT INTO vane_proposals(id,command,payload_json,state,prepared_by,created_at,approved_by,approved_at)
      VALUES(?,'site.configure',?,'approved',?,?,?,?)`, id, JSON.stringify(payload), preparer, at,
      authority.approvers.includes(authority.owner) ? authority.owner : authority.approvers[0] ?? null, at),
    guard,
    statement(env, `INSERT INTO vane_guard(value) SELECT CASE WHEN
      EXISTS(SELECT 1 FROM vane_sites WHERE id=? AND version=? AND origin=?)
      AND EXISTS(SELECT 1 FROM oa_operators WHERE id=? AND role='owner' AND status='active')
      AND EXISTS(SELECT 1 FROM oa_operators o WHERE o.id=? AND o.role=? AND (
        o.role='owner' OR (
          NOT EXISTS(SELECT 1 FROM vane_agency_members WHERE operator_id=o.id)
          AND (EXISTS(SELECT 1 FROM vane_grants g WHERE g.operator_id=o.id AND (o.role='admin' OR g.role='analyst')
            AND (g.site_ids IS NULL OR EXISTS(SELECT 1 FROM json_each(g.site_ids) WHERE value=?)))
            OR (o.role='admin' AND NOT EXISTS(SELECT 1 FROM vane_grants WHERE operator_id=o.id)
              AND NOT EXISTS(SELECT 1 FROM vane_scim_users WHERE operator_id=o.id))))))
      THEN 1 ELSE 0 END`, value.id, value.version, value.origin, authority.owner, actor.id, actor.role, value.id),
    configurationUpdate(env, value, payload, at),
    statement(env, 'INSERT INTO vane_guard(value) VALUES(changes())'),
    auditStatement(env, preparer, 'agent.goal.save', value.id, JSON.stringify({ proposal: id, ...payload.authority })),
    auditStatement(env, preparer, 'settings.change', value.id, 'version ' + value.version + ' to ' + (value.version + 1)),
  ], [actor.role], write)
  return { site_id: value.id, origin: value.origin, site_version: value.version + 1, goal, rule: after,
    proposal_id: id, effective_at: new Date(at).toISOString() }
}
