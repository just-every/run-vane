import { AuthError, type OperatorAuth, type Session } from '../../modules/operator-auth/index.mjs'
import { operatorMail } from '../../mail.server.mjs'
import { insist, rows, statement, uid, VaneError, type Env } from '../core'
import { installedTheme } from '../installed-brand'
import { deploymentProof, proofArgs } from './deployment'
import { lostPage, resetPage } from './lost-page'
import { pendingSecurity } from './policy'
import { liveSession, verifyTotp } from './totp'

// A lost authenticator, with the recovery codes lost too. An owner resets it for somebody else, or an owner whom nobody
// can help resets their own through a link from `rer signin`. Either way a new authenticator is set up before anything
// else opens, whether or not everybody needs one.
export const LOST_PATH = '/auth/security/lost-authenticator', RESET_PATH = '/auth/security/reset-second-step'
const FRESH = 10 * 60_000

const enrolled = async (env: Env, id: string) => Boolean((await rows(env, 'SELECT 1 FROM vane_totp_credentials WHERE operator_id=?', id)).length)
const input = async (request: Request, env: Env) => {
 insist(request.method === 'POST', 'method', 'Use POST.', 405)
 insist(request.headers.get('origin') === env.AUTH_ORIGIN && request.headers.get('sec-fetch-site') !== 'cross-site', 'origin', `Send this from ${env.AUTH_ORIGIN} in a signed-in browser; cross-site requests and agents are refused here.`, 403)
 const text = await request.text()
 insist(text.length <= 4096, 'size', 'The request is too large.', 413)
 return (request.headers.get('content-type') ?? '').startsWith('application/json') ? JSON.parse(text) as Record<string, unknown> : Object.fromEntries(new URLSearchParams(text))
}

/** Everything in one transaction behind `guard`, which proves the authority again at the moment of the change and names the
 * lost authenticator `t`. That one is gone after the first time, so the same request again, at once or after a new one was
 * set up, changes, records and mails nothing. */
async function reset(env: Env, person: string, by: string, keep: string, detail: string, guard: { sql: string; args: unknown[] }) {
 const id = uid(), now = Date.now(), done = 'EXISTS(SELECT 1 FROM vane_second_step_resets WHERE operator_id=? AND reset_id=?)'
 const remove = (table: string, where = 'operator_id=?', ...more: string[]) => statement(env, `DELETE FROM ${table} WHERE ${where} AND ${done}`, person, ...more, person, id)
 const [made] = await env.DB.batch([
  statement(env, `INSERT INTO vane_second_step_resets(operator_id,reset_id,reset_at,reset_by) SELECT t.operator_id,?,?,? FROM vane_totp_credentials t WHERE t.operator_id=? AND ${guard.sql}
   ON CONFLICT(operator_id) DO UPDATE SET reset_id=excluded.reset_id,reset_at=excluded.reset_at,reset_by=excluded.reset_by RETURNING operator_id`, id, now, by, person, ...guard.args),
  statement(env, `INSERT INTO vane_audit(id,at,actor,action,subject,detail) SELECT ?,?,?,'security.second-step.reset',?,? WHERE ${done}`, uid(), now, by, person, detail, person, id),
  statement(env, `UPDATE oa_sessions SET revoked_at=? WHERE operator_id=? AND id!=? AND revoked_at IS NULL AND ${done}`, now, person, keep, person, id),
  remove('vane_second_step_sessions'), remove('vane_totp_pending'), remove('vane_totp_recovery'),
  remove('vane_second_step_attempts', "(scope='operator' AND subject=? OR scope='session' AND subject=?)", keep),
  // Alerts would go on reaching the browser of a lost telephone, and nobody else can turn them off there.
  remove('vane_push_subscriptions'),
  remove('vane_totp_credentials'),
 ])
 return made!.results.length === 1
}

/** Tells the person. The reset stands whether or not the mail goes out. */
async function tell(env: Env, email: string, by: string): Promise<boolean> {
 const mail = operatorMail(env)
 if (!mail || !env.MAIL_FROM) return false
 const when = `${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`, link = `${env.AUTH_ORIGIN}/signin`, name = installedTheme.productName
 const lines = [`${by} on ${when}. Your earlier authenticator entry and recovery codes no longer work, and you are signed out.`,
  'Sign in again to set up a new authenticator. If you did not expect this, tell the owner now.']
 try {
  const { status } = await mail.send({ deliveryId: uid(), from: env.MAIL_FROM, to: [email], subject: `Your second step for ${name} was reset`, text: `${lines.join('\n\n')}\n\n${link}`,
   html: `<!doctype html><html lang="en"><body>${lines.map(line => `<p>${line}</p>`).join('')}<p><a href="${link}">Sign in</a></p></body></html>`, headers: { 'Auto-Submitted': 'auto-generated' } })
  return status === 'accepted' || status === 'uncertain'
 } catch { return false }
}

// A deployment link resets the authenticator that was lost before it was opened, never the one set up since.
const lostBefore = 't.created_at<(SELECT opened_at FROM vane_security_deployment_sessions WHERE session_id=?)'

/** The help page is open to everybody. Its button is there only for an owner who came through `rer signin` just now. */
export async function lostAuthenticator(request: Request, env: Env, session: Session | null): Promise<Response> {
 const local = (env as { AUTH_LOCAL?: string }).AUTH_LOCAL === 'true', by = local ? 'rer preview' : 'rer signin', args = session ? proofArgs(session) : [], proven = Boolean(session && (await rows(env, `SELECT 1 WHERE ${deploymentProof}`, ...args)).length)
 // Already reset, or never set up where everybody needs one: go on with the new one.
 if (request.method === 'GET' && session && await pendingSecurity(env, session) === 'enroll') return new Response(null, { status: 303, headers: { location: '/auth/security/enroll', 'cache-control': 'no-store' } })
 if (request.method === 'GET') return lostPage({ signedIn: Boolean(session), local, reset: proven && (await rows(env, `SELECT 1 FROM vane_totp_credentials t WHERE t.operator_id=? AND ${lostBefore}`, session!.operator.id, session!.id)).length > 0 })
 const fields = await input(request, env)
 if (!session || !proven) return lostPage({ signedIn: Boolean(session), local, error: `This needs a link that ${by} made in the last 15 minutes. Nothing was changed.`, status: 403 })
 insist(fields.confirm === 'reset-second-step', 'confirmation', 'Confirm that your second step is to be reset.')
 const id = session.operator.id
 if (await reset(env, id, id, session.id, `The owner reset their own second step through a link from ${by}`, { sql: `${deploymentProof} AND ${lostBefore}`, args: [...args, session.id] })) await tell(env, session.operator.email, `Your second step was reset through a link from ${by}`)
 return new Response(null, { status: 303, headers: { location: await enrolled(env, id) ? '/auth/security' : '/auth/security/enroll', 'cache-control': 'no-store' } })
}

// Signed in within the last ten minutes, or confirmed by mail since. A sign-in through the company's provider counts as one.
async function justSignedIn(request: Request, auth: OperatorAuth, session: Session) {
 if (session.kind === 'oidc' && session.createdAt >= Date.now() - FRESH) return true
 try { await auth.requireStepUp(request, 'credentials:mint'); return true } catch (error) { if (error instanceof AuthError && error.code === 'step_up_required') return false; throw error }
}

/** An owner resets the second step of somebody else, after proving their own sign-in and their own second step. */
export async function resetSecondStep(request: Request, env: Env, auth: OperatorAuth, session: Session): Promise<Response> {
 insist(session.operator.role === 'owner', 'forbidden', 'Only an owner resets the second step of somebody else.', 403)
 const local = (env as { AUTH_LOCAL?: string }).AUTH_LOCAL === 'true'
 const own = session.operator.id, fields = request.method === 'GET' ? { person: new URL(request.url).searchParams.get('person') } as Record<string, unknown> : await input(request, env)
 const person = (await rows<{ id: string; name: string; email: string; status: string }>(env, "SELECT id,COALESCE(NULLIF(display_name,''),email) AS name,email,status FROM oa_operators WHERE id=?", String(fields.person ?? '')))[0]
 insist(person && person.id !== own, 'person', `Choose somebody else on the team. Your own second step is reset with a link from ${local ? 'rer preview' : 'rer signin'}.`, 404)
 const fresh = await justSignedIn(request, auth, session), since = Date.now() - FRESH
 const proof = 'SELECT 1 FROM vane_second_step_sessions WHERE session_id=? AND operator_id=? AND verified_at>=?'
 const factor = !(await rows(env, proof, session.id, own, since)).length
 // The form names the authenticator it was opened for by when that was set up.
 const lost = Number((await rows<{ at: number }>(env, 'SELECT created_at AS at FROM vane_totp_credentials WHERE operator_id=?', person.id))[0]?.at ?? 0)
 const page = (error?: string, status = 200) => resetPage({ person, own: true, local, fresh, factor, lost, error, status })
 if (!await enrolled(env, own)) return resetPage({ person, own: false, local, fresh, factor, lost, status: request.method === 'GET' ? 200 : 403 })
 if (!lost) return resetPage({ person, own: true, local, fresh, factor, lost })
 if (request.method === 'GET') return page()
 if (!fresh) return page('Confirm first that it is you. Nothing was changed.', 403)
 if (Number(fields.lost) !== lost) return page('This page was opened before their present authenticator was set up. Nothing was changed. Ask them whether they have lost that one too.', 409)
 if (factor) try { await verifyTotp(env, own, session.id, String(fields.code ?? '')) } catch (error) {
  if (error instanceof VaneError) return page('That code did not work. Enter a current code from your own authenticator, or one of your own recovery codes.', error.status)
  throw error
 }
 const now = Date.now(), changed = await reset(env, person.id, own, '', 'An owner reset a lost authenticator', {
  sql: `EXISTS(SELECT 1 WHERE ${liveSession.replace(/\?\d/g, '?')}) AND EXISTS(SELECT 1 FROM oa_operators WHERE id=? AND role='owner') AND EXISTS(${proof}) AND t.created_at=?`,
  args: [own, session.id, now, own, session.id, own, now - FRESH, lost] })
 const told = changed && person.status === 'active' && await tell(env, person.email, `An owner of ${installedTheme.productName} reset your second step`)
 const notice = !changed ? `${person.name} has no authenticator to reset.` : `The second step of ${person.name} is reset and their sessions have ended. They set up a new authenticator when they next sign in. ${told ? 'An email tells them.' : 'No email went out: tell them yourself.'}`
 return new Response(null, { status: 303, headers: { location: '/app?' + new URLSearchParams({ section: 'team', notice }), 'cache-control': 'no-store' } })
}
