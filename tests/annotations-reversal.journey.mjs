import test from 'node:test'
import assert from 'node:assert/strict'
import { installation } from './harness.mjs'
import { businessRing, companyAgent } from './agent-door/business.mjs'
import { decide, ownerRead, policy } from './agent-door/decisions.mjs'
import { autonomousPolicy } from '../src/modules/agent-door/conformance/crypto.mjs'

test('0.1.39 → candidate → retained 0.1.39 → candidate preserves one launch and the original decisions', async t => {
  const parent = process.env.VANE_39_DIST
  assert.ok(parent, 'Supply the unchanged 0.1.39 build in VANE_39_DIST')
  const ring = await businessRing(), app = await installation({ vars: ring.vars })
  t.after(() => app.close())
  const from = '2026-03-07', to = '2026-03-10', day = '2026-03-08'
  await app.switchBuild(parent)
  await app.clock(Date.parse(from + 'T12:00Z'))
  const site_id = await app.addSite({ paths: [], timeZone: 'America/New_York', funnels: 'join=/ > /start' })
  const company = await companyAgent(app, ring)
  const previous = await company.connect({ scope: 'vane:read vane:repair vane:search vane:rollup vane:goals vane:funnels' })
  const list = 'vane.annotations.list', save = 'vane.annotations.save', scope = 'vane:read vane:annotations'
  const names = async client => (await client.rpc('tools/list')).tools.map(tool => tool.name)
  const original = await names(previous)
  assert.ok(!original.includes(list) && !original.includes(save))
  const claim = { jti: crypto.randomUUID(), exp: Math.floor(Date.now()/1000) + 300 }
  const retired = await company.connect({ scope, ...claim })
  await company.retire(claim)
  const consent = crypto.randomUUID(), withdrawn = await company.connect({ scope, consent })
  const revoked = { agents: [], consents: [consent] }
  const range = { site_id, from, to }
  const funnel = () => previous.call('vane.stats.query', { ...range, dimension: 'funnel' })
  const collect = async when => {
    for (const [i, path] of ['/', '/start'].entries()) {
      await app.clock(Date.parse(when) + i * 1000)
      assert.equal((await app.collect(app.event(site_id, { path }))).status, 202)
    }
  }
  await collect('2026-03-08T05:00Z')
  const switchTo = async dist => {
    await company.policy(autonomousPolicy(), { paused: true, revoked })
    await app.switchBuild(dist)
    await app.clock(Date.parse(to + 'T12:00Z'))
    assert.deepEqual(await names(previous), [])
    await company.policy(autonomousPolicy(), { revoked })
    assert.deepEqual(await names(previous), original)
    for (const client of [retired, withdrawn]) assert.equal((await client.rpc('tools/list')).status, 401)
  }
  const native = async () => (await ownerRead(app, '/api/vane/summary?siteId=' + site_id + '&from=' + from + '&to=' + to)).annotations
  assert.deepEqual(await native(), [])
  await switchTo('dist')
  const manager = await company.connect({ scope })
  const inspect = () => manager.call(list, range)
  const { origin, site_version, history_version } = await inspect()
  const request = { site_id, origin, site_version, history_version, day, mode: 'create', text: 'Launch timing', idempotency_key: crypto.randomUUID() }
  assert.equal((await previous.call(list, range)).error, 'insufficient_scope')
  assert.equal((await previous.call(save, request)).error, 'insufficient_scope')
  await company.policy(policy('approval','live'), { revoked })
  const pending = await manager.call(save, request)
  assert.equal((await decide(app, pending.pending)).state, 'executed')
  const saved = await manager.call(save, request)
  assert.ok(saved.annotation_id, saved.error)
  await company.policy(policy('review'), { revoked })
  const snapshot = await inspect(), annotations = await native()
  assert.equal(annotations.length, 1)
  assert.equal(annotations[0].id, saved.annotation_id)
  const history = async () => {
    const { reviews } = await ownerRead(app, '/agents/api/reviews')
    const { approvals } = await ownerRead(app, '/agents/api/approvals')
    assert.deepEqual([reviews.length, approvals.length], [1,1])
    return [reviews[0].id, approvals[0].decision_id, (await ownerRead(app, '/api/vane/audit')).filter(r => r.action === 'agent.annotation.create')]
  }
  const before = await history()
  const counts = async () => (await funnel()).funnels[0].steps.map(s => s.count)
  await switchTo(parent)
  assert.equal((await inspect()).error, 'tool_not_found')
  assert.equal((await manager.call(save, request)).error, 'tool_not_found')
  assert.deepEqual(await native(), annotations)
  assert.deepEqual(await history(), before)
  assert.deepEqual(await counts(), [1,1])
  await collect('2026-03-09T05:00Z')
  await switchTo('dist')
  assert.deepEqual(await counts(), [2,2])
  assert.deepEqual(await inspect(), snapshot)
  assert.deepEqual(await manager.call(save, request), saved)
  assert.deepEqual(await native(), annotations)
  assert.deepEqual(await history(), before)
  assert.deepEqual(app.egress, [])
})
