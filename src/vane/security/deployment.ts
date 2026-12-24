import type { OperatorAuth, Session } from '../../modules/operator-auth/index.mjs'
import { rows, statement, type Env } from '../core'

// Whoever holds the credentials that deployed this installation can make an owner sign-in link with `rer signin`. Only a
// session that such a link opened in the last fifteen minutes opens the recovery doors. A mailed link, an owner key, an
// Open from the Business, an API key and the directory never do.
export const deploymentProof = `EXISTS(SELECT 1 FROM oa_sessions s JOIN oa_operators o ON o.id=s.operator_id
 JOIN oa_step_up_challenges p ON p.session_id=s.id AND p.operator_id=o.id
 JOIN vane_security_deployment_sessions d ON d.session_id=s.id
 WHERE s.id=? AND o.role='owner' AND o.status='active' AND s.operator_version=o.version
 AND s.revoked_at IS NULL AND s.expires_at>? AND p.operator_version=o.version
 AND p.action='owner:signin-link' AND p.consumed_at IS NOT NULL AND p.created_at>?)`
export const proofArgs = (session: Session, now = Date.now()) => [session.id, now, now - 15 * 60_000]
export const fromDeployment = async (env: Env, session: Session) => session.operator.role === 'owner' && (await rows(env, `SELECT 1 WHERE ${deploymentProof}`, ...proofArgs(session))).length > 0

/** Called for the page that takes `rer signin` links, once it has let somebody in. An Open from the Business ends on the
 * same page without the record that such a link leaves, so it is not marked; an owner key never comes this way. */
export async function markDeploymentSession(request: Request, response: Response, env: Env, auth: OperatorAuth) {
 const headers = new Headers(request.headers)
 headers.set('cookie', response.headers.getSetCookie().map(line => line.split(';')[0]).join('; '))
 const session = await auth.getSession(new Request(request.url, { headers }))
 if (!session) return
 const now = Date.now()
 await env.DB.batch([
  statement(env, 'DELETE FROM vane_security_deployment_sessions WHERE opened_at<?', now - 86_400_000),
  statement(env, "INSERT OR IGNORE INTO vane_security_deployment_sessions(session_id,opened_at) SELECT session_id,? FROM oa_step_up_challenges WHERE session_id=? AND action='owner:signin-link'", now, session.id),
 ])
}
