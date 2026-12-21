import test from 'node:test'
import assert from 'node:assert/strict'
import { installation } from './harness.mjs'
import { businessRing, companyAgent } from './agent-door/business.mjs'
import { approvalId, decide, ownerRead, policy, receipt, withheld } from './agent-door/decisions.mjs'
import { autonomousPolicy } from '../src/modules/agent-door/conformance/crypto.mjs'

const scope = 'vane:read vane:annotations', list = 'vane.annotations.list', save = 'vane.annotations.save'
const key = () => crypto.randomUUID()
const from = '2026-03-07', day = '2026-03-08', to = '2026-03-10', text = 'Spring launch'
const send = (client, name, args, requestState) => client.exchange('tools/call', { name, arguments: args, requestState })
const live = action => {
  const doc = policy(action, 'live')
  doc.rules.at(-1).seed = 'vane'
  return doc
}

test('DASH-009 a paired analyst marks site midnight once and revises only their own note under current authority', async t => {
  const ring = await businessRing(), app = await installation({ vars: ring.vars })
  t.after(() => app.close())
  await app.clock(Date.parse('2026-03-07T12:00Z'))
  const site_id = await app.addSite({ paths: [], timeZone: 'America/New_York' })
  const other = await app.addSite({ origin: 'https://east.example' })
  const email = 'analyst@example.test'
  await app.inspectDb.prepare("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES('analyst',?,'Analyst','member','active',1)").bind(email).run()
  const grant = async (role, id) => assert.equal((await app.form({ operation: 'team.grant', operatorId: 'analyst',
    role, scope: 'selected', ['site_' + id]: 'on' }, app.owner)).status, 303)
  await grant('analyst', site_id)
  const company = await companyAgent(app, ring, { team: [email] }), sponsor = company.as(email)
  const analyst = await sponsor.connect({ scope }), sibling = await company.as(email).connect({ scope })
  const range = { site_id, from, to }
  const inspect = (client = analyst) => client.call(list, range)
  const initial = await inspect()
  assert.equal(initial.time_zone, 'America/New_York')
  assert.deepEqual(initial.annotations, [])
  const site = { site_id, origin: initial.origin, site_version: initial.site_version, history_version: initial.history_version }
  const create = { ...site, mode: 'create', day, text, idempotency_key: key() }
  const tools = async client => (await client.rpc('tools/list')).tools.filter(t => t.name.startsWith('vane.annotations.'))
  assert.deepEqual((await tools(analyst)).map(t => [t.name, t.annotations.readOnlyHint, t._meta['com.runeditrun/scope']]),
    [[list, true, 'vane:annotations'], [save, false, 'vane:annotations']])
  for (const scope of ['vane:read', 'vane:annotations', 'vane:read vane:repair vane:rollup vane:goals vane:search vane:funnels', 'vane:read vane:* *']) {
    const client = await sponsor.connect({ scope })
    assert.deepEqual(await tools(client), [])
    assert.equal((await client.call(save, create)).error, 'insufficient_scope')
    assert.equal((await inspect(client)).error, 'insufficient_scope')
  }
  for (const tool of ['vane.funnels.save','vane.goals.save','vane.tracking.verify','vane.search.pages','vane.rollups.create'])
    assert.equal((await analyst.call(tool, create)).error, 'insufficient_scope')
  assert.equal((await analyst.call(list, { ...range, site_id: other })).error, 'forbidden')
  const attempt = extra => analyst.call(save, { ...create, ...extra, idempotency_key: key() })
  assert.equal((await attempt({ site_id: other })).error, 'forbidden')
  for (const extra of [{ origin: 'https://east.example' }, { site_version: 2 }, { day: '2026-02-29' }, { text: '<b>x</b>' },
    { kind: 'deploy' }, { kind: 'agent-change' }, { author: 'owner' }, { fix_id: 'verified' }, { dimension: 'campaign' }, { url: site.origin }])
    assert.ok((await attempt(extra)).isError)
  for (const time of ['04:59:59','05:00:00']) {
    await app.clock(Date.parse(day + 'T' + time + 'Z'))
    assert.equal((await app.collect(app.event(site_id))).status, 202)
  }
  await app.clock(Date.parse(to + 'T12:00Z'))
  const stats = () => analyst.call('vane.stats.query', { ...range, metrics: ['pageviews'] })
  const before = await stats()
  assert.equal(before.results.pageviews, 2)
  const chart = async () => {
    const response = await app.request('/app/sites/' + site_id + '?section=report&from=' + from + '&to=' + to, { headers: { cookie: app.owner } })
    assert.equal(response.status, 200)
    return [...(await response.text()).matchAll(/<line class="vane-chart-annotation"[^>]+data-annotation="([^"]+)"><title>[^<]*: ([^<]*)<\/title>/g)].map(m => m.slice(1))
  }
  assert.deepEqual(await chart(), [])
  await company.policy(live('approval'))
  const hidden = [site_id, site.origin, text]
  const held = await withheld(send(analyst, save, create), 'approval_required', ...hidden)
  const path = '/agents/api/approvals/' + approvalId(held)
  const { approval } = await ownerRead(app, path)
  const response = await app.post(path + '/approve', { revision: approval.revision, summary_sha256: approval.summary_sha256 }, app.owner)
  assert.equal(response.status, 200)
  await response.body.cancel()
  await app.restart()
  await app.clock(Date.parse(to + 'T12:00Z'))
  const result = (await send(analyst, save, create)).body.result
  assert.equal(result._meta[receipt].decision.id, approval.decision_id)
  const { annotation_id, revision } = result.structuredContent
  assert.deepEqual((await inspect()).annotations, [{ annotation_id, revision, day, text, kind: 'note' }])
  assert.deepEqual((await analyst.call(list, { ...range, to: day })).annotations, [])
  assert.deepEqual(await chart(), [[day, text]])
  const summary = await ownerRead(app, '/api/vane/summary?siteId=' + site_id + '&from=' + from + '&to=' + to)
  assert.deepEqual(summary.series.filter(r => r.pageviews).map(r => [r.label, r.pageviews]), [[from, 1], [day, 1]])
  assert.deepEqual(summary.annotations, [{ day, text, id: annotation_id, kind: 'note', author: 'analyst' }])
  assert.deepEqual((await stats()).results, before.results)
  for (const read of [await stats(), await analyst.call('vane.growth.preview', { site_id, to }), await analyst.call('vane.sites.list', {})])
    for (const value of [text, annotation_id]) assert.ok(!JSON.stringify(read).includes(value))
  const mixed = await sponsor.connect({ scope: scope + ' vane:funnels vane:repair' })
  assert.deepEqual(await inspect(mixed), await inspect())
  assert.ok((await mixed.call('vane.funnels.list', { site_id })).funnels)
  assert.equal((await mixed.call('vane.tracking.repair', { site_id, run_id: key(), idempotency_key: key() })).error, 'insufficient_scope')
  assert.deepEqual((await inspect(sibling)).annotations, [])
  const retire = { ...site, mode: 'retire', annotation_id, revision, idempotency_key: key() }
  assert.equal((await sibling.call(save, retire)).error, 'annotation_conflict')
  const stale = await analyst.call(save, retire)
  const edit = { ...create, mode: 'replace', annotation_id, revision, day: from, text: 'Corrected timing', idempotency_key: key() }
  const change = await analyst.call(save, edit)
  assert.equal((await decide(app, change.pending)).state, 'executed')
  assert.equal((await decide(app, stale.pending)).state, 'refused')
  assert.deepEqual(await chart(), [[from, edit.text]])
  assert.deepEqual(await analyst.call(save, create), result.structuredContent)
  const updated = await analyst.call(save, edit)
  assert.notEqual(updated.revision, revision)
  await company.policy(live('review'))
  assert.equal((await analyst.call(save, { ...retire, idempotency_key: key() })).error, 'annotation_conflict')
  const next = () => ({ ...retire, revision: updated.revision, idempotency_key: key() })
  await company.policy(live('approval'))
  const pending = await analyst.call(save, next())
  await grant('analyst', other)
  await withheld(send(analyst, save, create), 'forbidden', ...hidden, annotation_id)
  assert.equal((await decide(app, pending.pending)).state, 'refused')
  await grant('viewer', site_id)
  assert.deepEqual(await tools(analyst), [])
  await grant('analyst', site_id)
  await app.inspectDb.prepare("INSERT INTO vane_agency_sites VALUES(?,'client')").bind(site_id).run()
  await app.inspectDb.prepare("INSERT INTO vane_agency_members VALUES('analyst','client')").run()
  assert.deepEqual(await tools(analyst), [])
  assert.equal((await analyst.call(save, next())).error, 'insufficient_scope')
  await app.inspectDb.prepare("DELETE FROM vane_agency_members WHERE operator_id='analyst'").run()
  await company.policy(live('review'))
  const removed = await analyst.call(save, next())
  assert.equal(removed.mode, 'retire')
  assert.deepEqual(await chart(), [])
  assert.deepEqual((await inspect()).annotations, [])
  assert.ok(!JSON.stringify(await analyst.call(save, edit)).includes(edit.text))
  const { reviews } = await ownerRead(app, '/agents/api/reviews')
  assert.equal(reviews.length, 1)
  assert.equal((await app.post('/agents/api/reviews/' + reviews[0].id + '/reviewed', {}, app.owner)).status, 200)
  const audit = await ownerRead(app, '/agents/api/audit')
  const native = (await ownerRead(app, '/api/vane/audit')).filter(row => row.action.startsWith('agent.annotation.'))
  assert.equal(native.length, 3)
  const done = audit.rows.filter(row => row.tool === save && row.outcome === 'done')
  assert.deepEqual(done.map(row => row.operation_id).sort(), native.map(row => JSON.parse(row.detail).operation).sort())
  for (const record of [audit, native, reviews, await ownerRead(app, '/agents/api/approvals')])
    for (const value of [text, edit.text]) assert.ok(!JSON.stringify(record).includes(value))
  assert.deepEqual(app.egress, [])
})

test('Holds, current policy, erasure and revocation fence manual notes and preserve independent native markers', async t => {
  const ring = await businessRing(), app = await installation({ vars: ring.vars })
  t.after(() => app.close())
  await app.clock(Date.parse(to + 'T12:00Z'))
  const site_id = await app.addSite({ paths: [] })
  const company = await companyAgent(app, ring), consent = key(), client = await company.connect({ scope, consent })
  const revoked = { agents: [], consents: [consent] }
  const range = { site_id, from, to }
  const { origin, site_version, history_version } = await client.call(list, range)
  const site = { site_id, origin, site_version, history_version }
  const create = { ...site, mode: 'create', day, text, idempotency_key: key() }
  const form = operation => app.form({ operation, siteId: site_id }, app.owner)
  const statsKey = await app.form({ operation: 'apikey.create', kind: 'stats', label: 'Stats', ['site_' + site_id]: 'on' }, app.owner)
  const bearer = (await statsKey.text()).match(/data-api-key>(vane_k_[0-9a-f]{64})</)[1]
  const rpc = async name => {
    const r = await app.request('/api/v1/mcp', { method: 'POST', headers: { authorization: 'Bearer ' + bearer,
      'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: create } }) })
    return r.json()
  }
  assert.equal((await rpc('add_annotation')).result.structuredContent.error, 'grant_required')
  for (const tool of [save, list]) assert.equal((await rpc(tool)).error.code, -32602)
  const hook = (await (await form('annotation-hook.create')).text()).match(/data-annotation-secret>(vane_ah_[0-9a-f]{64})</)[1]
  const sent = await app.request('/api/vane/annotations', { method: 'POST', headers: { authorization: 'Bearer ' + hook,
    'content-type': 'application/json' }, body: JSON.stringify({ siteId: site_id, id: 'release', kind: 'deploy', at: day + 'T12:00Z', title: 'Deploy evidence' }) })
  assert.equal(sent.status, 201)
  assert.equal((await app.form({ operation: 'annotation.add', siteId: site_id, day, text: 'Owner note' }, app.owner)).status, 303)
  const native = async () => (await ownerRead(app, '/api/vane/summary?siteId=' + site_id + '&from=' + from + '&to=' + to)).annotations
  const records = await native()
  assert.deepEqual(records.map(n => n.kind).sort(), ['deploy','note'])
  assert.deepEqual((await client.call(list, range)).annotations, [])
  const attempts = await Promise.all([client.call(save, create), client.call(save, create)])
  const saved = await client.call(save, create)
  assert.ok(saved.annotation_id, saved.error)
  assert.ok(attempts.some(result => result.annotation_id === saved.annotation_id))
  for (const result of attempts) {
    if (result.isError) assert.equal(result.error, 'call_in_progress')
    else assert.deepEqual(result, saved)
  }
  assert.deepEqual((await native()).filter(n => n.text === text).map(n => n.id), [saved.annotation_id])
  assert.equal((await ownerRead(app, '/api/vane/audit')).filter(row => row.action === 'agent.annotation.create').length, 1)
  assert.equal((await client.call(save, { ...create, text: 'Another launch' })).error, 'idempotency_conflict')
  const retire = () => ({ ...site, mode: 'retire', annotation_id: saved.annotation_id, revision: saved.revision, idempotency_key: key() })
  for (const record of records) assert.equal((await client.call(save, { ...retire(), annotation_id: record.id })).error, 'annotation_conflict')
  const hidden = [site_id, origin, text, saved.annotation_id]
  const reader = await company.connect({ scope: 'vane:read vane:rollup' })
  const other = await app.addSite({ origin: 'https://west.example' })
  const rollup = await reader.call('vane.rollups.create', { name: 'All traffic', site_ids: [site_id, other], idempotency_key: key() })
  assert.ok(rollup.rollup_id, rollup.error)
  const totals = await reader.call('vane.rollups.read', { rollup_id: rollup.rollup_id, from, to })
  assert.ok(!totals.isError)
  for (const value of [text, saved.annotation_id, 'Owner note', 'Deploy evidence']) assert.ok(!JSON.stringify(totals).includes(value))
  const denied = async (actor, code) => {
    await withheld(send(actor, list, range), code, ...hidden)
    for (const args of [create, retire()]) await withheld(send(actor, save, args), code, ...hidden)
  }
  const pause = async paused => assert.equal((await app.post('/agents/api/pause', { paused }, app.owner)).status, 200)
  await pause(true)
  await denied(client, 'agents_paused')
  await pause(false)
  await company.policy(autonomousPolicy(), { paused: true })
  await denied(client, 'agents_paused')
  await company.policy(live('blocked'))
  await withheld(send(client, save, create), 'policy_blocked', ...hidden)
  await company.policy(policy('blocked', 'destructive'))
  await withheld(send(client, save, retire()), 'policy_blocked', ...hidden)
  assert.deepEqual((await client.call(list, range)).annotations.map(n => n.text), [text])
  await company.policy(live('approval'))
  const claims = { jti: key(), exp: Math.floor(Date.now()/1000) + 300 }
  const retired = await company.connect({ scope, ...claims })
  const hold = await retired.call(save, retire())
  await company.retire(claims)
  await denied(retired, 'unauthenticated')
  assert.equal((await decide(app, hold.pending)).state, 'refused')
  const pending = await client.call(save, retire())
  await company.policy(autonomousPolicy(), { revoked })
  await denied(client, 'unauthenticated')
  assert.equal((await decide(app, pending.pending)).state, 'refused')
  const fresh = await company.connect({ scope, consent: key() })
  await company.policy(policy('approval'), { revoked })
  const ask = requestState => send(fresh, list, range, requestState)
  const held = await withheld(ask(), 'approval_required', ...hidden)
  assert.equal((await decide(app, approvalId(held))).state, 'executed')
  const read = async () => (await ask(held.requestState)).body.result
  const prior = await read()
  assert.deepEqual(prior.structuredContent.annotations.map(n => n.text), [text])
  const erase = await app.post('/api/vane/commands', { command: 'history.erase', input: { siteId: site_id } }, app.owner)
  assert.equal((await app.form({ operation: 'proposal.approve', id: (await erase.json()).id }, app.owner)).status, 303)
  await app.restart()
  const after = await read()
  assert.deepEqual(after._meta[receipt], prior._meta[receipt])
  assert.deepEqual(after.structuredContent.annotations, [])
  assert.deepEqual(await native(), records)
  await company.policy(autonomousPolicy(), { revoked })
  assert.equal((await fresh.call(save, retire())).error, 'annotation_conflict')
  assert.equal((await fresh.call(save, { ...create, idempotency_key: key(), history_version: after.structuredContent.history_version })).error, 'annotation_conflict')
  await company.stop()
  await app.restart()
  await denied(fresh, 'unauthenticated')
  assert.deepEqual(await native(), records)
  assert.deepEqual(app.egress, [])
})
