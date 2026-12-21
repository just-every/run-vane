import { operatorAuthPeople, ToolRefusal, type PeopleAdapter, type Person, type Principal } from '../../modules/agent-door/index.ts'
import { authConfig, operatorAuth, type Bindings } from '../../auth.server'
import { rows, type Actor } from '../core'
import { teamActor } from '../team'
import { securityPolicy } from '../security/policy'

interface Operator { id: string; role: string; displayName: string; status: string }

/** The sponsor's current Vane access (TEAM-001), resolved as a native session resolves it. An agent has no session:
 * an installation that requires SSO admits no agent, and one that requires a second step admits only an enrolled sponsor. */
async function nativeActor(env: Bindings, id: string): Promise<Actor | null> {
  const operator = await env.DB.prepare('SELECT id,role,display_name AS displayName,status FROM oa_operators WHERE id=?').bind(id).first<Operator>()
  if (!operator || operator.status !== 'active' || !['owner', 'admin', 'member'].includes(operator.role)) return null
  const policy = await securityPolicy(env)
  if (policy.sso) return null
  if (policy.secondStep && !(await rows(env, 'SELECT 1 FROM vane_totp_credentials WHERE operator_id=?', id)).length) return null
  return teamActor(env, { id: operator.id, role: operator.role, displayName: operator.displayName })
}

// Resolve the effective team/agency grant even for a saved approval. Each
// additional scope requires read access. Tools check every site involved.
export async function currentScopes(env: Bindings, { person, scopes, consent, source }: Principal): Promise<string[]> {
  const actor = await nativeActor(env, person.id)
  if (!actor || actor.sites?.length === 0 || !scopes.includes('vane:read')) return []
  if (!consent || source !== 'business' || actor.access === 'viewer') scopes = scopes.filter(scope => scope !== 'vane:goals' && scope !== 'vane:funnels' && scope !== 'vane:annotations' && scope !== 'vane:manage')
  if (actor.access === 'owner' || actor.access === 'admin') return scopes
  return scopes.filter(scope => scope !== 'vane:repair' && scope !== 'vane:rollup' && (scope !== 'vane:search' || actor.access === 'analyst'))
}

export async function doorActor(env: Bindings, person: Pick<Person, 'id'>): Promise<Actor> {
  const actor = await nativeActor(env, person.id)
  if (!actor) throw new ToolRefusal('sponsor_unavailable', 'The person this agent acts for has no current Vane access: they are inactive, or this installation requires single sign-on or a second step they have not enrolled.')
  return actor
}

export function vanePeople(env: Bindings): PeopleAdapter {
  const base = operatorAuthPeople({ db: env.DB, allowList: authConfig(env).allowList, session: request => operatorAuth(env).getSession(request) })
  const project = async (person: Person | null): Promise<Person | null> => person && { ...person, active: person.active && !!await nativeActor(env, person.id) }
  return {
    person: async id => project(await base.person(id)),
    sponsor: async claims => project(await base.sponsor(claims)),
    businessRunningSql: base.businessRunningSql,
    businessMember: person => base.businessMember!(person),
    // Only a positively running Business keeps Business authority: no settings row is a stop.
    async businessStopped() { return !await env.DB.prepare('SELECT 1 FROM bs_settings WHERE singleton=1 AND stopped=0').first() },
    // operatorAuth's session already applies Vane's SSO and second-step fence.
    async session(request) {
      const session = await operatorAuth(env).getSession(request)
      if (!session) return null
      const person = await project(await base.person(session.operator.id))
      return person?.active ? person : null
    },
  }
}
