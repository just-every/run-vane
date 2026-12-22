import test from 'node:test'
import assert from 'node:assert/strict'
import { installation } from './harness.mjs'
import { businessRing, companyAgent } from './agent-door/business.mjs'
import { approvalId, decide, decision, ownerRead, policy, receipt, withheld } from './agent-door/decisions.mjs'
import { autonomousPolicy } from '../src/modules/agent-door/conformance/crypto.mjs'
import { listEvents } from '../src/modules/agent-door/events.ts'
import { operatorAuthPeople } from '../src/modules/agent-door/operator-people.ts'

const sites = 'vane.sites.list'
const query = 'vane.stats.query'
const scope = 'vane:read vane:goals'
const modern = '2026-07-28'

test('An approved read retains the original decision and counts usage once. Only successful calls disclose current numbers', async t => {
  const ring = await businessRing(), app = await installation({ vars: ring.vars })
  t.after(() => app.close())
  const company = await companyAgent(app, ring)
  const client = await company.connect({ scope })
  const send = (requestState, version) => client.exchange('tools/call', { name: sites, arguments: {}, requestState }, version)
  const hidden = (code, state, version) => withheld(send(state, version), code, 'measure', 'sites":', 'Hidden branch')
  const add = n => app.addSite({ name: 'Hidden branch ' + n, origin: 'https://site-' + n + '.example' })
  for (let i = 0; i < 3; i++) await add(i)
  await company.policy(policy('approval'))
  const rejected = await hidden('approval_required')
  assert.equal((await decide(app, approvalId(rejected), 'reject')).state, 'rejected')
  await hidden('approval_rejected', rejected.requestState)
  const held = await hidden('approval_required', undefined, modern)
  assert.equal(held.resultType, 'input_required')
  assert.deepEqual(held._meta[decision].classes.map(c => c.facts), [{}])
  const id = approvalId(held)
  assert.ok(id && held.requestState)
  await app.restart()
  assert.equal(approvalId(await hidden('approval_required', held.requestState)), id)
  const approved = await decide(app, id)
  assert.equal(approved.state, 'executed')
  assert.equal(approved.classes[0].facts.measure, 3)
  const retry = async n => {
    const { body: { result } } = await send(held.requestState, modern)
    assert.equal(result.structuredContent.sites.length, n)
    assert.equal(result._meta[decision].classes[0].facts.measure, n)
    const original = result._meta[receipt]
    assert.equal(original.approval_id, id)
    assert.equal(original.decision.id, approved.decision_id)
    assert.equal(original.decision.revision, approved.revision)
    assert.equal(original.decision.disposition, 'approval')
    assert.equal(original.decision.classes[0].facts.measure, 3)
    assert.notEqual(original.decision.id, result._meta[decision].id)
    return original
  }
  const first = await retry(3)
  await add(3)
  assert.deepEqual(await retry(4), first)
  // The approved read follows the policy in force when it is collected.
  await company.policy(policy('blocked'))
  await hidden('policy_blocked')
  await hidden('policy_blocked', held.requestState)
  await company.policy(autonomousPolicy())
  assert.deepEqual(await retry(4), first)
  // A Stop withdraws the saved read for good.
  await company.policy(autonomousPolicy(), { paused: true })
  for (const state of [undefined, held.requestState]) await hidden('agents_paused', state)
  await company.policy(autonomousPolicy())
  await hidden('approval_authority_lost', held.requestState)
  // Vane does not publish events. Also exercise Base's actual retained event
  // projection on this installation's D1 with the original native sponsor.
  const db = app.inspectDb
  const { rows, differs_from_policy } = await ownerRead(app, '/agents/api/audit')
  assert.equal(differs_from_policy, 0)
  const original = rows.find(row => row.id === approved.decision_id)
  assert.equal(original.classes[0].facts.measure, 3)
  assert.ok(rows.some(row => row.code === 'policy_blocked' && row.classes[0].facts.measure === 4))
  assert.ok(rows.some(row => row.code === 'agents_paused' && row.classes[0].facts.measure === 4))
  const usage = await db.prepare('SELECT classes FROM agent_door_usage').all()
  assert.deepEqual(usage.results.map(r => JSON.parse(r.classes)[0].facts.measure), [3])
  const people = operatorAuthPeople({ db })
  const { events } = await listEvents({ options: { db, origin: app.origin, people } }, { person: await people.person(original.sponsor.id) }, undefined, 100)
  const changes = events.filter(event => event.type.startsWith('approval.'))
  assert.equal(changes.length, 4)
  for (const event of changes) assert.deepEqual(event.classes, [{ class: 'standard' }])
  await withheld(client.exchange('tools/call', { name: 'vane.events.list', arguments: {} }), 'capability_not_declared', 'measure')
  await company.stop()
  await hidden('unauthenticated', held.requestState)
  assert.deepEqual(app.egress, [])
})

test('Losing one site closes Stats and goal retries and keeps both native queues private', async t => {
  const ring = await businessRing(), app = await installation({ vars: ring.vars })
  t.after(() => app.close())
  const db = app.inspectDb, email = 'analyst@example.test'
  await db.prepare("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES('reader',?,'Analyst','member','active',1)").bind(email).run()
  const site_id = await app.addSite({ paths: [] }), other = await app.addSite({ origin: 'https://other.example' })
  const select = async id => assert.equal((await app.form({ operation: 'team.grant', operatorId: 'reader',
    role: 'analyst', scope: 'selected', ['site_' + id]: 'on' }, app.owner)).status, 303)
  await select(site_id)
  const company = await companyAgent(app, ring, { team: [email] })
  const client = await company.as(email).connect({ scope })
  const list = 'vane.goals.list', save = 'vane.goals.save'
  const { origin, site_version } = await client.call(list, { site_id })
  const goal = 'privatesale', path = '/private-success', campaign = 'private-launch'
  const change = { site_id, origin, site_version, mode: 'create', goal, rule: { kind: 'page', path }, idempotency_key: crypto.randomUUID() }
  const stats = { site_id, from: '2026-03-01', to: '2026-03-02', goal, filters: ['utm_campaign:is:' + campaign] }
  const secrets = [site_id, origin, goal, path, campaign, stats.from]
  const send = (name, args, requestState) => client.exchange('tools/call', { name, arguments: args, requestState })
  const hold = async (name, args) => {
    const held = await withheld(send(name, args), 'approval_required', ...secrets)
    assert.equal((await decide(app, approvalId(held))).state, 'executed')
    return held
  }
  await company.policy(policy('approval', 'live'))
  const held = await hold(save, change)
  const original = (await send(save, change)).body.result
  assert.equal(original._meta[receipt].decision.id, held._meta[decision].id)
  assert.equal(original.structuredContent.goal, goal)
  await company.policy(policy('blocked', 'live'))
  await withheld(send(save, change), 'policy_blocked', ...secrets, original._meta[receipt].id, 'measure', 'Vane conversion goals')
  await company.policy(policy('review'))
  const retry = (await send(save, change)).body.result
  assert.equal(retry._meta[decision].disposition, 'autonomous')
  assert.notEqual(retry._meta[decision].revision, original._meta[receipt].decision.revision)
  assert.deepEqual(retry._meta[receipt], original._meta[receipt])
  assert.deepEqual(retry.structuredContent, original.structuredContent)
  for (const [name, args] of [[list, { site_id }], [query, stats]]) {
    const result = (await send(name, args)).body.result
    assert.ok(result._meta['com.runeditrun/review'])
  }
  await company.policy(policy('approval'))
  const read = await hold(query, stats)
  const goals = await hold(list, { site_id })
  const visible = (await send(list, { site_id }, goals.requestState)).body.result
  assert.ok(visible.structuredContent.goals.some(g => g.goal === goal))
  assert.equal(visible._meta[receipt].decision.id, goals._meta[decision].id)
  const history = async () => {
    const { approvals } = await ownerRead(app, '/agents/api/approvals')
    const { reviews } = await ownerRead(app, '/agents/api/reviews')
    assert.equal(approvals.length, 3)
    assert.equal(reviews.length, 2)
    for (const row of [...approvals, ...reviews]) {
      assert.match(row.summary.items[1], /^Selection SHA-256 [a-f0-9]{64}$/)
      for (const value of secrets) assert.ok(!JSON.stringify(row).includes(value))
    }
    return { approvals, reviews }
  }
  const before = await history()
  const archive = await app.archive()
  assert.ok(!Object.keys(archive.payload.tables).some(name => name.startsWith('agent_door_')))
  assert.ok(!JSON.stringify(archive).includes('businessAuthority'))
  await select(other)
  await app.restart()
  for (const [name, args, state] of [[list, { site_id }, goals.requestState], [query, stats, read.requestState], [save, change]]) {
    await withheld(send(name, args, state), 'forbidden', ...secrets, original.structuredContent.proposal_id)
  }
  assert.deepEqual(await history(), before)
  assert.equal((await ownerRead(app, '/api/vane/proposals')).filter(p => p.command === 'site.configure').length, 1)
  assert.deepEqual(app.egress, [])
})

test('Maintenance expires the hold and drops the completed read binding without changing the receipt', async t => {
  const ring = await businessRing(), app = await installation({ vars: ring.vars, movableTime: true })
  t.after(() => app.close())
  const company = await companyAgent(app, ring)
  // The company chose an hour: that shorter wait still wins over the thirty days.
  await company.policy(policy('approval'))
  const client = await company.connect({ scope })
  const ask = () => client.rpc('tools/call', { name: sites, arguments: {} })
  const done = await ask(), pending = await ask()
  assert.equal((await decide(app, approvalId(done))).state, 'executed')
  const state = async () => (await app.inspectDb.prepare(`SELECT state, json_type(saved,'$.businessAuthority') AS binding
    FROM agent_door_approvals ORDER BY rowid`).all()).results
  const result = () => app.inspectDb.prepare("SELECT result FROM agent_door_approvals WHERE id=?").bind(approvalId(done)).first('result')
  const saved = await result()
  assert.ok(JSON.parse(saved).receipt.id)
  assert.deepEqual(await state(), [{ state: 'executed', binding: 'object' }, { state: 'pending', binding: 'object' }])
  // The asking bearer expires first. The request does not.
  await app.later(6 * 60000)
  await app.scheduled()
  assert.deepEqual(await state(), [{ state: 'executed', binding: 'object' }, { state: 'pending', binding: 'object' }])
  await app.later(55 * 60000)
  await app.scheduled()
  await company.policy(policy('approval'))
  assert.equal(await result(), saved)
  assert.deepEqual(await state(), [{ state: 'executed', binding: null }, { state: 'expired', binding: null }])
  const fresh = await company.connect({ scope })
  for (const [call, code] of [[done, 'approval_unbound'], [pending, 'approval_expired']])
    await withheld(fresh.exchange('tools/call', { name: sites, arguments: {}, requestState: call.requestState }), code, 'measure')
  assert.deepEqual(app.egress, [])
})
