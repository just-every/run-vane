import { managementGuard } from './management'
import { auditStatement } from './audit'
import { clock } from './clock'
import { configurationUpdate } from './commands'
import { allow, atomic, inScope, insist, statement, uid, type Actor, type Env, type Site, type NativeBatch } from './core'
import type { goalChange } from './goal-settings'
import type { funnelChange } from './funnel-settings'

export type SettingChange = ReturnType<typeof goalChange | typeof funnelChange>
type Authority = { agent: string, operation: string, owner: string, delegation?: string, approvers: string[] }

export async function applySetting(env: Env, actor: Actor, value: Site, change: SettingChange,
  authority: Authority, guard: D1PreparedStatement, write: NativeBatch) {
  allow(actor, 'analyst')
  inScope(actor, value.id)
  const { config } = change, at = clock(), id = uid()
  const preparer = 'agent:' + authority.agent
  const delta = { before: change.before, after: change.after }
  const subject = 'goal' in change ? { goal: change.goal, ...(!change.after && delta) } : { funnel: change.funnel, ...delta }
  const action = `agent.${'goal' in change ? 'goal' : 'funnel'}.${change.after ? 'save' : 'retire'}`
  const right = 'funnel' in change ? 'funnels' : change.after ? 'goals' : 'retireGoals'
  insist(right !== 'retireGoals' || authority.delegation, 'forbidden', 'Goal retirement requires delegation.', 403)
  const payload = { siteId: value.id, version: value.version, name: value.name, origin: value.origin,
    config, ...subject, authority: { ...authority, sponsor: actor.id } }
  // The company decision and native approvals are distinct. Autonomous work
  // has no human approver. The settings timeline and audits commit together.
  await atomic(env, actor, [
    statement(env, `INSERT INTO vane_proposals(id,command,payload_json,state,prepared_by,created_at,approved_by,approved_at)
      VALUES(?,'site.configure',?,'approved',?,?,?,?)`, id, JSON.stringify(payload), preparer, at,
      authority.approvers.includes(authority.owner) ? authority.owner : authority.approvers[0] ?? null, at),
    guard,
    siteGuard(env, actor, value, authority.owner),
    ...(authority.delegation ? [managementGuard(env, authority.agent, actor.id, value.id, authority.delegation, right)] : []),
    configurationUpdate(env, value, payload, at),
    statement(env, 'INSERT INTO vane_guard(value) VALUES(changes())'),
    auditStatement(env, preparer, action, value.id, JSON.stringify({ proposal: id, ...payload.authority })),
    auditStatement(env, preparer, 'settings.change', value.id, 'version ' + value.version + ' to ' + (value.version + 1)),
  ], [actor.role], write)
  return { site_id: value.id, origin: value.origin, site_version: value.version + 1, ...('goal' in change ? { goal: change.goal, rule: change.after } : subject),
    proposal_id: id, effective_at: new Date(at).toISOString() }
}

export function siteGuard(env: Env, actor: Actor, value: Site, owner: string | null) {
  return statement(env, `INSERT INTO vane_guard(value) SELECT CASE WHEN
      EXISTS(SELECT 1 FROM vane_sites WHERE id=? AND version=? AND origin=?)
      AND (? IS NULL OR EXISTS(SELECT 1 FROM oa_operators WHERE id=? AND role='owner' AND status='active'))
      AND EXISTS(SELECT 1 FROM oa_operators o WHERE o.id=? AND o.role=? AND (
        o.role='owner' OR (
          NOT EXISTS(SELECT 1 FROM vane_agency_members WHERE operator_id=o.id)
          AND (EXISTS(SELECT 1 FROM vane_grants g WHERE g.operator_id=o.id AND (o.role='admin' OR g.role='analyst')
            AND (g.site_ids IS NULL OR EXISTS(SELECT 1 FROM json_each(g.site_ids) WHERE value=?)))
            OR (o.role='admin' AND NOT EXISTS(SELECT 1 FROM vane_grants WHERE operator_id=o.id)
              AND NOT EXISTS(SELECT 1 FROM vane_scim_users WHERE operator_id=o.id))))))
      THEN 1 ELSE 0 END`, value.id, value.version, value.origin, owner, owner, actor.id, actor.role, value.id)
}
