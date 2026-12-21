import test from 'node:test'
import assert from 'node:assert/strict'
import { installation } from './harness.mjs'
import { businessRing, companyAgent } from './agent-door/business.mjs'
import { decide, ownerRead, policy } from './agent-door/decisions.mjs'
import { autonomousPolicy } from '../src/modules/agent-door/conformance/crypto.mjs'

test('0.1.38 → candidate → 0.1.38 → candidate keeps one installation, history, enforcement and original approvals', async t => {
  const parent = process.env.VANE_38_DIST
  assert.ok(parent, 'Supply the untouched 0.1.38 build in VANE_38_DIST')
  const ring = await businessRing(), app = await installation({ vars: ring.vars })
  t.after(() => app.close())
  await app.switchBuild(parent)
  const at = date => app.clock(Date.parse(date))
  await at('2026-03-01T01:00Z')
  const site_id = await app.addSite({ paths: [], funnels: 'old=/ > goal:signup' })
  const company = await companyAgent(app, ring)
  const previous = await company.connect({ scope: 'vane:read vane:goals vane:repair vane:rollup vane:search' })
  const scope = 'vane:read vane:funnels', list = 'vane.funnels.list', save = 'vane.funnels.save'
  const manager = await company.connect({ scope })
  const names = async client => (await client.rpc('tools/list')).tools.map(t => t.name)
  const original = await names(previous)
  const inspect = () => manager.call(list, { site_id })
  const start = await previous.call('vane.goals.list', { site_id })
  const { origin, site_version } = start
  const goal = { site_id, origin, site_version, mode: 'create', goal: 'join', rule: { kind: 'page', path: '/done' }, idempotency_key: crypto.randomUUID() }
  const goalReceipt = await previous.call('vane.goals.save', goal)
  assert.ok(goalReceipt.proposal_id)
  const visit = async day => {
    for (const [index, path] of ['/','/start','/done'].entries()) {
      await at(day + 'T12:0' + index + 'Z')
      assert.equal((await app.collect(app.event(site_id, { path }))).status, 202)
    }
  }
  await visit('2026-03-02')
  const stats = () => previous.call('vane.stats.query', { site_id, dimension: 'funnel', from: '2026-03-02', to: '2026-03-06' })
  assert.deepEqual((await stats()).funnels.map(f => f.name), ['old'])
  assert.equal((await inspect()).error, 'tool_not_found')
  const claims = { jti: crypto.randomUUID(), exp: Math.floor(Date.now()/1000) + 300 }
  const retired = await company.connect({ scope, ...claims })
  await company.retire(claims)
  const consent = crypto.randomUUID(), withdrawn = await company.connect({ scope, consent })
  const revoked = { agents: [], consents: [consent] }
  const switchTo = async (dist, date) => {
    await company.policy(autonomousPolicy(), { paused: true, revoked })
    await app.switchBuild(dist)
    await at(date)
    assert.deepEqual(await names(previous), [])
    await company.policy(autonomousPolicy(), { revoked })
    assert.deepEqual(await names(previous), original)
    assert.deepEqual(await previous.call('vane.goals.save', goal), goalReceipt)
    for (const client of [retired, withdrawn]) assert.equal((await client.rpc('tools/list')).status, 401)
  }
  await switchTo('dist', '2026-03-03T12:00Z')
  const request = { site_id, origin, site_version: goalReceipt.site_version, name: 'signup', mode: 'create',
    unit: 'visits', steps: ['/','/start','goal:join'], idempotency_key: crypto.randomUUID() }
  assert.equal((await previous.call(save, request)).error, 'insufficient_scope')
  await company.policy(policy('approval', 'live'), { revoked })
  const held = await manager.call(save, request)
  assert.equal((await decide(app, held.pending)).state, 'executed')
  const saved = await manager.call(save, request)
  assert.ok(saved.proposal_id)
  await company.policy(policy('review'), { revoked })
  const snapshot = await inspect()
  assert.equal(snapshot.site_version, goalReceipt.site_version + 1)
  const history = async () => {
    const proposals = await ownerRead(app, '/api/vane/proposals')
    const { reviews } = await ownerRead(app, '/agents/api/reviews')
    const { approvals } = await ownerRead(app, '/agents/api/approvals')
    assert.deepEqual([proposals.length, reviews.length, approvals.length], [3,2,1])
    return { proposals, reviews: reviews.map(r => [r.id, r.tool, r.state]), decision: approvals[0].decision_id }
  }
  const counts = async () => (await stats()).funnels.find(f => f.name === 'signup').steps.map(s => s.count)
  assert.deepEqual(await counts(), [1,1,1])
  const before = await history()
  await switchTo(parent, '2026-03-04T11:00Z')
  assert.equal((await inspect()).error, 'tool_not_found')
  assert.equal((await manager.call(save, request)).error, 'tool_not_found')
  assert.deepEqual(await history(), before)
  assert.deepEqual(await counts(), [1,1,1])
  await visit('2026-03-04')
  assert.deepEqual(await counts(), [2,2,2])
  await switchTo('dist', '2026-03-07T12:00Z')
  assert.deepEqual(await counts(), [2,2,2])
  assert.deepEqual(await inspect(), snapshot)
  assert.deepEqual(await manager.call(save, request), saved)
  assert.deepEqual(await history(), before)
  assert.deepEqual(app.egress, [])
})
