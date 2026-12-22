import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { mailProofSignature } from '@runeditrun/rer/internal/modules/operator-auth/mail-proof.mjs'
import { installation } from './harness.mjs'

export async function ownerMailProof() {
 const origin = 'https://vane.example.test'
 const relay = 'https://relay.example.test/api/managed-mail/send'
 const email = 'owner@example.test'
 const fingerprint = randomBytes(32).toString('hex')
 const secret = randomBytes(32).toString('hex')
 const versionId = randomUUID()
 const receipt = '<owner-mail-proof@recorder.invalid>'
 const app = await installation({ origin, vars: {
  AUTH_LOCAL: 'false', SESSION_SECRET: secret, MAIL_PROVIDER: 'rer', MAIL_RELAY_URL: relay,
  RER_DEPLOY_FINGERPRINT: fingerprint, RER_VERSION: { id: versionId },
 } })
 const deliveries = []
 let knowsKind = false // an older relay refuses a message that names its kind
 app.fixtureSites[new URL(relay).origin] = async request => {
  assert.equal(request.url, relay)
  assert.equal(request.method, 'POST')
  const message = await request.json()
  if (message.kind && !knowsKind) return Response.json({ error: 'invalid_message' }, { status: 400 })
  deliveries.push(message)
  return Response.json({ messageId: receipt }, { status: 202 })
 }
 async function proof() {
  const nonce = randomBytes(32).toString('base64url'), expiresAt = Date.now() + 45_000
  const signature = await mailProofSignature(secret, { origin, fingerprint, versionId, nonce, expiresAt })
  return () => app.post('/auth/rer-mail-proof', { nonce, expiresAt, signature }, '', { 'rer-mail-proof': 'rer-mail-proof/1' })
 }
 try {
  const probe = await app.request('/auth/rer-mail-proof', { method: 'HEAD', headers: { 'rer-mail-proof': 'rer-mail-proof/1' } })
  assert.equal(probe.headers.get('rer-mail-proof-availability'), 'available')
  const before = await proof()
  assert.equal((await (await before()).json()).status, 'unverified')
  assert.equal(deliveries.length, 0)
  assert.equal((await app.post('/auth/magic-link', { email })).status, 202)
  assert.equal(deliveries.length, 1, 'an older relay still delivers the sign-in link')
  assert.equal(deliveries[0].kind, undefined)
  const href = deliveries[0].html.match(/href="([^"]*\/auth\/confirm\?token=[^"]+)"/)?.[1]
  assert.ok(href)
  const token = new URL(href.replaceAll('&amp;', '&')).searchParams.get('token')
  assert.equal((await app.post('/auth/confirm', { token })).status, 303)
  assert.equal((await app.post('/auth/confirm', { token })).status, 400)
  const send = await proof()
  const accepted = await send()
  assert.equal(accepted.status, 200)
  assert.deepEqual(await accepted.json(), { protocol: 'rer-mail-proof/1', status: 'accepted', mode: 'rer', versionId, providerMessageId: receipt })
  assert.equal(deliveries.length, 2)
  assert.equal(deliveries[1].to, email)
  assert.equal(deliveries[1].subject, 'Run Edit Run mail check')
  assert.equal((await send()).status, 403)
  assert.equal(deliveries.length, 2)
  knowsKind = true
  assert.equal((await app.post('/auth/magic-link', { email })).status, 202)
  assert.equal((await app.post('/auth/invite', { email: 'analyst@example.test', role: 'member', displayName: 'Analyst' }, app.owner)).status, 202)
  assert.deepEqual(deliveries.slice(2).map(({ to, kind }) => [to, kind]), [[email, 'auth'], ['analyst@example.test', undefined]])
  console.log('Owner mail: unverified before native confirmation, one managed-relay receipt after confirmation, both replays refused')
 } finally { await app.close() }
}
