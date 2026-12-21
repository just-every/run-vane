import test from 'node:test'
import assert from 'node:assert/strict'
import { fixture, goalSave, key, live, stats } from './agent-door/management.mjs'
import { decision, ownerRead, receipt } from './agent-door/decisions.mjs'
import { custom, prepare } from './agent-door/capacity.mjs'

const list = 'vane.goals.list'
const twenty = Array.from({ length: 20 }, (_, i) => `match-${i}=/offer${i % 2 ? '@65' : '**'}`)

async function measure(f, names) {
  const { app, site_id, client, origin } = f
  await app.clock(Date.parse('2026-03-02T12:00Z'))
  const event = app.event(site_id, { path: '/offer' })
  assert.equal((await app.collect(event)).status, 202)
  assert.equal((await app.collect(event)).status, 200)
  await app.clock(Date.parse('2026-03-02T12:01Z'))
  for (const scroll of [50, 80, 80]) {
    const response = await app.post('/api/vane/engage', { siteId: site_id, id: event.id, scroll }, '', { origin })
    assert.equal(response.status, 202, await response.text())
  }
  await app.clock(Date.parse('2026-03-04T12:00Z'))
  const dates = { from: '2026-03-02', to: '2026-03-03' }
  const filter = 'goal:is:' + names.at(-1)
  const params = new URLSearchParams({ siteId: site_id, ...dates, goal: names.at(-1), filter })
  const report = await ownerRead(app, '/api/vane/summary?' + params)
  assert.deepEqual([report.pageviews, report.goals, report.visits], [1, names.length, 1])
  assert.deepEqual(report.goalBreakdown.map(g => [g.label,g.count,g.converters]).sort(), names.map(n => [n,1,1]).sort())
  const totals = await client.call(stats, { site_id, ...dates, imported: 'off', filters: [filter], metrics: ['visits'] })
  assert.equal(totals.results.visits, 1)
  for (const goal of [names[0], names[1], names.at(-1)]) {
    const read = await client.call(stats, { site_id, ...dates, goal, filters: ['entry:is:/offer'] })
    assert.deepEqual([read.status, read.value, read.definition.revision], ['complete', 1, 1])
  }
}

test('Native analyst prepares rule 21 for owner approval and round trips mixed settings', async t => {
  const f = await fixture(t)
  const { app, client, site_id } = f
  await prepare(f, twenty)
  const lines = [...twenty, 'last-page=/offer']
  await prepare(f, lines)
  const snapshot = await client.call(list, { site_id })
  assert.equal(snapshot.goals.length, 51)
  await measure(f, lines.map(line => line.split('=')[0]))
  const html = await (await app.request('/app/sites/' + site_id + '?section=settings',
    { headers: { cookie: await f.nativeSession() } })).text()
  assert.match(html, /50 page and scroll goals combined/)
  const rendered = html.match(/<textarea name="goals"[^>]*>([^<]*)<\/textarea>/)[1].split('\n')
  assert.deepEqual([...rendered].sort(), [...lines].sort())
  await prepare(f, rendered)
  assert.deepEqual((await client.call(list, { site_id })).goals, snapshot.goals)
  assert.deepEqual(app.egress, [])
})

test('Delegated analyst adds scroll rule 21 under review and corrects it without changing earlier outcomes', async t => {
  const f = await fixture(t)
  const { app, client, old, company, site_id, other, rights, history } = f
  await prepare(f, twenty)
  const agent = await f.optIn({ goals: 'on' })
  await company.policy(live(agent, 'review'))
  const tools = (await client.rpc('tools/list')).tools
  assert.match(tools.find(tool => tool.name === list).description, /50 page and scroll/)
  const before = await client.call(list, { site_id })
  const access = await rights()
  assert.ok(access.goals && !access.funnels && !access.retire_goals)
  assert.equal(before.goals.length, 50)
  const create = { ...f.goal(access.delegation_revision, 'deep'), site_version: before.site_version,
    rule: { kind: 'scroll', path: '/offer', depth: 75 } }
  const send = args => client.exchange('tools/call', { name: goalSave, arguments: args })
  assert.equal((await old.call(goalSave, create)).error, 'insufficient_scope')
  assert.equal((await client.call(goalSave, { ...create, site_id: other, idempotency_key: key() })).error, 'forbidden')
  const wrong = await f.sponsor.connect({ scope: 'vane:read vane:goals vane:manage', aud: app.origin + '/api/v1/mcp' })
  assert.equal((await wrong.call(goalSave, create)).status, 401)
  await send(create) // response lost
  await app.restart()
  await app.clock(Date.parse('2026-03-01T13:00Z'))
  const replay = (await send(create)).body.result
  assert.equal(replay._meta[decision].disposition, 'review')
  assert.deepEqual((await send(create)).body.result._meta[receipt], replay._meta[receipt])
  assert.equal((await client.call(goalSave, { ...create, goal: 'late', idempotency_key: key() })).error, 'goal_conflict')
  const current = await client.call(list, { site_id })
  assert.equal(current.site_version, before.site_version + 1)
  assert.deepEqual(current.goals.filter(g => g.goal !== 'deep'), before.goals)
  const { rule, ...retire } = create
  assert.equal((await client.call(goalSave, { ...retire, mode: 'retire', site_version: current.site_version,
    idempotency_key: key() })).error, 'forbidden')
  const changes = await history()
  assert.equal(changes.length, 2)
  const delegated = changes.find(p => p.id === replay.structuredContent.proposal_id)
  assert.equal(delegated.approved_by, null)
  const { authority } = JSON.parse(delegated.payload_json)
  assert.deepEqual([authority.agent, authority.sponsor, authority.approvers], [agent, 'manager', []])
  const audit = await ownerRead(app, '/agents/api/audit')
  assert.equal(audit.rows.filter(r => r.operation_id === authority.operation && r.outcome === 'done').length, 1)
  assert.equal((await ownerRead(app, '/agents/api/reviews')).reviews.length, 1)
  await measure(f, [...twenty.map(line => line.split('=')[0]), 'deep'])
  const edit = { ...create, site_version: current.site_version, mode: 'replace',
    rule: { kind: 'page', path: '/later' }, idempotency_key: key() }
  const saved = await client.call(goalSave, edit)
  assert.deepEqual(saved.rule, edit.rule, saved.error)
  const read = await client.call(stats, { site_id, goal: 'deep', from: '2026-03-02', to: '2026-03-03' })
  assert.deepEqual([read.value, read.definition.revision, read.definition.current_revision], [1,1,2])
  const config = (await ownerRead(app, '/api/vane/sites')).find(s => s.id === site_id).config
  assert.deepEqual(config.customGoals, custom)
  assert.equal(config.publicReports?.length ?? 0, 0)
  for (const table of ['vane_report_subscriptions', 'vane_report_sends', 'vane_share_links', 'vane_alerts',
    'vane_chat_schedules', 'vane_number_events', 'vane_webhook_deliveries'])
    assert.equal(await app.inspectDb.prepare('SELECT count(*) n FROM ' + table).first('n'), 0, table)
  assert.deepEqual(app.sentMail, [])
  await f.revoke()
  assert.equal((await client.call(goalSave, edit)).error, 'forbidden')
  assert.equal((await history()).length, 3)
  assert.deepEqual(app.egress, [])
})

test('At the combined limit a delegated edit can change kinds but cannot add rule 51', async t => {
  const f = await fixture(t)
  const { app, company, client, site_id, rights, history } = f
  const lines = Array.from({ length: 50 }, (_, i) => `item-${i}=/offer${i % 2 ? '@60' : ''}`)
  await prepare(f, lines)
  await company.policy(live(await f.optIn({ goals: 'on' }), 'autonomous'))
  const inspect = () => client.call(list, { site_id })
  const full = await inspect()
  assert.equal(full.goals.length, 80) // includes the 30 separate custom goals
  await measure(f, lines.map(line => line.split('=')[0]))
  const extra = { ...f.goal((await rights()).delegation_revision, 'extra'), site_version: full.site_version }
  assert.equal((await client.call(goalSave, extra)).error, 'goals')
  assert.deepEqual(await inspect(), full)
  const edit = { ...extra, goal: 'item-49', mode: 'replace', idempotency_key: key() }
  const result = await client.call(goalSave, edit)
  assert.deepEqual(result.rule, edit.rule, result.error)
  const after = await inspect()
  const other = view => view.goals.filter(g => g.goal !== edit.goal)
  assert.deepEqual(other(after), other(full))
  assert.equal(after.goals.find(g => g.goal === edit.goal).revision, 2)
  assert.equal((await history()).length, 2)
  assert.deepEqual(app.egress, [])
})
