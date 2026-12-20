import test from 'node:test'
import assert from 'node:assert/strict'
import { installation } from './harness.mjs'
import { businessRing, companyAgent } from './agent-door/business.mjs'
import { autonomousPolicy } from '../src/modules/agent-door/conformance/crypto.mjs'

const reads = ['vane.growth.preview', 'vane.sites.list', 'vane.stats.query', 'vane.tracking.diagnose']
const brief = 'vane.growth.brief'
const trackingWrites = ['vane.tracking.capture', 'vane.tracking.repair', 'vane.tracking.verify']

async function listed(client, names) {
  const result = await client.rpc('tools/list')
  assert.deepEqual(result.tools?.map(tool => tool.name), [...names].sort(), result.error)
  for (const tool of result.tools) {
    assert.equal(tool._meta['com.runeditrun/scope'], trackingWrites.includes(tool.name) ? 'vane:repair' : 'vane:read')
    assert.equal(tool.annotations.readOnlyHint, reads.includes(tool.name))
  }
}

test('Discovery follows the same sponsor through grants, ownership, a held brief, restart and withdrawal', async t => {
  const ring = await businessRing()
  const app = await installation({ vars: ring.vars })
  t.after(() => app.close())
  const db = app.inspectDb
  const site_id = await app.addSite()
  const other = await app.addSite({ origin: 'https://other.example' })
  const from = '2026-03-02', to = '2026-03-03'
  await app.clock(Date.parse(from + 'T12:00Z'))
  assert.equal((await app.collect(app.event(site_id))).status, 202)
  await app.clock(Date.parse(to + 'T12:00Z'))

  // Keep the Business team subject and native id fixed as the native role changes.
  const email = 'analyst@example.test'
  await db.prepare(`INSERT INTO oa_operators(id,email,display_name,role,status,created_at)
    VALUES('reader',?,'Analyst','member','active',1)`).bind(email).run()
  await db.prepare(`INSERT INTO vane_grants(operator_id,role,site_ids,granted_by,granted_at)
    SELECT 'reader','analyst',?,id,1 FROM oa_operators WHERE role='owner'`).bind(JSON.stringify([site_id])).run()
  const company = await companyAgent(app, ring, { team: [email] })
  const sponsor = company.as(email)
  const read = await sponsor.connect({ scope: 'vane:read' })
  const both = await sponsor.connect({ scope: 'vane:read vane:repair' })
  const repair = await sponsor.connect({ scope: 'vane:repair' })
  const save = () => read.call(brief, { site_id, to, idempotency_key: crypto.randomUUID() })
  const work = async () => {
    const response = await app.request('/api/vane/agent/work?siteId=' + site_id, { headers: { cookie: app.owner } })
    assert.equal(response.status, 200)
    return response.json()
  }
  const stats = id => read.call('vane.stats.query', { site_id: id, from, to, metrics: ['pageviews'] })
  const sites = async () => (await read.call('vane.sites.list', {})).sites.map(site => site.id)

  assert.equal((await read.rpc('initialize')).capabilities.tools.listChanged, false)
  assert.equal((await read.rpc('subscriptions/listen', { notifications: { toolsListChanged: true } })).error, 'capability_not_declared')
  await listed(read, reads)
  assert.equal((await save()).error, 'forbidden')
  assert.ok(!(await both.rpc('tools/list')).tools.some(tool => tool.name === brief))
  assert.equal((await read.call('vane.growth.preview', { site_id, to })).siteId, site_id)
  assert.deepEqual(await sites(), [site_id])
  assert.equal((await stats(site_id)).results.pageviews, 1)
  assert.equal((await stats(other)).error, 'forbidden')
  assert.equal((await read.call('vane.growth.preview', { site_id: other, to })).error, 'forbidden')
  await listed(await sponsor.connect({ scope: 'events:read' }), [])
  assert.ok((await repair.rpc('tools/list')).tools.every(tool => trackingWrites.includes(tool.name)))
  assert.equal((await repair.call('vane.sites.list', {})).error, 'insufficient_scope')

  await db.prepare("UPDATE oa_operators SET role='admin' WHERE id='reader'").run()
  await listed(both, [...reads, ...trackingWrites])
  await listed(read, reads)
  assert.equal((await save()).error, 'forbidden')
  const capture = client => client.call('vane.tracking.capture', { site_id, from, to, idempotency_key: crypto.randomUUID() })
  assert.deepEqual(await capture(read), { isError: true, status: 403, error: 'insufficient_scope' })
  assert.equal((await capture(repair)).error, 'insufficient_scope')
  await db.prepare("UPDATE vane_grants SET site_ids=? WHERE operator_id='reader'").bind(JSON.stringify([other])).run()
  assert.deepEqual(await sites(), [other])
  assert.equal((await stats(site_id)).error, 'forbidden')
  await listed(read, reads)

  // Change only this sponsor. The installation owner stays the independent approver.
  await db.prepare("UPDATE vane_grants SET site_ids=? WHERE operator_id='reader'").bind(JSON.stringify([site_id])).run()
  await db.prepare("UPDATE oa_operators SET role='owner' WHERE id='reader'").run()
  await listed(read, [brief, ...reads])
  assert.deepEqual(await work(), [])
  const policy = autonomousPolicy()
  policy.rules.push({ id: 'hold', class: 'standard', do: 'approval', approver: ['role:owner'], wait: 'PT1H' })
  await company.policy(policy)
  const held = await save()
  assert.ok(held.pending, held.error)
  await db.prepare("UPDATE oa_operators SET role='admin' WHERE id='reader'").run()
  await app.restart()
  await listed(read, reads)
  assert.equal((await save()).error, 'forbidden')
  const path = '/agents/api/approvals/' + held.pending
  const pending = await app.request(path, { headers: { cookie: app.owner } })
  assert.equal(pending.status, 200)
  const { approval } = await pending.json()
  assert.equal(approval.state, 'pending')
  assert.equal(approval.tool, brief)
  const decision = await app.post(path + '/approve', { revision: approval.revision, summary_sha256: approval.summary_sha256 }, app.owner)
  assert.equal(decision.status, 200)
  const refused = (await decision.json()).approval
  assert.equal(refused.state, 'refused')
  assert.equal(refused.approvals.length, 1)
  assert.deepEqual(await work(), [])

  await company.policy(autonomousPolicy())
  const owner = await company.connect({ scope: 'vane:read' })
  await listed(owner, [brief, ...reads])
  const saved = await owner.call(brief, { site_id, to, idempotency_key: crypto.randomUUID() })
  assert.ok(saved.id)
  assert.deepEqual((await work()).map(row => row.id), [saved.id])
  await company.revoke()
  assert.equal((await read.rpc('tools/list')).status, 401)
  assert.equal((await stats(site_id)).status, 401)
  assert.deepEqual(app.egress, [])
})
