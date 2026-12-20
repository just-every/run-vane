import test from 'node:test'
import assert from 'node:assert/strict'
import { installation } from './harness.mjs'
import { businessRing, companyAgent } from './agent-door/business.mjs'
import { autonomousPolicy } from '../src/modules/agent-door/conformance/crypto.mjs'

// Explicit two-build rehearsal on one installation. Only the Worker changes.
test('0.1.34 → 0.1.33 → 0.1.34 retains both sources, Stats, queues, Pause and bearer retirement', async t => {
  assert.ok(process.env.VANE_33_DIST, 'Set VANE_33_DIST to the untouched parent build directory')
  const ring = await businessRing()
  const app = await installation({ vars: ring.vars })
  t.after(() => app.close())
  const site_id = await app.addSite()
  const from = '2026-03-15', to = '2026-03-22'
  await app.clock(Date.parse(from + 'T12:00Z'))
  assert.equal((await app.collect(app.event(site_id))).status, 202)
  const now = Date.parse(to + 'T12:00Z')
  await app.clock(now)
  const db = app.inspectDb
  await db.prepare("INSERT INTO vane_search_days VALUES(?,?,'sc-domain:fern.example','live','final',1,1)").bind(site_id,from).run()
  for (const [grain,page,path] of [['overall','',''],['page','https://fern.example/guide','/guide']])
    await db.prepare("INSERT INTO vane_search_rows VALUES(?,?,'live',?,'',?,?,4,100,0.04,6)").bind(site_id,from,grain,page,path).run()
  for (const [date,clicks] of [['2026-03-13',7],['2026-03-20',0]])
    await db.prepare("INSERT INTO vane_bing_rows VALUES(?,?,'https://fern.example/','page','','/guide',?,100,600,100,?)")
      .bind(site_id,date,clicks,now).run()
  const company = await companyAgent(app, ring)
  const scope = 'vane:read vane:search', name = 'vane.search.pages'
  const client = await company.connect({ scope })
  const args = { site_id, from, to }
  const google = () => client.call(name, args)
  const bing = () => client.call(name, { ...args, source: 'bing' })
  const stats = () => client.call('vane.stats.query', { ...args, metrics: ['pageviews'] })
  const search = await google(), comparison = await bing(), counts = await stats()
  assert.equal(search.pages[0].current.clicks, 4)
  assert.equal(comparison.pages[0].change.clicks, -7)
  assert.equal(counts.results.pageviews, 1)
  const history = async () => (await app.archive()).payload.tables.vane_bing_rows
  const retained = await history()
  assert.equal(retained.length, 2)

  // Keep unrelated, real pending work in each queue through both code switches.
  for (const action of ['review','approval']) {
    const policy = autonomousPolicy()
    policy.rules.push(action === 'review' ? { id: 'review', class: 'standard', do: 'review' } :
      { id: 'hold', class: 'standard', do: 'approval', approver: ['role:owner'], wait: 'PT1H' })
    await company.policy({ ...policy, reviewers: ['role:owner'] })
    const reply = await client.call('vane.growth.preview', { site_id, to })
    if (action === 'approval') assert.ok(reply.pending)
    else assert.equal(reply.siteId, site_id)
  }
  const queues = async () => {
    const waiting = []
    for (const name of ['reviews','approvals']) {
      const response = await app.request('/agents/api/' + name, { headers: { cookie: app.owner } })
      assert.equal(response.status, 200)
      const items = (await response.json())[name]
      assert.equal(items.length, 1)
      waiting.push([items[0].id,items[0].state])
    }
    return waiting
  }
  const waiting = await queues()
  const exp = Math.floor(Date.now()/1000) + 300, jti = crypto.randomUUID()
  const retired = await company.connect({ scope, jti, exp })
  assert.ok((await retired.rpc('tools/list')).tools.length)
  await company.retire({ jti, exp })
  for (const dist of [process.env.VANE_33_DIST,'dist']) {
    await company.policy(autonomousPolicy(), { paused: true })
    await app.switchBuild(dist)
    await app.clock(now)
    assert.equal((await retired.call(name, args)).status, 401)
    assert.deepEqual((await client.rpc('tools/list')).tools, [])
    assert.equal((await google()).error, 'agents_paused')
    assert.deepEqual(await queues(), waiting)
    assert.deepEqual(await history(), retained)
    await company.policy(autonomousPolicy())
    assert.deepEqual(await stats(), counts)
    assert.deepEqual(await google(), search)
    const tool = (await client.rpc('tools/list')).tools.find(tool => tool.name === name)
    if (dist === 'dist') {
      assert.deepEqual(tool.inputSchema.properties.source.enum, ['google','bing'])
      assert.deepEqual(await bing(), comparison)
    } else {
      assert.equal(tool.inputSchema.properties.source, undefined)
      // The old door ignores unknown fields. An unguarded Bing request would return Google.
      assert.deepEqual(await bing(), search)
    }
  }
  await company.revoke()
  assert.equal((await bing()).status, 401)
  assert.deepEqual(app.egress, [])
})
