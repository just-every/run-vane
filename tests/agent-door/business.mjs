import { randomUUID, webcrypto } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { accessToken, autonomousPolicy, policyEnvelope, signJws, seconds } from '../../src/modules/agent-door/conformance/crypto.mjs'

const surface = JSON.parse(await readFile(new URL('../../agent-surface.json', import.meta.url), 'utf8'))

/** A synthetic Business key ring: the Worker bindings that trust it, for installation({vars}). */
export async function businessRing(origin = 'http://127.0.0.1:8787') {
  const kid = randomUUID(), installationId = randomUUID(), issuer = `https://synthetic-business-${randomUUID()}.invalid`
  const pair = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  const { kty, crv, x, y } = await webcrypto.subtle.exportKey('jwk', pair.publicKey)
  const publicKeys = { [kid]: { kty, crv, x, y, kid, alg: 'ES256', use: 'sig' } }
  const signer = { issuer, installationId, kid, privateKey: pair.privateKey }
  const vars = { RER_OWNER_CLAIM_ISSUER: issuer, RER_OWNER_CLAIM_INSTALLATION_ID: installationId, RER_OWNER_CLAIM_APP_ORIGIN: origin, RER_OWNER_CLAIM_PUBLIC_KEYS: JSON.stringify(publicKeys) }
  return { signer, vars }
}

/** Pairs the installation with the Business (owner, plus `team` people who already hold native Vane accounts), adopts an
 * autonomous policy and returns a company agent's MCP door per sponsor: `call` for the owner, `as(email)` for a member. */
export async function companyAgent(a, { signer }, { email = 'owner@example.test', business = 'synthetic-business', team = [] } = {}) {
  const sub = `person-${randomUUID()}`, iat = seconds(), members = team.map(address => ({ id: `person-${randomUUID()}`, email: address, name: address.split('@')[0], role: 'member', invite: 1 }))
  const settings = await signJws(signer.privateKey, signer.kid, 'rer-business-settings+jwt', { v: 1, iss: signer.issuer, aud: a.origin, sub: signer.installationId, business, email, owner_id: sub,
    jti: randomUUID(), iat, exp: iat + 300, rev: 1, values: {}, logo: null, team: members.length ? members : null })
  const paired = await a.post('/api/rer/business-settings', { settings })
  if (!paired.ok) throw new Error(`Business pairing refused: HTTP ${paired.status} ${await paired.text()}`)
  const base = { signer, origin: a.origin, business, revision: 0, seq: 0, person: { sub, email }, agentId: `company-agent-${randomUUID().slice(0, 8)}`, surface, consent: randomUUID() }
  const { policy } = await policyEnvelope(base, autonomousPolicy())
  const adopted = await a.post('/api/rer/agent-policy', { policy })
  if (!adopted.ok) throw new Error(`Policy adoption refused: HTTP ${adopted.status} ${await adopted.text()}`)
  let id = 0
  const rpc = async (token, method, params) => {
    const response = await a.post('/mcp', { jsonrpc: '2.0', id: ++id, method, params }, '', {
      accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18', authorization: `Bearer ${token}` })
    const body = await response.json()
    if (body.error) return { isError: true, status: response.status, error: body.error.data?.code ?? body.error.message }
    const result = body.result
    if (method === 'tools/list') return { cacheScope: result.cacheScope, names: result.tools.map(t => t.name).sort() }
    const approval = result._meta?.['com.runeditrun/approval'] ?? result._meta?.['com.runeditrun/error']?.approval
    if (approval) return { pending: approval.id }
    return result.isError ? { isError: true, error: result._meta?.['com.runeditrun/error']?.code ?? result.content?.[0]?.text, result } : result.structuredContent
  }
  const door = (person, agentId) => {
    const issue = async claims => {
      const token = await accessToken({ ...base, person, agentId }, claims)
      const call = (name, args) => rpc(token, 'tools/call', { name, arguments: args })
      call.list = () => rpc(token, 'tools/list', {})
      return call
    }
    const call = async (name, args, claims) => (await issue(claims))(name, args)
    call.issue = issue // Reuse exactly one bearer across changes to native access.
    return call
  }
  const call = door({ sub, email }, base.agentId)
  call.as = address => door({ sub: members.find(member => member.email === address).id, email: address }, `company-agent-${randomUUID().slice(0, 8)}`)
  let revision = 1
  call.policy = async (document, options = {}) => {
    const { policy } = await policyEnvelope(base, document, { revision: ++revision, seq: revision, ...options })
    const r = await a.post('/api/rer/agent-policy', { policy })
    if (!r.ok) throw new Error('Policy refused: ' + r.status)
  }
  call.revoke = () => call.policy(autonomousPolicy(), { revoked: { agents: [], consents: [base.consent] } })
  call.retire = async ({ jti, exp }) => {
    const iat = seconds()
    const revocation = await signJws(signer.privateKey, signer.kid, 'rer-agent-access-revocation+jwt', {
      iss: signer.issuer, aud: a.origin, installation_id: signer.installationId, business, token_id: jti, token_exp: exp, iat, exp: iat + 300 })
    const r = await a.post('/api/rer/agent-access/revoke', { revocation })
    if (!r.ok) throw new Error('Token retirement refused: ' + r.status)
  }
  call.stop = async () => {
    const iat = seconds()
    const detached = await signJws(signer.privateKey, signer.kid, 'rer-business-settings+jwt', {
      v: 1, iss: signer.issuer, aud: a.origin, sub: signer.installationId, business, email, owner_id: sub,
      jti: randomUUID(), iat, exp: iat + 300, rev: 2, values: {}, logo: null, team: null, detached: true })
    const r = await a.post('/api/rer/business-settings', { settings: detached })
    if (!r.ok) throw new Error('Stop refused: ' + r.status)
  }
  return call
}
