import { createHash } from 'node:crypto'
import test from 'node:test'
import assert from 'node:assert/strict'
import { installation } from './harness.mjs'
import { businessRing, companyAgent } from './agent-door/business.mjs'
import { autonomousPolicy } from '../src/modules/agent-door/conformance/crypto.mjs'

const scope = 'vane:read vane:goals'
const list = 'vane.goals.list', save = 'vane.goals.save'
const tools = async client => (await client.rpc('tools/list')).tools.filter(t => t.name.startsWith('vane.goals.'))
const policy = rule => ({ ...autonomousPolicy(), rules: [...autonomousPolicy().rules, { id: 'goals', class: 'live', ...rule }], reviewers: ['role:owner'] })
const hold = policy({ do: 'approval', approver: ['role:owner'], wait: 'PT1H' })

async function setup(t) {
  const ring = await businessRing(), app = await installation({ vars: ring.vars })
  t.after(() => app.close())
  const site_id = await app.addSite(), other = await app.addSite({ origin: 'https://other.example' })
  // Synthetic native sponsor with no invitation or outbound delivery.
  const email = 'analyst@example.test', db = app.inspectDb
  await db.prepare("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES('analyst',?,'Analyst','member','active',1)").bind(email).run()
  const grant = async (role, id) => assert.equal((await app.form({ operation: 'team.grant', operatorId: 'analyst', role,
    scope: 'selected', ['site_' + id]: 'on' }, app.owner)).status, 303)
  await grant('analyst', site_id)
  const company = await companyAgent(app, ring, { team: [email] })
  const client = await company.connect({ scope }), analyst = await company.as(email).connect({ scope })
  const owner = async path => (await app.request(path, { headers: { cookie: app.owner } })).json()
  const snapshot = await client.call(list, { site_id })
  const args = () => ({ site_id, origin: snapshot.origin, site_version: snapshot.site_version, goal: 'read',
    mode: 'create', rule: { kind: 'scroll', path: '/', depth: 75 }, idempotency_key: crypto.randomUUID() })
  const count = async () => (await owner('/api/vane/proposals')).filter(p => p.command === 'site.configure').length
  const approve = async ({ pending }) => {
    assert.ok(pending)
    const path = '/agents/api/approvals/' + pending
    const { approval } = await owner(path)
    const response = await app.post(path + '/approve', { revision: approval.revision, summary_sha256: approval.summary_sha256 }, app.owner)
    assert.equal(response.status, 200)
    return (await response.json()).approval
  }
  return { app, company, owner, client, analyst, grant, site_id, other, args, count, approve }
}

test('Discovery and execution require paired goal delegation on the exact resource and current site', async t => {
  const { app, company, client, analyst, grant, site_id, other, args, count, approve } = await setup(t)
  for (const value of ['vane:read', 'vane:goals', 'vane:read vane:repair vane:search vane:rollup', 'vane:read * vane:*']) {
    const limited = await company.connect({ scope: value })
    assert.deepEqual(await tools(limited), [])
    assert.equal((await limited.call(save, args())).error, 'insufficient_scope')
    assert.equal((await limited.call(list, { site_id })).error, 'insufficient_scope')
  }
  const wrong = await company.connect({ scope, aud: app.origin + '/api/v1/mcp' })
  assert.equal((await wrong.rpc('tools/list')).status, 401)
  assert.equal((await wrong.call(save, args())).status, 401)
  // Exercise the separate read-only MCP through a synthetic local Stats key.
  const form = await app.form({ operation: 'apikey.create', kind: 'stats', label: 'Local', ['site_' + site_id]: 'on' }, app.owner)
  const token = (await form.text()).match(/data-api-key>(vane_k_[0-9a-f]{64})</)[1]
  const stats = async (method, params) => (await app.post('/api/v1/mcp', { jsonrpc: '2.0', id: 1, method, params },
    '', { authorization: 'Bearer ' + token, accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' })).json()
  assert.match((await stats('initialize', { protocolVersion: '2025-06-18' })).result.instructions, /Read-only.*Business authorization/)
  assert.match((await client.rpc('initialize')).instructions, /vane:goals.*vane.goals.save/)
  const listed = (await stats('tools/list', {})).result.tools
  assert.deepEqual(listed.map(t => t.name), ['list_sites', 'query_stats'])
  assert.ok(listed.every(t => t.annotations.readOnlyHint))
  assert.equal((await stats('tools/call', { name: save, arguments: args() })).error.code, -32602)
  const discovered = await tools(client)
  assert.deepEqual(discovered.map(t => [t.name, t.annotations.readOnlyHint, t._meta['com.runeditrun/scope']]),
    [[list, true, 'vane:goals'], [save, false, 'vane:goals']])
  assert.ok(discovered[1].inputSchema.required.includes('idempotency_key'))
  assert.equal((await client.call('vane.tracking.capture', args())).error, 'insufficient_scope')
  assert.equal((await analyst.call(list, { site_id: other })).error, 'forbidden')
  assert.equal((await analyst.call(save, { ...args(), site_id: other })).error, 'forbidden')
  assert.equal((await analyst.call(save, args())).error, 'forbidden')
  await company.policy(hold)
  const denied = await analyst.call(save, args())
  await grant('viewer', site_id)
  assert.deepEqual(await tools(analyst), [])
  assert.equal((await approve(denied)).state, 'refused')
  await grant('analyst', site_id)
  const narrowed = await analyst.call(save, args())
  await grant('analyst', other)
  assert.equal((await approve(narrowed)).state, 'refused')
  assert.equal(await count(), 0)
  await grant('analyst', site_id)
  const request = args(), accepted = await analyst.call(save, request), stale = await analyst.call(save, args())
  await app.restart()
  assert.equal((await approve(accepted)).state, 'executed')
  assert.equal((await approve(stale)).state, 'refused')
  assert.ok((await analyst.call(save, request)).proposal_id)
  await grant('analyst', other)
  assert.equal((await analyst.call(save, request)).error, 'forbidden')
  assert.equal(await count(), 1)
  assert.deepEqual(app.egress, [])
})

test('Review, audit and enforcement survive fresh access and restart without another settings write', async t => {
  const { app, owner, company, client, args, count, site_id } = await setup(t)
  await company.policy(policy({ do: 'review' }))
  const request = args(), done = await client.call(save, request)
  assert.ok(done.proposal_id, done.error)
  assert.deepEqual(await client.call(save, request), done)
  const { reviews } = await owner('/agents/api/reviews')
  const hash = value => createHash('sha256').update(value).digest('hex')
  const { idempotency_key, ...selection } = request
  const fingerprint = hash(JSON.stringify([save, selection, null]))
  assert.equal(reviews.filter(r => r.tool === save && r.summary.items.some(i => i.includes(fingerprint))).length, 1)
  assert.ok(!JSON.stringify(reviews).includes(site_id))
  const applied = (await owner('/api/vane/proposals')).find(p => p.id === done.proposal_id)
  const payload = JSON.parse(applied.payload_json)
  assert.equal(payload.siteId, site_id)
  assert.deepEqual(payload.config.scrollGoals[request.goal], { path: request.rule.path, depth: request.rule.depth })
  const audit = await owner('/agents/api/audit')
  const actions = audit.rows.filter(r => r.tool === save && r.outcome === 'done')
  assert.equal(actions.length, 1)
  assert.deepEqual(actions[0].resource, { kind: 'site', id: 'sha256:' + hash(site_id) })
  assert.equal(actions[0].operation_id, payload.authority.operation)
  assert.equal(actions[0].classes[0].class, 'live')
  assert.ok(actions[0].scopes.includes('vane:goals'))
  assert.ok(audit.rows.some(r => r.replay_of === actions[0].id && r.outcome === 'replayed'))
  assert.equal(audit.differs_from_policy, 0)
  const now = Date.now()
  const load = app.event(site_id)
  assert.equal((await app.collect(load)).status, 202)
  await app.clock(now + 15000)
  const ping = await app.post('/api/vane/engage', { siteId: site_id, id: load.id, scroll: 80 }, '', { origin: request.origin })
  assert.equal(ping.status, 202)
  const date = ms => new Date(ms).toISOString().slice(0, 10)
  const report = await client.call('vane.stats.query', { site_id, goal: request.goal, from: date(now - 86400000), to: date(now + 2 * 86400000) })
  assert.deepEqual([report.value, report.definition.rule], [1, request.rule])
  const next = { ...args(), mode: 'replace', site_version: done.site_version, rule: { kind: 'page', path: '/' } }
  await company.policy(policy({ do: 'blocked' }))
  for (const a of [next, request]) assert.equal((await client.call(save, a)).error, 'policy_blocked')
  await company.policy(autonomousPolicy(), { paused: true })
  assert.deepEqual(await tools(client), [])
  for (const a of [next, request]) assert.equal((await client.call(save, a)).error, 'agents_paused')
  await company.policy(autonomousPolicy())
  const claims = { jti: crypto.randomUUID(), exp: Math.floor(Date.now()/1000) + 300 }
  const retired = await company.connect({ scope, ...claims })
  assert.deepEqual(await retired.call(save, request), done)
  await company.retire(claims)
  await app.restart()
  assert.equal((await retired.call(save, request)).status, 401)
  assert.deepEqual(await client.call(save, request), done)
  await company.revoke()
  for (const a of [next, request]) assert.equal((await client.call(save, a)).status, 401)
  assert.equal((await client.call(list, { site_id })).status, 401)
  const fresh = await company.connect({ scope, consent: crypto.randomUUID() })
  assert.equal((await fresh.call(list, { site_id })).site_version, done.site_version)
  await company.stop()
  await app.restart()
  assert.equal((await fresh.rpc('tools/list')).status, 401)
  for (const a of [next, request]) assert.equal((await fresh.call(save, a)).status, 401)
  assert.equal(await count(), 1)
  assert.deepEqual(app.egress, [])
})
