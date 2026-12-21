import type { Session } from '../modules/operator-auth/index.mjs'
import { auditStatement } from './audit'
import { atomic, insist, role, rows, statement, uid, type Actor, type Env } from './core'

// 0136 stores an opaque owner-issued revision. A tagged UUID adds a right
// only to a new goal grant. Old Workers issue bare UUIDs on every regrant.
const retirementPrefix = 'goal-retire:'
export function canRetire(grant: { goals: number | null, revision: string }) {
  return grant.goals === 1 && grant.revision.startsWith(retirementPrefix)
}

interface Manager {
  agent: string
  sponsor: string
  name: string
  granted_at: number
  revision: string
  active: number
  site_id: string | null
  goals: number | null
  funnels: number | null
}

// Only an existing agent of an active Business teammate with an explicit
// native grant is eligible. A client, viewer or implicit admin cannot opt in.
const eligible = `FROM agent_door_agents a
  JOIN oa_operators o ON o.id=a.sponsor AND o.status='active'
  JOIN vane_grants g ON g.operator_id=o.id
  WHERE a.revoked=0 AND ((o.role='admin' AND g.role='admin') OR (o.role='member' AND g.role='analyst'))
    AND NOT EXISTS(SELECT 1 FROM vane_agency_members WHERE operator_id=o.id)
    AND EXISTS(SELECT 1 FROM bs_team WHERE operator_id=o.id AND state='active' AND business_id IS NOT NULL)
    AND EXISTS(SELECT 1 FROM bs_settings WHERE singleton=1 AND stopped=0)`

export async function managers(env: Env, actor: Actor) {
  role(actor)
  return rows<Manager>(env, `WITH candidates AS (
      SELECT a.id agent,a.sponsor,a.name,g.granted_at ${eligible}
    ) SELECT c.*,coalesce(m.revision,'') revision,coalesce(m.active,0) active,m.site_id,m.goals,m.funnels
      FROM candidates c LEFT JOIN vane_security_management m ON m.agent=c.agent ORDER BY c.agent`)
}

export async function setManagement(env: Env, actor: Actor, session: Session, input: Record<string, unknown>) {
  role(actor)
  const { agent, operatorId, revision, mode } = input
  insist(typeof agent === 'string' && typeof operatorId === 'string' && operatorId !== actor.id &&
    typeof revision === 'string' && (mode === 'delegate' || mode === 'revoke'),
    'management', 'Choose an agent and a team member.')
  const current = await statement(env, 'SELECT sponsor,site_id,revision,active FROM vane_security_management WHERE agent=?', agent)
    .first<{ sponsor: string, site_id: string, revision: string, active: number }>()
  insist((current?.revision ?? '') === revision && !!current?.active === (mode === 'revoke'),
    'stale', 'Delegation changed. Refresh Team.', 409)
  const ownerSession = statement(env, `INSERT INTO vane_guard(value) SELECT EXISTS(
    SELECT 1 FROM oa_sessions s JOIN oa_operators o ON o.id=s.operator_id
    WHERE s.id=? AND o.id=? AND s.operator_version=o.version AND s.revoked_at IS NULL AND s.expires_at>?)`,
    session.id, actor.id, Date.now())
  const changed = statement(env, 'INSERT INTO vane_guard(value) VALUES(changes())')
  if (mode === 'revoke') {
    insist(current && current.sponsor === operatorId, 'stale', 'Refresh Team.', 409)
    await atomic(env, actor, [ownerSession,
      statement(env, 'UPDATE vane_security_management SET active=0 WHERE agent=? AND sponsor=? AND revision=? AND active=1',
        agent, operatorId, revision), changed,
      auditStatement(env, actor.id, 'team.revoke', current.site_id, JSON.stringify({ agent, sponsor: operatorId, revision }))])
    return
  }
  const goals = Number(input.goals === 'on'), funnels = Number(input.funnels === 'on')
  const retireGoals = input.retireGoals === 'on'
  insist(!retireGoals || goals, 'management', 'Select create and replace goals to also allow retirement.')
  insist((goals || funnels) && typeof input.site === 'string', 'management', 'Choose a site and at least one permission.')
  // Match the exact origin shown on the form, including at commit time.
  const target = await statement(env, 'SELECT id FROM vane_sites WHERE json_array(id,origin)=?', input.site).first<string>('id')
  insist(target, 'stale', 'Refresh Team and check the site origin.', 409)
  const allowed = `SELECT 1 ${eligible} AND a.id=? AND o.id=? AND g.granted_at=?
    AND (g.site_ids IS NULL OR EXISTS(SELECT 1 FROM json_each(g.site_ids) WHERE value=?))
    AND EXISTS(SELECT 1 FROM vane_sites WHERE id=? AND json_array(id,origin)=?)`
  const grantedAt = Number(input.grantedAt)
  insist(Number.isSafeInteger(grantedAt), 'stale', 'Refresh Team and check site access.', 409)
  const params = [agent, operatorId, grantedAt, target, target, input.site]
  insist(await statement(env, allowed, ...params).first(), 'forbidden', 'Check current agent, sponsor and site access.', 403)
  const next = (retireGoals ? retirementPrefix : '') + uid()
  await atomic(env, actor, [ownerSession,
    statement(env, `INSERT INTO vane_security_management(agent,sponsor,owner,site_id,revision,active,goals,funnels)
      SELECT ?,?,?,?,?,1,?,? WHERE EXISTS(${allowed})
        AND coalesce((SELECT revision FROM vane_security_management WHERE agent=?),'')=?
      ON CONFLICT(agent) DO UPDATE SET sponsor=excluded.sponsor,owner=excluded.owner,site_id=excluded.site_id,
        revision=excluded.revision,active=1,goals=excluded.goals,funnels=excluded.funnels WHERE active=0`,
      agent, operatorId, actor.id, target, next, goals, funnels, ...params, agent, revision), changed,
    auditStatement(env, actor.id, 'team.delegate', target, JSON.stringify({ agent, sponsor: operatorId, revision: next, goals, funnels, retireGoals }))])
}

const currentManagement = `FROM vane_security_management m
    JOIN oa_operators owner ON owner.id=m.owner AND owner.role='owner' AND owner.status='active'
    WHERE m.agent=? AND m.sponsor=? AND m.site_id=? AND m.active=1
      AND EXISTS(SELECT 1 ${eligible} AND a.id=m.agent AND o.id=m.sponsor
        AND (g.site_ids IS NULL OR EXISTS(SELECT 1 FROM json_each(g.site_ids) WHERE value=m.site_id)))`

export async function management(env: Env, agent: string, sponsor: string, site: string) {
  return statement(env, 'SELECT m.owner,m.revision,m.goals,m.funnels ' + currentManagement,
    agent, sponsor, site).first<{ owner: string, revision: string, goals: number, funnels: number }>()
}

export function managementGuard(env: Env, agent: string, sponsor: string, site: string, revision: string, right: 'goals' | 'funnels' | 'retireGoals') {
  return statement(env, `INSERT INTO vane_guard(value) SELECT EXISTS(SELECT 1 ${currentManagement}
    AND m.revision=? AND ${right === 'funnels' ? 'm.funnels' : 'm.goals'}=1
    ${right === 'retireGoals' ? `AND m.revision GLOB '${retirementPrefix}*'` : ''})`, agent, sponsor, site, revision)
}
