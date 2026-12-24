import test from 'node:test'
import { exactLimits } from './agent-door/policy-input.mjs'
import assert from 'node:assert/strict'
import { installation } from './harness.mjs'
import { businessRing, companyAgent } from './agent-door/business.mjs'
import { approvalId, decide, decision, policy, receipt, withheld } from './agent-door/decisions.mjs'
import { autonomousPolicy, policyEnvelope } from '../src/modules/agent-door/conformance/crypto.mjs'

const read = 'vane:read'
const identity = () => ({ jti: crypto.randomUUID(), exp: Math.floor(Date.now()/1000) + 240 })
const sites = 'vane.sites.list'
const invoke = (client, name, args = {}, requestState) => client.exchange('tools/call', { name, arguments: args, requestState })

async function populated(t) {
  const ring = await businessRing(), app = await installation({ vars: ring.vars })
  t.after(() => app.close())
  const from = '2026-03-02', to = '2026-03-03'
  await app.clock(Date.parse(from + 'T12:00Z'))
  const site_id = await app.addSite({ name: 'Private branch' })
  assert.equal((await app.collect(app.event(site_id))).status, 202)
  await app.clock(Date.parse(to + 'T12:00Z'))
  return { app, ring, site_id, from, to }
}

test('Only matching signed settings and policy admit the installed Business, including after a retained mismatch', async t => {
  const { app, ring, site_id } = await populated(t)
  const { signer } = ring
  const wrong = async () => {
    const { policy } = await policyEnvelope({ signer, origin: app.origin, business: 'other', revision: 0, seq: 0 }, autonomousPolicy())
    assert.equal((await app.post('/api/rer/agent-policy', { policy })).status, 409)
    assert.equal(await app.inspectDb.prepare('SELECT envelope FROM agent_door_state WHERE id=1').first('envelope'), null)
  }
  await wrong()
  const company = await companyAgent(app, ring, { beforePolicy: wrong })
  const client = await company.connect({ scope: read })
  const visible = async () => assert.equal((await client.call(sites, {})).sites[0].id, site_id)
  await visible()
  // Simulate the wrong installation being configured against retained D1.
  // Both settings deliveries go through signature validation. Never edit a head.
  const installationId = crypto.randomUUID()
  await app.restart({ installationId })
  await company.settings(installationId)
  await app.restart({ installationId: signer.installationId })
  await withheld(invoke(client, sites), 'unauthenticated', site_id, 'Private branch')
  assert.equal((await client.rpc('tools/list')).status, 401)
  await assert.rejects(company.policy(autonomousPolicy()), /409/)
  const native = await app.request('/api/vane/sites', { headers: { cookie: app.owner } })
  assert.equal((await native.json())[0].id, site_id)
  await withheld(invoke(client, 'vane.growth.brief', { site_id, to: '2026-03-03', idempotency_key: crypto.randomUUID() }),
    'unauthenticated', 'opportunities')
  assert.equal(await app.inspectDb.prepare('SELECT count(*) n FROM vane_agent_work').first('n'), 0)
  await company.settings()
  await company.policy(autonomousPolicy())
  await visible()
  await exactLimits(t, app, signer)
  await withheld(invoke(client, sites), 'policy_blocked', site_id, 'Private branch')
  assert.deepEqual(app.egress, [])
})

test('Somebody removed and let in again gets no earlier agent back; the owner’s agent and a newly connected one work', async t => {
  const { app, ring, site_id } = await populated(t), email = 'member@example.test', cookie = await app.invite(email, 'member')
  const { id } = (await app.dump()).oa_operators.find(row => row.email === email), viewer = { operatorId: id, role: 'viewer', scope: 'chosen', ['site_' + site_id]: 'on' }
  assert.equal((await app.form({ operation: 'team.grant', ...viewer }, app.owner)).status, 303)
  const company = await companyAgent(app, ring, { team: [email] }), owners = await company.connect({ scope: read }), earlier = company.as(email), client = await earlier.connect({ scope: read })
  const opens = async who => (await who.call(sites, {})).sites?.map(site => site.id) ?? 'refused'
  for (const who of [owners, client]) assert.deepEqual(await opens(who), [site_id])

  assert.equal((await app.form({ operation: 'team.remove', operatorId: id }, app.owner)).status, 303)
  assert.equal(await opens(client), 'refused')
  assert.equal((await app.form({ operation: 'team.readmit', ...viewer }, app.owner)).status, 303)
  assert.equal((await app.request('/api/vane/sites', { headers: { cookie } })).status, 401, 'the old session stays ended')
  // Neither the credential from before nor a new one for the same agent.
  for (const who of [client, await earlier.connect({ scope: read })]) assert.equal(await opens(who), 'refused')
  assert.deepEqual(await opens(owners), [site_id])
  assert.deepEqual(await opens(await company.as(email).connect({ scope: read })), [site_id], 'another agent of theirs, with the site chosen now')
})

test('A public crawl loses authority in flight, including either side of an approved reread', async t => {
  const { app, ring, site_id, from, to } = await populated(t)
  const company = await companyAgent(app, ring)
  const origin = 'https://fern.example', name = 'vane.tracking.diagnose'
  const args = { site_id, from, to, page_limit: 2 }
  let during, pages = 0
  app.fixtureSites[origin] = async request => {
    const path = new URL(request.url).pathname
    if (path === '/robots.txt') return new Response('User-agent: *')
    if (path === '/sitemap.xml') return new Response(`<urlset><url><loc>${origin}/</loc></url><url><loc>${origin}/next</loc></url></urlset>`)
    pages++
    const change = during
    during = undefined
    await change?.()
    return new Response('<main>Only the synthetic network edge</main>')
  }
  const connect = claims => company.connect({ scope: read, ...claims })
  const send = (client, state) => invoke(client, name, args, state)
  const visible = async (client, state) => {
    const { body: { result } } = await send(client, state)
    assert.equal(result.structuredContent?.pageviews.count, 1)
    assert.equal(result.structuredContent.inspectedPages, 2)
    return result._meta[receipt]
  }
  const interrupted = async (client, state, change, code) => {
    const before = pages
    let changed = false
    during = async () => { await change(); changed = true }
    await withheld(send(client, state), code, site_id, 'pageviews', 'inspectedPages', 'measure', origin)
    assert.ok(changed)
    assert.equal(pages, before + 1, 'no further page after withdrawal')
  }
  const original = identity(), polling = identity()
  const first = await connect(original), poller = await connect(polling), fresh = await connect()
  await visible(first)
  await company.policy(policy('approval'))
  const deciding = identity()
  const interruptedHold = await withheld(send(await connect(deciding)), 'approval_required', site_id, 'pageviews')
  during = () => company.retire(deciding)
  const refused = await decide(app, approvalId(interruptedHold))
  assert.equal(refused.state, 'refused')
  assert.equal(refused.code, 'approval_authority_lost')
  await withheld(send(fresh, interruptedHold.requestState), 'approval_authority_lost', 'pageviews')
  const held = await withheld(send(first), 'approval_required', site_id, 'pageviews')
  assert.equal((await decide(app, approvalId(held))).state, 'executed')
  const state = held.requestState
  const approved = await visible(poller, state)
  assert.equal(approved.decision.id, held._meta[decision].id)
  await interrupted(poller, state, () => company.retire(polling), 'unauthenticated')
  assert.deepEqual(await visible(fresh, state), approved)
  await interrupted(fresh, state, () => company.retire(original), 'approval_authority_lost')
  await withheld(send(fresh, state), 'approval_authority_lost', 'pageviews')
  await company.policy(autonomousPolicy())
  const pause = async paused => assert.equal((await app.post('/agents/api/pause', { paused }, app.owner)).status, 200)
  await interrupted(fresh, undefined, () => pause(true), 'agents_paused')
  await pause(false)
  await interrupted(fresh, undefined, company.revoke, 'consent_revoked')
  await withheld(send(fresh), 'unauthenticated', 'pageviews')
  const renewed = await connect({ consent: crypto.randomUUID() })
  await visible(renewed)
  await interrupted(renewed, undefined, company.stop, 'sponsor_unavailable')
  await withheld(send(renewed), 'unauthenticated', 'pageviews')
  assert.ok(app.egress.every(url => new URL(url).origin === origin))
})

test('Losing one selected site during diagnosis withholds it even with the same role and scopes elsewhere', async t => {
  const { app, ring, site_id, from, to } = await populated(t)
  const other = await app.addSite({ origin: 'https://other.example' })
  const email = 'admin@example.test'
  await app.inspectDb.prepare("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES('reader',?,'Reader','admin','active',1)").bind(email).run()
  const select = async id => assert.equal((await app.form({ operation: 'team.grant', operatorId: 'reader',
    role: 'admin', scope: 'selected', ['site_' + id]: 'on' }, app.owner)).status, 303)
  await select(site_id)
  const company = await companyAgent(app, ring, { team: [email] })
  const client = await company.as(email).connect({ scope: read })
  const visible = async () => (await client.call(sites, {})).sites.map(site => site.id)
  assert.deepEqual(await visible(), [site_id])
  app.fixtureSites['https://fern.example'] = async request => {
    if (request.url.endsWith('robots.txt')) return new Response('User-agent: *')
    if (request.url.endsWith('sitemap.xml')) return new Response('<urlset><url><loc>https://fern.example/</loc></url></urlset>')
    await select(other)
    return new Response('<p>Private branch</p>')
  }
  const args = { site_id, from, to, page_limit: 1 }
  await withheld(invoke(client, 'vane.tracking.diagnose', args), 'insufficient_scope', site_id, 'pageviews', 'Private branch')
  assert.deepEqual(await visible(), [other])
  await withheld(invoke(client, 'vane.tracking.diagnose', args), 'forbidden', 'pageviews')
  await withheld(invoke(client, 'vane.tracking.capture', { ...args, idempotency_key: crypto.randomUUID() }), 'insufficient_scope', 'pageviews')
  assert.equal(await app.inspectDb.prepare('SELECT count(*) n FROM vane_instrumentation_runs').first('n'), 0)
})

test('A saved week is a read even with a key. Only the actual creation keeps its effect receipt', async t => {
  const { app, ring, site_id, to } = await populated(t)
  const company = await companyAgent(app, ring), original = identity()
  const scope = 'vane:read vane:goals'
  const client = await company.connect({ scope, ...original }), next = await company.connect({ scope })
  const name = 'vane.growth.brief'
  const send = (who, args, state) => invoke(who, name, args, state)
  const create = { site_id, to, idempotency_key: crypto.randomUUID() }
  const lookup = { ...create, idempotency_key: crypto.randomUUID() }
  await company.policy(policy('approval'))
  const approved = async args => {
    const result = await withheld(send(client, args), 'approval_required', site_id, 'opportunities')
    assert.equal((await decide(app, approvalId(result))).state, 'executed')
    return result
  }
  const write = await approved(create)
  const saved = (await send(client, create)).body.result
  assert.equal(saved._meta[receipt].decision.id, write._meta[decision].id)
  const held = await approved(lookup)
  const result = (await send(next, lookup, held.requestState)).body.result
  assert.equal(result.structuredContent.id, saved.structuredContent.id)
  assert.equal(result._meta[receipt].decision.id, held._meta[decision].id)
  const narrow = await company.connect({ scope: read })
  await withheld(send(narrow, lookup), 'insufficient_scope', 'opportunities')
  // A later bearer with a consent of its own collects the same request.
  const again = (await send(await company.connect({ scope, consent: crypto.randomUUID() }), lookup)).body.result
  assert.deepEqual(again._meta[receipt], result._meta[receipt])
  await company.retire(original)
  await app.restart()
  await withheld(send(next, lookup), 'approval_authority_lost', 'opportunities', saved.structuredContent.id)
  assert.deepEqual((await send(next, create)).body.result._meta[receipt], saved._meta[receipt])
  assert.equal(await app.inspectDb.prepare("SELECT count(*) n FROM vane_agent_work WHERE kind='brief'").first('n'), 1)
  assert.equal(await app.inspectDb.prepare('SELECT count(*) n FROM agent_door_usage').first('n'), 2)
})

test('Loss after the real D1 audit replaces the entire outgoing approved read and corrects its audit', async t => {
  let onAudit
  const ring = await businessRing()
  const app = await installation({ vars: ring.vars, afterAudit: async () => {
    const change = onAudit
    onAudit = undefined
    await change?.()
  } })
  t.after(() => app.close())
  const site_id = await app.addSite({ name: 'Withheld at return' })
  const company = await companyAgent(app, ring), claims = identity()
  const stored = identity()
  const first = await company.connect({ scope: read, ...stored }), poll = await company.connect({ scope: read, ...claims })
  await company.policy(policy('approval'))
  const held = await withheld(invoke(first, sites), 'approval_required', site_id)
  assert.equal((await decide(app, approvalId(held))).state, 'executed')
  const again = client => invoke(client, sites, {}, held.requestState)
  const original = (await again(first)).body.result._meta[receipt]
  const last = async () => JSON.parse(await app.inspectDb.prepare('SELECT row FROM agent_door_audit ORDER BY rowid DESC LIMIT 1').first('row'))
  let observed
  onAudit = async () => {
    observed = await last()
    await company.retire(claims)
  }
  await withheld(again(poll), 'unauthenticated', site_id, 'Withheld at return', original.id, 'measure')
  assert.equal(observed.outcome, 'replayed')
  const corrected = await last()
  assert.equal(corrected.id, observed.id)
  assert.equal(corrected.outcome, 'refused')
  assert.equal(corrected.code, 'unauthenticated')
  assert.deepEqual((await again(first)).body.result._meta[receipt], original)
  const replacement = await company.connect({ scope: read })
  onAudit = () => company.retire(stored)
  await withheld(again(replacement), 'approval_authority_lost', site_id, 'Withheld at return', original.id, 'measure')
  assert.equal((await last()).code, 'approval_authority_lost')
  await withheld(again(replacement), 'approval_authority_lost', site_id)
})

test('At the daily cap only the proven mutation can return its receipt without another allowance', async t => {
  const { app, ring, site_id, to } = await populated(t)
  const company = await companyAgent(app, ring), client = await company.connect({ scope: read })
  const capped = policy('approval')
  capped.rules = [
    { ...capped.rules[1], seed: 'vane', max_per_day: 2 },
    { id: 'otherwise', class: '*', do: 'blocked' },
  ]
  await company.policy(capped)
  const save = 'vane.growth.brief', args = { site_id, to, idempotency_key: crypto.randomUUID() }
  const approve = async (name, input) => {
    const pending = await withheld(invoke(client, name, input), 'approval_required', site_id)
    assert.equal((await decide(app, approvalId(pending))).state, 'executed')
    return pending
  }
  const held = await approve(sites, {})
  const change = await approve(save, args)
  const collect = async () => (await invoke(client, save, args)).body.result._meta[receipt]
  const proof = await collect()
  assert.equal(proof.approval_id, approvalId(change))
  assert.deepEqual(await collect(), proof)
  await withheld(invoke(client, sites, {}, held.requestState), 'policy_blocked', site_id)
  await withheld(invoke(client, save, { ...args, idempotency_key: crypto.randomUUID() }), 'policy_blocked', site_id)
  assert.equal(await app.inspectDb.prepare('SELECT count(*) n FROM agent_door_usage').first('n'), 2)
})
