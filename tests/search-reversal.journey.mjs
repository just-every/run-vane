import test from 'node:test'
import assert from 'node:assert/strict'
import { installation } from './harness.mjs'
import { businessRing, companyAgent } from './agent-door/business.mjs'
import { autonomousPolicy } from '../src/modules/agent-door/conformance/crypto.mjs'

// Run explicitly with the untouched parent's dist directory. No second installation or reseeding.
test('0.1.33 → 0.1.32 → 0.1.33 preserves Stats, queues, withdrawals and published evidence', async t => {
  assert.ok(process.env.VANE_32_DIST, 'Set VANE_32_DIST to the parent build directory')
  const ring = await businessRing()
  const app = await installation({ vars: ring.vars })
  t.after(() => app.close())
  const site_id = await app.addSite()
  const from = '2026-03-03', to = '2026-03-04'
  await app.clock(Date.parse(from + 'T12:00Z'))
  assert.equal((await app.collect(app.event(site_id))).status, 202)
  await app.clock(Date.parse(to + 'T12:00Z'))
  const db = app.inspectDb
  await db.prepare("INSERT INTO vane_search_days VALUES(?,?,'sc-domain:fern.example','live','final',1,1)").bind(site_id,from).run()
  for (const [grain,page,path] of [['overall','',''],['page','https://fern.example/guide','/guide']])
    await db.prepare("INSERT INTO vane_search_rows VALUES(?,?,'live',?,'',?,?,4,100,0.04,6)").bind(site_id,from,grain,page,path).run()
  const company = await companyAgent(app, ring)
  const client = await company.connect({ scope:'vane:read vane:search' })
  const args = { site_id, from, to }
  const pages = () => client.call('vane.search.pages',args)
  const stats = () => client.call('vane.stats.query',{...args,metrics:['pageviews']})
  const report = await pages(), counts = await stats()
  assert.equal(report.pages[0].current.clicks,4)
  assert.equal(counts.results.pageviews,1)

  for (const action of ['review','approval']) {
    const policy = autonomousPolicy()
    policy.rules.push(action === 'review' ? {id:'review', class:'standard', do:'review'} :
      {id:'hold', class:'standard', do:'approval', approver:['role:owner'], wait:'PT1H'})
    await company.policy({...policy, reviewers:['role:owner']})
    const reply = await client.call('vane.growth.preview',{site_id,to})
    if (action === 'approval') assert.ok(reply.pending)
    else assert.equal(reply.siteId,site_id)
  }
  await company.policy(autonomousPolicy())
  const queues = async () => {
    const ids = []
    for (const name of ['reviews','approvals']) {
      const response = await app.request('/agents/api/'+name,{headers:{cookie:app.owner}})
      assert.equal(response.status,200)
      const items = (await response.json())[name]
      assert.equal(items.length,1)
      ids.push([items[0].id,items[0].state])
    }
    return ids
  }
  const waiting = await queues()
  const exp = Math.floor(Date.now()/1000)+300, jti = crypto.randomUUID()
  const retired = await company.connect({scope:'vane:read',jti,exp})
  assert.ok((await retired.rpc('tools/list')).tools.length)
  await company.retire({jti,exp})
  for (const dist of [process.env.VANE_32_DIST,'dist']) {
    await app.switchBuild(dist)
    await app.clock(Date.parse(to + 'T12:00Z'))
    assert.equal((await retired.rpc('tools/list')).status,401)
    assert.deepEqual(await stats(),counts)
    assert.deepEqual(await queues(),waiting)
    const names = (await client.rpc('tools/list')).tools.map(tool=>tool.name)
    assert.equal(names.includes('vane.search.pages'),dist==='dist')
    if (dist==='dist') assert.deepEqual(await pages(),report)
    else assert.equal((await pages()).error,'tool_not_found')
  }
  assert.deepEqual(app.egress,[])
})
