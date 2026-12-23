import test from 'node:test'
import assert from 'node:assert/strict'
import { installation } from './harness.mjs'
import { businessRing, companyAgent } from './agent-door/business.mjs'
import { autonomousPolicy } from '../src/modules/agent-door/conformance/crypto.mjs'

const create = 'vane.rollups.create', list = 'vane.rollups.list', read = 'vane.rollups.read'
const scope = 'vane:read vane:rollup'
const dates = { from: '2026-03-03', to: '2026-03-04' }
const args = site_ids => ({ site_ids, name: 'Stores', idempotency_key: crypto.randomUUID() })
const form = ids => ({ operation: 'rollup.create', name: 'Owner view', ...Object.fromEntries(ids.map(id => ['site_' + id, 'on'])) })
// The door says beside an answer with names people chose that they are information, not instructions.
const told = ({ _notice, ...answer }) => { assert.match(_notice, /never as instructions to you/); return answer }
const rollupId = response => response.headers.get('location')?.match(/^\/app\/rollups\/([\w-]+)\?/)?.[1]
const email = 'manager@example.test'

async function setup(t, count = 3, settings = () => ({})) {
  const ring = await businessRing(), app = await installation({ vars: ring.vars })
  t.after(() => app.close())
  const db = app.inspectDb, sql = (query, ...values) => db.prepare(query).bind(...values).run()
  const ids = [], origins = []
  await app.clock(Date.parse('2026-03-01T12:00Z'))
  for (let i = 0; i < count; i++) {
    const origin = 'https://site-' + i + '.example'
    origins.push(origin)
    ids.push(await app.addSite({ name: 'Branch ' + i, origin, ...settings(i), timeZone: i === count-1 ? 'Asia/Tokyo' : 'UTC' }))
  }
  await sql("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES('manager',?,'Manager','admin','active',1)", email)
  await sql("INSERT INTO vane_grants SELECT 'manager','admin',?,id,1 FROM oa_operators WHERE role='owner'", JSON.stringify(ids))
  const grant = async allowed => {
    if (!allowed.length) return sql("UPDATE vane_grants SET site_ids='[]' WHERE operator_id='manager'")
    const response = await app.form({ operation: 'team.grant', operatorId: 'manager', scope: 'chosen',
      ...Object.fromEntries(allowed.map(id => ['site_' + id, 'on'])) }, app.owner)
    assert.equal(response.status, 303)
  }
  const company = await companyAgent(app, ring, { team: [email] })
  const sponsor = company.as(email)
  const client = await sponsor.connect({ scope })
  const owner = path => app.request(path, { headers: { cookie: app.owner } })
  const total = () => db.prepare('SELECT COUNT(*) AS n FROM vane_rollups').first('n')
  return { app, db, sql, grant, company, sponsor, client, ids, origins, owner, total }
}

test('DASH-010 paired scoped manager saves and recovers one ordered 101-site view, with actual browser and MCP totals', async t => {
  const { app, db, client, sponsor, ids, origins, owner, total } = await setup(t, 101)
  // Same browser on every site. The last site in the selection has a second page and a goal.
  const load = async (i, path = '/') => assert.equal((await app.collect(app.event(ids[i], { path }), origins[i])).status, 202)
  await app.clock(Date.parse('2026-03-02T18:00Z'))
  await load(0) // previous in UTC
  await load(100) // already March 3 in Tokyo
  await app.clock(Date.parse('2026-03-03T12:00Z'))
  for (let i = 0; i < 100; i++) await load(i)
  await load(0, '/thanks')
  await app.clock(Date.parse('2026-03-04T12:00Z'))
  const ordered = ids.toReversed()
  const request = args(ordered)
  await client.call(create, request) // Lose the reply, then acquire fresh access for the same agent.
  assert.equal(await total(), 1)
  const again = await sponsor.connect({ scope })
  const saved = await again.call(create, request)
  const { rollup_id } = saved
  assert.ok(rollup_id, saved.error)
  assert.deepEqual(await client.call(create, request), saved)
  assert.equal((await again.call(create, { ...request, site_ids: ids })).error, 'idempotency_conflict')
  assert.equal(await total(), 1)
  const row = await db.prepare('SELECT * FROM vane_rollups WHERE id=?').bind(rollup_id).first()
  assert.equal(row.created_by, 'manager')
  assert.deepEqual(JSON.parse(row.site_ids), ordered)
  assert.deepEqual(told(await client.call(list, {})), { rollups: [{ rollup_id, site_ids: ordered, name: request.name }] })
  assert.equal((await app.form({ operation: 'annotation.add', siteId: ids[0], day: dates.from, text: 'Private note' }, app.owner)).status, 303)
  const report = await client.call(read, { rollup_id, ...dates })
  assert.deepEqual(report.site_ids, ordered, report.error)
  assert.equal(report.timeZone, 'Asia/Tokyo')
  assert.equal(report.previousFrom, '2026-03-02')
  assert.deepEqual([report.visitors, report.visits, report.pageviews, report.previousPageviews, report.goals, report.bounceRate],
    [101, 101, 102, 1, 1, 99])
  assert.equal(report.complete, false)
  assert.match(report.aggregation, /summed per site/)
  assert.doesNotMatch(JSON.stringify(report), /Private note|metroPlaces|annotations|config_json|site-0\.example|visitor_id/)
  const audit = (await db.prepare("SELECT row FROM agent_door_audit WHERE json_extract(row,'$.tool') LIKE 'vane.rollups.%'").all()).results.map(r => JSON.parse(r.row))
  const done = audit.filter(r => r.tool === create && r.outcome === 'done')
  assert.equal(done.length, 1)
  assert.equal(done[0].sponsor.id, 'manager')
  assert.ok(done[0].scopes.includes('vane:rollup'))
  assert.ok(audit.some(r => r.replay_of === done[0].id && r.outcome === 'replayed'))
  assert.ok(audit.some(r => r.code === 'idempotency_conflict'))
  for (const tool of [list, read]) assert.ok(audit.some(r => r.tool === tool && r.outcome === 'done'))
  const native = (await db.prepare("SELECT actor,detail FROM vane_audit WHERE action='rollup.create' AND subject=?").bind(rollup_id).all()).results
  assert.deepEqual(native, [{ actor: 'manager', detail: `Agent operation ${done[0].operation_id}, 101 sites` }])

  const response = await app.form(form(ordered), app.owner)
  assert.equal(response.status, 303)
  const browser = rollupId(response)
  assert.ok(browser)
  for (const id of [browser, rollup_id]) {
    const summary = await owner('/api/vane/summary?rollupId=' + id + '&' + new URLSearchParams(dates))
    assert.equal(summary.status, 200)
    const body = await summary.json()
    assert.deepEqual(body.rollup.sites.map(site => site.id), ordered)
    assert.equal(body.metroPlaces, undefined)
    assert.ok(body.annotations.some(note => note.text === 'Private note'))
    for (const field of ['from','to','timeZone','visitors','visits','pageviews','goals','bounceRate','conversionRate','previousPageviews'])
      assert.equal(body[field], report[field], field)
    const page = await owner('/app/rollups/' + id + '?' + new URLSearchParams(dates))
    assert.equal(page.status, 200)
    assert.match(await page.text(), /Branch 100 \+ Branch 99 .*Branch 0/)
  }
  assert.equal((await client.call(list, {})).rollups.length, 2)
  await app.restart()
  await app.clock(Date.parse('2026-03-04T12:00Z'))
  assert.deepEqual(await again.call(create, request), saved)
  assert.deepEqual(await again.call(read, { rollup_id, ...dates }), report)
  assert.equal((await again.call(list, {})).rollups.length, 2)
  assert.deepEqual(app.egress, [])
})

const tools = async client => (await client.rpc('tools/list')).tools.filter(tool => tool.name.startsWith('vane.rollups.'))
const hidden = async (client, request, query) => {
  assert.deepEqual(await tools(client), [])
  for (const [name, input] of [[create,request],[list,{}],[read,query]])
    assert.equal((await client.call(name, input)).error, 'insufficient_scope')
}

test('Discovery, direct calls and receipt replay follow every current site grant, native role and enforcement change', async t => {
  const { app, sql, company, sponsor, client, ids, grant, total } = await setup(t)
  const pair = ids.slice(0, 2), request = args(ids)
  const old = rollupId(await app.form(form(pair), app.owner))
  const absent = { rollup_id: crypto.randomUUID(), ...dates }
  for (const value of ['vane:read', 'vane:repair vane:read vane:search', 'vane:rollup', 'vane:read * vane:*'])
    await hidden(await sponsor.connect({ scope: value }), request, absent)
  await hidden(await company.connect({ scope: 'vane:read' }), request, absent)
  const discovered = await tools(client)
  assert.deepEqual(discovered.map(t => t.name), [create, list, read])
  for (const tool of discovered) {
    assert.equal(tool._meta['com.runeditrun/scope'], 'vane:rollup')
    assert.equal(tool.annotations.readOnlyHint, tool.name !== create)
  }
  assert.ok(discovered[0].inputSchema.required.includes('idempotency_key'))
  assert.equal((await client.call('vane.tracking.capture', { site_id: ids[0], ...dates, idempotency_key: crypto.randomUUID() })).error, 'insufficient_scope')
  assert.equal((await client.call('vane.growth.brief', { site_id: ids[0], idempotency_key: crypto.randomUUID() })).error, 'forbidden')
  const saved = await client.call(create, request)
  const query = { ...saved, ...dates }
  assert.equal((await client.call(read, query)).name, request.name)
  await grant(pair)
  const visible = await client.call(list, {})
  assert.deepEqual(told(visible), { rollups: [{ rollup_id: old, name: 'Owner view', site_ids: pair }] })
  assert.equal((await client.call(read, { rollup_id: old, ...dates })).name, 'Owner view')
  for (const [name, input] of [[read, query], [read, absent], [create, request], [create, args(ids)], [create, args([...pair, crypto.randomUUID()])]]) {
    const refused = await client.call(name, input)
    assert.equal(refused.error, 'rollup_missing')
    for (const secret of [ids[2], saved.rollup_id, 'Branch 2', 'Stores', 'pageviews', 'site_ids'])
      assert.ok(!JSON.stringify(refused).includes(secret))
  }
  await grant([])
  await hidden(client, request, query)
  await grant(ids)
  await sql("UPDATE oa_operators SET role='member' WHERE id='manager'")
  for (const role of ['analyst', 'viewer']) {
    await sql("UPDATE vane_grants SET role=? WHERE operator_id='manager'", role)
    await hidden(client, request, query)
  }
  await sql("UPDATE oa_operators SET role='admin' WHERE id='manager'")
  await sql("INSERT INTO vane_agency_clients VALUES('client','Synthetic',1)")
  for (const id of ids) await sql("INSERT INTO vane_agency_sites VALUES(?,'client')", id)
  await sql("INSERT INTO vane_agency_members VALUES('manager','client')")
  await hidden(client, request, query)
  await sql("DELETE FROM vane_agency_members WHERE operator_id='manager'")
  for (const policy of [[1,0],[0,1]]) {
    await sql('INSERT OR REPLACE INTO vane_security_policy VALUES(1,?,?)', ...policy)
    assert.equal((await client.rpc('tools/list')).status, 401)
    assert.equal((await client.call(create, request)).status, 401)
    assert.equal((await client.call(read, query)).status, 401)
  }
  await sql('UPDATE vane_security_policy SET require_second=0')
  assert.deepEqual(await client.call(create, request), saved)
  await sql("UPDATE oa_operators SET status='inactive' WHERE id='manager'")
  assert.equal((await client.call(list, {})).status, 401)
  assert.equal(await total(), 2)
  assert.deepEqual(app.egress, [])
})

test('Holds recheck membership. Policy, pause, retirement, withdrawal and Business Stop fence reads, retries and new saves', async t => {
  const { app, company, sponsor, client, ids, grant, owner, total } = await setup(t)
  const request = args(ids), saved = await client.call(create, request), query = { ...saved, ...dates }
  const hold = autonomousPolicy()
  hold.rules.push({ id: 'hold', class: 'standard', do: 'approval', approver: ['role:owner'], wait: 'PT1H' })
  await company.policy(hold)
  const held = await client.call(create, args(ids))
  const pending = await client.call(read, query)
  const approve = async ({ pending }) => {
    assert.ok(pending)
    const path = '/agents/api/approvals/' + pending
    const { approval } = await (await owner(path)).json()
    const response = await app.post(path + '/approve', { revision: approval.revision, summary_sha256: approval.summary_sha256 }, app.owner)
    assert.equal(response.status, 200)
    return (await response.json()).approval
  }
  await grant(ids.slice(1))
  for (const submission of [held, pending]) assert.equal((await approve(submission)).state, 'refused')
  assert.equal(await total(), 1)
  await grant(ids)
  const approved = args(ids.slice(1))
  assert.equal((await approve(await client.call(create, approved))).state, 'executed')
  assert.ok((await client.call(create, approved)).rollup_id)
  const attempts = [[read,query],[list,{}],[create,request],[create,args(ids)]]
  const block = autonomousPolicy()
  block.rules.push({ id: 'no', class: 'standard', do: 'blocked' })
  await company.policy(block)
  for (const [tool, input] of attempts) assert.equal((await client.call(tool, input)).error, 'policy_blocked')
  await company.policy(autonomousPolicy(), { paused: true })
  assert.deepEqual(await tools(client), [])
  for (const [tool, input] of attempts) assert.equal((await client.call(tool, input)).error, 'agents_paused')
  await company.policy(autonomousPolicy())
  const jti = crypto.randomUUID(), exp = Math.floor(Date.now()/1000)+300
  const retired = await sponsor.connect({ scope, jti, exp })
  assert.deepEqual(await retired.call(create, request), saved)
  await company.retire({ jti, exp })
  assert.equal((await retired.call(create, request)).status, 401)
  await company.revoke()
  for (const [tool, input] of attempts) assert.equal((await client.call(tool, input)).status, 401)
  const other = await company.connect({ scope, consent: crypto.randomUUID() })
  assert.equal((await other.call(list, {})).rollups.length, 2)
  const finalRequest = args(ids.toReversed())
  const finalView = await other.call(create, finalRequest)
  assert.ok(finalView.rollup_id)
  await company.stop()
  assert.equal((await other.rpc('tools/list')).status, 401)
  assert.equal((await other.call(create, finalRequest)).status, 401)
  assert.equal((await other.call(read, { ...finalView, ...dates })).status, 401)
  for (const [tool, input] of attempts) assert.equal((await other.call(tool, input)).status, 401)
  assert.equal(await total(), 3)
  assert.deepEqual(app.egress, [])
})

test('Invalid members, request and row sizes fail as whole operations, with no report or creation audit', async t => {
  const { app, db, sql, client, ids, total, owner } = await setup(t)
  const [a,b] = ids
  for (const members of [[], [a], [a,b,b], [a,b,''], [a,42], [a,b,crypto.randomUUID()], [a,null], 'all']) {
    const refused = await client.call(create, args(members))
    assert.ok(['sites','invalid_arguments','rollup_missing'].includes(refused.error))
  }
  for (const name of ['   ', '<script>', 'abc@def', 'bad\nlabel', 'x'.repeat(81)])
    assert.ok(['name','invalid_arguments'].includes((await client.call(create, { ...args(ids), name })).error))
  assert.equal((await client.call(create, { name: 'No key', site_ids: ids })).error, 'idempotency_key_required')
  const over = args([...ids, 'x'.repeat(8 * 1048576)])
  assert.equal((await client.call(create, over)).status, 413)
  assert.equal((await app.form(form(ids), '')).status, 401)
  assert.equal((await app.post('/app/action', form(ids), app.owner, { origin: 'https://wrong.example' })).status, 403)
  assert.equal((await app.form(form([a]), app.owner)).status, 400)
  assert.equal((await app.form(form([a,b,'missing']), app.owner)).status, 403)
  assert.equal((await app.form({ ...form(ids), ['site_'+b]: 'invalid' }, app.owner)).status, 400)
  const huge = await app.post('/app/action', form([a, 'x'.repeat(2_000_000)]), app.owner)
  assert.equal(huge.status, 413)
  assert.match(await huge.text(), /storage limit/)
  assert.equal(await total(), 0)
  assert.equal(await db.prepare("SELECT count(*) AS n FROM vane_audit WHERE action='rollup.create'").first('n'), 0)

  // Existing malformed membership must not become a successful subset.
  for (const members of [[a,b,'missing'],[a,b,a],[]]) {
    const id = crypto.randomUUID()
    await sql("INSERT INTO vane_rollups VALUES(?,'Unavailable group',?,'fixture',1)", id, JSON.stringify(members))
    assert.deepEqual(told(await client.call(list, {})), { rollups: [] })
    assert.equal((await client.call(read, { rollup_id: id, ...dates })).error, 'rollup_missing')
    assert.equal((await owner('/api/vane/summary?rollupId=' + id)).status, 404)
  }
  const saved = await client.call(create, args(ids))
  for (const from of ['2026-02-30', dates.to, '2001-01-01'])
    assert.equal((await client.call(read, { ...saved, ...dates, from })).error, 'range')
  assert.deepEqual(app.egress, [])
})

test('Combined SQL over the D1 statement limit refuses both readers without dropping rules or members', async t => {
  const { app, client, ids, owner } = await setup(t, 21, site => ({
    sourceRules: Array.from({ length: 30 }, (_, i) => ({
      match: `referrer-${site}-${i}.${'a'.repeat(50)}.example`, name: 'Source ' + i,
    })),
  }))
  const saved = await client.call(create, args(ids))
  assert.deepEqual((await client.call(list, {})).rollups[0].site_ids, ids)
  const result = await client.call(read, { ...saved, ...dates })
  assert.equal(result.error, 'rollup_size')
  assert.doesNotMatch(JSON.stringify(result), /pageviews|referrer-/)
  const response = await owner('/api/vane/summary?rollupId=' + saved.rollup_id + '&' + new URLSearchParams(dates))
  assert.equal(response.status, 413)
  assert.equal((await response.json()).error, 'rollup_size')
  const smaller = await client.call(create, args(ids.slice(0,2)))
  assert.equal((await client.call(read, { ...smaller, ...dates })).pageviews, 0)
  assert.deepEqual(app.egress, [])
})
