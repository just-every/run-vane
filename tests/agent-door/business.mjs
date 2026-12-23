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
export async function companyAgent(a, { signer }, { email = 'owner@example.test', business = 'synthetic-business', team = [], beforePolicy, signIn = true } = {}) {
  const sub = `person-${randomUUID()}`, iat = seconds(), members = team.map(address => ({ id: `person-${randomUUID()}`, email: address, name: address.split('@')[0], role: 'member', invite: 1 }))
  const settings = await signJws(signer.privateKey, signer.kid, 'rer-business-settings+jwt', { v: 1, iss: signer.issuer, aud: a.origin, sub: signer.installationId, business, email, owner_id: sub,
    jti: randomUUID(), iat, exp: iat + 300, rev: 1, values: {}, logo: null, team: members.length ? members : null })
  const paired = await a.post('/api/rer/business-settings', { settings })
  if (!paired.ok) throw new Error(`Business pairing refused: HTTP ${paired.status} ${await paired.text()}`)
  const base = { signer, origin: a.origin, business, revision: 0, seq: 0, person: { sub, email }, agentId: `company-agent-${randomUUID().slice(0, 8)}`, surface, consent: randomUUID() }
  await beforePolicy?.()
  const { policy } = await policyEnvelope(base, autonomousPolicy())
  const adopted = await a.post('/api/rer/agent-policy', { policy })
  if (!adopted.ok) throw new Error(`Policy adoption refused: HTTP ${adopted.status} ${await adopted.text()}`)
  // The owner's first session came from the setup token, which shows only that somebody holds the deployment. It reads. Beside a
  // Business a person answers from a session that shows it is them, here one from a mailed link.
  // That link is this fixture's own: a test that counts mail or requests to the outside starts from what it had.
  if (signIn) {
    const sent = [a.sentMail, a.egress].map(list => [list, list.length])
    await a.signIn()
    for (const [list, length] of sent) list.length = length
  }
  let id = 0
  // An agent acts for one sponsor: each person's agent is its own.
  const door = (person, agentId) => {
    // Reuse one signed credential across discovery, calls and native role changes.
    const connect = async (claims = {}) => {
      const bearer = await accessToken({ ...base, person, agentId }, claims)
      const exchange = async (method, params = {}, version = '2025-06-18') => {
        const modern = version === '2026-07-28'
        if (modern) params = { ...params, _meta: { 'io.modelcontextprotocol/protocolVersion': version } }
        const response = await a.request('/mcp', { method: 'POST', headers: { origin: a.origin, accept: 'application/json, text/event-stream', 'content-type': 'application/json',
          'mcp-protocol-version': version, ...(modern ? { 'mcp-method': method, 'mcp-name': params.name } : {}), authorization: `Bearer ${bearer}` }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) })
        return { status: response.status, body: await response.json() }
      }
      const rpc = async (method, params) => {
        const { status, body } = await exchange(method, params)
        if (body.error) return { isError: true, status, error: body.error.data?.code ?? body.error.message }
        return body.result
      }
      const call = async (name, args) => {
        const result = await rpc('tools/call', { name, arguments: args })
        if (result.status) return result
        const approval = result._meta?.['com.runeditrun/approval'] ?? result._meta?.['com.runeditrun/error']?.approval
        if (approval) return { pending: approval.id }
        return result.isError ? { isError: true, error: result._meta?.['com.runeditrun/error']?.code ?? result.content?.[0]?.text, result } : result.structuredContent
      }
      return { rpc, call, exchange }
    }
    const call = async (name, args, claims) => (await connect(claims)).call(name, args)
    const issue = async claims => {
      const { call, rpc } = await connect(claims)
      call.list = async () => {
        const result = await rpc('tools/list')
        if (result.status) return result
        return { cacheScope: result.cacheScope, names: result.tools.map(t => t.name).sort() }
      }
      return call
    }
    return Object.assign(call, { connect, issue, agentId })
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
  // What the Business does with a held call: it takes the ids the agent passed on and reads the request here with a signed pull.
  call.today = async (request, claims = {}) => {
    const iat = seconds()
    const pull = await signJws(signer.privateKey, signer.kid, 'rer-native-approval-read+jwt', { v: 1, iss: signer.issuer, aud: a.origin, sub: signer.installationId,
      business, owner: sub, manager: request.actor, approval: request.id, decision: request.decision, jti: randomUUID(), iat, exp: iat + 60, ...claims })
    const r = await a.request('/api/rer/native-approval-read', { method: 'POST', headers: { 'content-type': 'application/json', 'Rer-Business-Today': 'v1',
      'Rer-Native-Approval-Owner-Authority': 'v1', 'Rer-Native-Approval-Policy-Change': 'v1' }, body: JSON.stringify({ pull }) })
    return { status: r.status, ...r.ok ? await r.json() : {} }
  }
  let settingsRevision = 1
  call.settings = async (installationId = signer.installationId, stop = false) => {
    const iat = seconds()
    const update = await signJws(signer.privateKey, signer.kid, 'rer-business-settings+jwt', {
      v: 1, iss: signer.issuer, aud: a.origin, sub: installationId, business, email, owner_id: sub,
      jti: randomUUID(), iat, exp: iat + 300, rev: ++settingsRevision, values: {}, logo: null, team: null, ...(stop ? { detached: true } : {}) })
    const r = await a.post('/api/rer/business-settings', { settings: update })
    if (!r.ok) throw new Error('Settings refused: ' + r.status)
  }
  call.stop = () => call.settings(signer.installationId, true)
  return call
}
