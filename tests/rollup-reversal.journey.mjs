import test from 'node:test'
import assert from 'node:assert/strict'
import { installation } from './harness.mjs'
import { businessRing, companyAgent } from './agent-door/business.mjs'
import { autonomousPolicy } from '../src/modules/agent-door/conformance/crypto.mjs'

// Run explicitly with the untouched v0.1.35 dist. Only switch built code.
test('0.1.35 → candidate → 0.1.35 → candidate retains grants, receipts, ordered views, history and queues', async t => {
  const parent = process.env.VANE_35_DIST
  assert.ok(parent, 'Set VANE_35_DIST to the untouched parent build')
  const ring = await businessRing(), app = await installation({ vars: ring.vars })
  t.after(() => app.close())
  const dates = { from: '2026-03-03', to: '2026-03-04' }, now = Date.parse('2026-03-05T12:00Z')
  const owner = path => app.request(path, { headers: { cookie: app.owner } })
  await app.switchBuild(parent)
  await app.clock(Date.parse('2026-03-03T12:00Z'))
  const ids = []
  for (let i = 0; i < 21; i++) {
    const origin = 'https://shop-' + i + '.example', id = await app.addSite({ origin, name: 'Store ' + i })
    ids.unshift(id)
    assert.equal((await app.collect(app.event(id), origin)).status, 202)
  }
  await app.clock(now)
  const form = members => app.form({ operation: 'rollup.create', name: 'Prior',
    ...Object.fromEntries(members.map(id => ['site_' + id,'on'])) }, app.owner)
  const prior = (await form(ids.slice(0,2))).headers.get('location').match(/rollups\/([\w-]+)/)[1]
  const summary = async id => {
    const response = await owner('/api/vane/summary?rollupId=' + id + '&' + new URLSearchParams(dates))
    assert.equal(response.status, 200)
    return response.json()
  }
  const first = await summary(prior)
  assert.equal(first.pageviews, 2)
  const company = await companyAgent(app, ring)
  const old = await company.connect({ scope: 'vane:read vane:search vane:repair' })
  const exp = Math.floor(Date.now()/1000) + 300, jti = crypto.randomUUID()
  const retired = await company.connect({ scope: 'vane:read', jti, exp })
  assert.ok((await retired.rpc('tools/list')).tools.length)
  await company.retire({ jti, exp })
  const names = async client => (await client.rpc('tools/list')).tools.map(t => t.name)
  const before = await names(old)
  const stats = () => old.call('vane.stats.query', { site_id: ids[0], metrics: ['pageviews'], ...dates })
  const original = await stats()
  assert.equal(original.results.pageviews, 1)
  const switchTo = async dist => {
    await company.policy(autonomousPolicy(), { paused: true })
    await app.switchBuild(dist)
    await app.clock(now)
    assert.equal((await retired.rpc('tools/list')).status, 401)
    assert.deepEqual(await names(old), [])
    assert.deepEqual(await summary(prior), first)
    await company.policy(autonomousPolicy())
    assert.deepEqual(await names(old), before)
    assert.deepEqual(await stats(), original)
  }
  await switchTo('dist')
  const manager = await company.connect({ scope: 'vane:read vane:rollup' })
  const args = { name: 'All shops', site_ids: ids, idempotency_key: crypto.randomUUID() }
  const save = client => client.call('vane.rollups.create', args)
  const read = rollup_id => manager.call('vane.rollups.read', { rollup_id, ...dates })
  const list = () => manager.call('vane.rollups.list', {})
  assert.equal((await save(old)).error, 'insufficient_scope')
  assert.equal((await read(prior)).visitors, 2)
  const receipt = await save(manager)
  const combined = await summary(receipt.rollup_id)
  assert.deepEqual(combined.rollup.sites.map(site => site.id), ids)
  assert.equal(combined.visitors, 21)
  const views = await list(), report = await read(receipt.rollup_id)
  assert.equal(views.rollups.length, 2)
  assert.equal(report.pageviews, 21)
  const queues = async () => Promise.all(['approvals','reviews'].map(async name => {
    const entries = (await (await owner('/agents/api/' + name)).json())[name]
    assert.equal(entries.length, 1)
    return [entries[0].id, entries[0].state]
  }))
  for (const rule of [{ do: 'review' }, { do: 'approval', approver: ['role:owner'], wait: 'PT1H' }]) {
    const policy = autonomousPolicy()
    policy.rules.push({ id: 'check', class: 'standard', ...rule })
    await company.policy({ ...policy, reviewers: ['role:owner'] })
    await old.call('vane.growth.preview', { site_id: ids[0], to: dates.to })
  }
  const waiting = await queues()
  await switchTo(parent)
  assert.deepEqual(await queues(), waiting)
  assert.ok(!(await names(manager)).some(name => name.startsWith('vane.rollups.')))
  assert.equal((await save(manager)).error, 'tool_not_found')
  assert.equal((await list()).error, 'tool_not_found')
  assert.equal((await read(receipt.rollup_id)).error, 'tool_not_found')
  assert.equal((await form(ids)).status, 400)
  assert.deepEqual(await summary(receipt.rollup_id), combined)
  await switchTo('dist')
  assert.deepEqual(await queues(), waiting)
  assert.equal((await save(old)).error, 'insufficient_scope')
  assert.deepEqual(await save(manager), receipt)
  assert.deepEqual(await read(receipt.rollup_id), report)
  assert.deepEqual(await list(), views)
  assert.deepEqual(await summary(receipt.rollup_id), combined)
  assert.deepEqual(app.egress, [])
})
