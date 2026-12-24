import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { installation } from './harness.mjs'
import { enroll, login, otp, samlInstallation, session } from './security-fixtures.mjs'

const LOST = '/auth/security/lost-authenticator', RESET = '/auth/security/reset-second-step', confirm = { confirm: 'reset-second-step' }
const next = secret => otp(secret, Math.floor(Date.now() / 30000) + 1)
const get = (a, path, cookie) => a.request(path, { headers: cookie ? { cookie } : {} })
const person = async (a, email) => (await a.dump()).oa_operators.find(row => row.email === email)
const resets = async a => (await a.dump()).vane_audit.filter(row => row.action === 'security.second-step.reset')

/** What `rer signin` does with the credentials that deployed the installation: one row, written past the program. */
async function deploymentLink(a, email = 'owner@example.test') {
  const token = randomBytes(32).toString('base64url'), hash = createHash('sha256').update('owner-signin\0' + token).digest('hex'), now = Date.now()
  await a.inspectDb.prepare('INSERT INTO oa_owner_signins(id,token_hash,operator_id,operator_version,created_at,expires_at) SELECT ?,?,id,version,?,? FROM oa_operators WHERE email=?').bind(crypto.randomUUID(), hash, now, now + 900_000, email).run()
  const admitted = await a.post('/auth/owner-signin', { token })
  assert.equal(admitted.status, 303, await admitted.clone().text())
  return a.cookieOf(admitted)
}
const shown = page => page.match(/name="lost" value="(\d+)"/)[1]
/** The mail that confirms a sensitive change, opened in the browser that asked for it. */
async function confirmByMail(a, cookie, email, returnTo) {
  assert.equal((await a.post('/auth/step-up', { action: 'credentials:mint', returnTo }, cookie)).status, 202)
  const link = a.sentMail.findLast(mail => JSON.stringify(mail.to).includes(email)).html.match(/href="([^"]*\/auth\/confirm\?token=[^"]+)"/)[1]
  const done = await a.post('/auth/confirm', { token: new URL(link.replaceAll('&amp;', '&'), a.origin).searchParams.get('token') }, cookie)
  assert.equal(done.status, 303); assert.equal(new URL(done.headers.get('location'), a.origin).pathname + new URL(done.headers.get('location'), a.origin).search, returnTo)
}

test('an owner who proved their own sign-in and second step resets somebody else’s once; nobody and nothing else can', async t => {
  const a = await installation(); t.after(() => a.close())
  const member = await a.invite('member@example.test', 'member'), admin = await a.invite('admin@example.test', 'admin')
  const lost = await enroll(a, member), adminFactor = await enroll(a, admin), target = await person(a, 'member@example.test'), chief = await person(a, 'owner@example.test')
  const body = { person: target.id }

  // Without an authenticator of their own an owner is sent to set one up.
  assert.equal((await a.post(RESET, body, a.owner)).status, 403)
  const own = await enroll(a, a.owner)
  assert.equal((await a.post('/auth/security/policy', { requireSecond: true }, a.owner)).status, 303)
  const team = await (await get(a, '/app?section=team', a.owner)).text()
  assert.match(team, new RegExp(`${RESET}\\?person=${target.id}`))
  assert.doesNotMatch(team, new RegExp(`${RESET}\\?person=${chief.id}`), 'not for oneself')
  assert.doesNotMatch(await (await get(a, '/app?section=team', admin)).text(), new RegExp(RESET))

  // An admin, the person, a stranger, another website, a key and the owner without a fresh second step.
  for (const cookie of [admin, member]) assert.equal((await a.post(RESET, { ...body, code: adminFactor.codes[0] }, cookie)).status, 403)
  assert.equal((await a.post(RESET, { person: chief.id }, admin)).status, 403, 'an admin never resets an owner')
  assert.equal((await a.post(RESET, body)).status, 401); assert.equal((await a.post(LOST, confirm)).status, 403)
  assert.equal((await a.post(RESET, { ...body, code: own.codes[0] }, a.owner, { origin: 'https://foreign.example' })).status, 403)
  const mailed = await login(a, 'owner@example.test')
  assert.equal((await a.post(RESET, { ...body, code: own.codes[0] }, mailed)).status, 303, 'an owner who has not passed their own second step is asked for that first')
  assert.equal((await a.post(LOST, confirm, mailed)).status, 403, 'a mailed link never opens the owner’s own reset')
  assert.equal((await a.post(LOST, confirm, a.owner)).status, 403, 'nor does a session that was open already')
  assert.deepEqual(await resets(a), [])
  assert.equal((await session(a, member)).status, 200)

  // Eleven minutes after a sign-in neither proof is fresh: a code alone is not enough, nor a confirmation alone.
  await a.inspectDb.prepare('UPDATE oa_sessions SET created_at=created_at-700000').run()
  assert.equal((await a.post('/auth/security/verify', { code: own.codes[1] }, mailed)).status, 303)
  await a.inspectDb.prepare('UPDATE vane_totp_credentials SET created_at=created_at-1000000').run()
  await a.inspectDb.prepare('UPDATE vane_second_step_sessions SET verified_at=verified_at-700000').run()
  const unproven = await a.post(RESET, { ...body, code: own.codes[2] }, mailed)
  const unprovenPage = unproven.text()
  assert.equal(unproven.status, 403, unproven.headers.get('location')); assert.match(await unprovenPage, /Confirm first that it is you/)
  await confirmByMail(a, mailed, 'owner@example.test', `${RESET}?person=${target.id}`)
  const page = await (await get(a, `${RESET}?person=${target.id}`, mailed)).text()
  assert.match(page, /A code from your own authenticator/)
  assert.equal((await a.post(RESET, { ...body, code: own.codes[2] }, mailed)).status, 409, 'the form names the authenticator that is lost'); body.lost = shown(page)
  assert.equal((await a.post(RESET, { ...body, code: lost.codes[0] }, mailed)).status, 403)
  assert.equal((await a.post(RESET, { person: chief.id, code: own.codes[2] }, mailed)).status, 404, 'an owner does not reset their own here')
  assert.deepEqual(await resets(a), [])

  // This test runs on the owner's own computer, where the page names the command that works there.
  assert.match(await unprovenPage, /rer preview/); assert.doesNotMatch(await unprovenPage, /rer signin/)
  for (const row of [target, chief]) await a.inspectDb.prepare("INSERT INTO vane_push_subscriptions(id,operator_id,endpoint,p256dh,auth,created_at) VALUES(?,?,?,'key','auth',1)").bind(crypto.randomUUID(), row.id, `https://push.example.test/${row.id}`).run()
  const mails = a.sentMail.length
  const [one, two] = await Promise.all([a.post(RESET, { ...body, code: own.codes[2] }, mailed), a.post(RESET, { ...body, code: own.codes[3] }, mailed)])
  assert.ok([one, two].some(r => r.status === 303) && [one, two].every(r => [200, 303].includes(r.status)), 'twice at once is reset once')
  assert.equal((await a.post(RESET, body, mailed)).status, 200, 'there is nothing left to reset')
  assert.deepEqual((await a.dump()).vane_push_subscriptions.map(row => row.operator_id), [chief.id], 'alerts no longer reach the lost telephone, and nobody else loses theirs')
  const [audit, ...more] = await resets(a)
  assert.deepEqual([audit.actor, audit.subject, more.length], [chief.id, target.id, 0])
  assert.equal(a.sentMail.length, mails + 1); const told = JSON.stringify(a.sentMail.at(-1))
  assert.match(told, /member@example\.test/); assert.match(told, /reset your second step/); assert.doesNotMatch(told, /owner@example\.test/)

  // The person: signed out, both old proofs gone, and a new authenticator before anything else.
  assert.equal((await session(a, member)).status, 401)
  const back = await login(a, 'member@example.test')
  assert.equal((await get(a, '/app', back)).headers.get('location'), '/auth/security/enroll')
  for (const code of [otp(lost.secret), lost.codes[1]]) assert.notEqual((await a.post('/auth/security/verify', { code }, back)).status, 200)
  assert.equal((await get(a, '/api/vane/sites', back)).status, 403)
  await enroll(a, back)
  assert.equal((await get(a, '/api/vane/sites', back)).status, 200)
  const dump = await a.dump()
  assert.deepEqual(dump.vane_second_step_resets, []); assert.equal(dump.vane_security_policy[0].require_second, 1)
  assert.equal((await session(a, admin)).status, 200, 'nobody else is touched')
})

test('a reset person sets up a new authenticator first although nobody else needs one', async t => {
  const a = await installation(); t.after(() => a.close())
  const member = await a.invite('member@example.test', 'member'); await enroll(a, member); await enroll(a, a.owner)
  const { id } = await person(a, 'member@example.test'); await confirmByMail(a, a.owner, 'owner@example.test', `${RESET}?person=${id}`)
  const form = { person: id, lost: shown(await (await get(a, `${RESET}?person=${id}`, a.owner)).text()) }
  assert.equal((await a.post(RESET, form, a.owner)).status, 303)
  const back = await login(a, 'member@example.test')
  assert.equal((await get(a, '/app', back)).headers.get('location'), '/auth/security/enroll')
  // A setup that was interrupted, or a code that was mistyped, does not end in a dead end.
  assert.equal((await get(a, '/auth/security/enroll/start', back)).headers.get('location'), '/auth/security/enroll'); assert.equal((await get(a, LOST, back)).headers.get('location'), '/auth/security/enroll')
  await a.post('/auth/security/enroll/start', {}, back); const wrong = await a.request('/auth/security/enroll/confirm', { method: 'POST', headers: { cookie: back, origin: a.origin, 'content-type': 'application/x-www-form-urlencoded' }, body: 'code=000' })
  assert.equal(wrong.status, 403); assert.match(await wrong.text(), /That code did not work[^]*Six-digit code[^]*Create another setup key/)
  await enroll(a, back); assert.equal((await get(a, '/app', back)).status, 200)
  // The same form sent again names the authenticator that is gone, not the new one.
  const again = await a.post(RESET, form, a.owner); assert.equal(again.status, 409); assert.match(await again.text(), /Nothing was changed/)
  assert.equal((await get(a, '/app', back)).status, 200); assert.equal((await resets(a)).length, 1)
})

test('an only owner without authenticator or codes gets back in through a deployment link, sets up a new one, and only then sees anything', async t => {
  const a = await installation(); t.after(() => a.close())
  const old = await enroll(a, a.owner); assert.equal((await a.post('/auth/security/policy', { requireSecond: true }, a.owner)).status, 303)
  const member = await a.invite('member@example.test', 'member'); await enroll(a, member)

  const signin = await (await get(a, '/signin')).text(); assert.match(signin, new RegExp(LOST))
  const help = await get(a, LOST), said = await help.text(); assert.equal(help.status, 200)
  assert.match(said, /rer preview/, 'this one runs on the owner’s own computer'); assert.match(said, /Ask an owner/); assert.doesNotMatch(said, /<button[^>]*>Reset/)
  const mailed = await login(a, 'owner@example.test'); assert.match(await (await get(a, '/auth/security/challenge', mailed)).text(), new RegExp(LOST))
  assert.doesNotMatch(await (await get(a, LOST, mailed)).text(), /<button[^>]*>Reset/)

  // An owner key signs an owner in and proves them for ten minutes. It is no deployment link.
  await confirmByMail(a, a.owner, 'owner@example.test', '/auth/owner-key')
  const { key } = await (await a.post('/auth/owner-key', {}, a.owner)).json(); assert.ok(key)
  const keyed = await a.post('/auth/owner-key/signin', { key }); assert.ok(keyed.status < 400, await keyed.clone().text())
  assert.equal((await a.post(LOST, confirm, a.cookieOf(keyed))).status, 403)

  const cookie = await deploymentLink(a)
  assert.equal((await get(a, '/api/vane/sites', cookie)).status, 403)
  assert.match(await (await get(a, LOST, cookie)).text(), /<button[^>]*>Reset my second step/)
  assert.equal((await a.post(LOST, {}, cookie)).status, 400, 'only after a confirmation')
  assert.equal((await a.post(LOST, confirm, cookie, { origin: 'https://foreign.example' })).status, 403)
  assert.deepEqual(await resets(a), [])
  const done = await Promise.all([a.post(LOST, confirm, cookie), a.post(LOST, confirm, cookie)])
  assert.deepEqual(done.map(r => [r.status, r.headers.get('location')]), Array(2).fill([303, '/auth/security/enroll']))
  const chief = await person(a, 'owner@example.test')
  assert.deepEqual((await resets(a)).map(row => [row.actor, row.subject]), [[chief.id, chief.id]])
  assert.equal(a.sentMail.filter(mail => /was reset/.test(mail.subject)).length, 1)
  for (const earlier of [a.owner, mailed]) assert.equal((await session(a, earlier)).status, 401)
  assert.equal((await session(a, member)).status, 200, 'only that owner')

  // Nothing opens before the new authenticator is set up, and the requirement stays.
  assert.equal((await get(a, '/api/vane/sites', cookie)).status, 403); assert.equal((await get(a, '/app', cookie)).headers.get('location'), '/auth/security/enroll')
  const fresh = await enroll(a, cookie); assert.notEqual(fresh.secret, old.secret)
  assert.equal((await get(a, '/app', cookie)).status, 200); assert.equal((await a.dump()).vane_security_policy[0].require_second, 1)
  // The same request again, from the same session, does not take the new one away.
  assert.equal((await a.post(LOST, confirm, cookie)).headers.get('location'), '/auth/security'); assert.doesNotMatch(await (await get(a, LOST, cookie)).text(), /<button[^>]*>Reset/)
  assert.equal((await get(a, '/app', cookie)).status, 200); assert.equal((await resets(a)).length, 1)
  const later = await login(a, 'owner@example.test')
  assert.equal((await a.post('/auth/security/verify', { code: old.codes[0] }, later)).status, 403)
  assert.equal((await a.post('/auth/security/verify', { code: next(fresh.secret) }, later)).status, 303)

  // The door closes fifteen minutes after the link.
  const late = await deploymentLink(a)
  await a.inspectDb.prepare("UPDATE oa_step_up_challenges SET created_at=created_at-900001 WHERE action='owner:signin-link'").run()
  assert.equal((await a.post(LOST, confirm, late)).status, 403)
  assert.equal((await resets(a)).length, 1)
})

test('a lost authenticator during a provider outage: reset, set up anew, then end the single sign-on requirement', async t => {
  const { a, response } = await samlInstallation(t), factor = await enroll(a, a.owner)
  const sso = a.cookieOf(await (await response('synthetic-vane-owner')).complete())
  assert.equal((await a.post('/auth/security/verify', { code: factor.codes[0] }, sso)).status, 303)
  assert.equal((await a.post('/auth/security/policy', { requireSso: true }, sso)).status, 303)
  const cookie = await deploymentLink(a)
  assert.equal((await a.post(LOST, confirm, cookie)).status, 303)
  assert.equal((await get(a, '/api/vane/sites', cookie)).status, 403)
  assert.notEqual((await a.post('/auth/security/break-glass', { confirm: 'disable-sso' }, cookie)).status, 200)
  assert.equal((await a.dump()).vane_security_policy[0].require_sso, 1, 'not before the new authenticator')
  const fresh = await enroll(a, cookie)
  assert.equal((await get(a, '/api/vane/sites', cookie)).status, 403, 'single sign-on still holds')
  // Release 0.1.57 sets up an authenticator and leaves the row of the reset. After the next update that row stops nobody.
  await a.inspectDb.prepare("INSERT INTO vane_second_step_resets(operator_id,reset_id,reset_at,reset_by) SELECT id,'spent',1,id FROM oa_operators WHERE email='owner@example.test'").run()
  const lifted = await a.post('/auth/security/break-glass', { confirm: 'disable-sso', code: fresh.codes[0] }, cookie); assert.equal(lifted.status, 303, await lifted.text())
  assert.equal((await get(a, '/api/vane/sites', cookie)).status, 200)
  assert.deepEqual((await a.dump()).vane_security_policy.map(row => [row.require_sso, row.require_second]), [[0, 0]])
})
