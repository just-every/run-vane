import test from 'node:test'
import assert from 'node:assert/strict'
import { installation } from './harness.mjs'
import { businessRing, companyAgent } from './agent-door/business.mjs'
import { autonomousPolicy } from '../src/modules/agent-door/conformance/crypto.mjs'

// Explicit rehearsal with both pinned builds and only one installation.
test('0.1.36 → candidate → 0.1.36 → candidate retains goal history, traffic, decisions and enforcement', async t => {
  const parent = process.env.VANE_36_DIST
  assert.ok(parent, 'Set VANE_36_DIST to the untouched parent build directory')
  const ring = await businessRing(), app = await installation({ vars: ring.vars })
  t.after(() => app.close())
  await app.switchBuild(parent)
  const at = when => app.clock(Date.parse(when))
  await at('2026-03-01T01:00Z')
  const site_id = await app.addSite({ paths: [], timeZone: 'Asia/Tokyo' })
  const company = await companyAgent(app, ring)
  const old = await company.connect({ scope: 'vane:read vane:rollup vane:repair vane:search' })
  const scope = 'vane:read vane:goals', save = 'vane.goals.save', list = 'vane.goals.list'
  const names = async client => (await client.rpc('tools/list')).tools.map(t => t.name)
  const initial = await names(old)
  const load = async (when, path) => {
    await at(when)
    assert.equal((await app.collect(app.event(site_id, { path }))).status, 202)
  }
  await load('2026-03-01T02:00Z', '/') // establish coverage before the first UTC comparison
  await load('2026-03-02T16:00Z', '/thanks')
  const owner = async path => (await app.request(path, { headers: { cookie: app.owner } })).json()
  const read = async (goal, from, to) => {
    const r = await old.call('vane.stats.query', { site_id, goal, from, to, filters: ['utm_campaign:is:launch'] })
    return [r.status, r.value, r.definition?.revision, r.definition?.rule.path]
  }
  const retired = { jti: crypto.randomUUID(), exp: Math.floor(Date.now()/1000) + 300 }
  const expired = await company.connect({ scope, ...retired })
  await company.retire(retired)
  const consent = crypto.randomUUID(), withdrawn = await company.connect({ scope, consent })
  const revoked = { agents: [], consents: [consent] }
  const switchTo = async (build, when) => {
    await company.policy(autonomousPolicy(), { paused: true, revoked })
    await app.switchBuild(build)
    await at(when)
    assert.deepEqual(await names(old), [])
    await company.policy(autonomousPolicy(), { revoked })
    assert.deepEqual(await names(old), initial)
    for (const client of [expired, withdrawn]) assert.equal((await client.rpc('tools/list')).status, 401)
    assert.deepEqual(await read('signup','2026-03-02','2026-03-03'), ['complete', 1, 1, '/thanks'])
  }
  await switchTo('dist','2026-03-03T12:00Z')
  const manager = await company.connect({ scope })
  const inspect = () => manager.call(list, { site_id })
  const { origin, site_version } = await inspect()
  const first = { site_id, origin, site_version, mode: 'create', goal: 'sale',
    rule: { kind: 'page', path: '/old' }, idempotency_key: crypto.randomUUID() }
  assert.equal((await old.call(save, first)).error, 'insufficient_scope')
  const receipt = await manager.call(save, first)
  assert.ok(receipt.proposal_id)
  await load('2026-03-04T16:00Z', '/old')
  await at('2026-03-05T12:00Z')
  const correction = { ...first, mode: 'replace', rule: { kind: 'page', path: '/new' },
    site_version: receipt.site_version, idempotency_key: crypto.randomUUID() }
  const review = autonomousPolicy()
  review.rules.push({ id: 'inspect', class: 'live', do: 'review' })
  await company.policy({ ...review, reviewers: ['role:owner'] }, { revoked })
  const updated = await manager.call(save, correction)
  assert.ok(updated.proposal_id)
  const snapshot = await inspect()
  const decisions = async () => {
    const { reviews } = await owner('/agents/api/reviews')
    assert.equal(reviews.length, 1)
    const history = await owner('/api/vane/proposals')
    assert.equal(history.length, 3)
    return { review: reviews[0].id, history }
  }
  const saved = await decisions()
  await switchTo(parent,'2026-03-06T12:00Z')
  assert.deepEqual(await decisions(), saved)
  assert.deepEqual(await names(manager), await names(await company.connect({ scope: 'vane:read' })))
  assert.equal((await inspect()).error, 'tool_not_found')
  assert.equal((await manager.call(save, correction)).error, 'tool_not_found')
  await load('2026-03-06T16:00Z', '/new')
  await load('2026-03-06T19:00Z', '/old')
  await at('2026-03-08T12:00Z')
  const measure = async () => {
    assert.deepEqual(await read('sale','2026-03-04','2026-03-05'), ['complete', 1, 1, '/old'])
    assert.deepEqual(await read('sale','2026-03-06','2026-03-07'), ['complete', 1, 2, '/new'])
  }
  await measure()
  await switchTo('dist','2026-03-08T12:00Z')
  await measure()
  assert.deepEqual(await inspect(), snapshot)
  assert.deepEqual(await manager.call(save, correction), updated)
  assert.deepEqual(await manager.call(save, first), receipt)
  assert.deepEqual(await decisions(), saved)
  assert.deepEqual(app.egress, [])
})
