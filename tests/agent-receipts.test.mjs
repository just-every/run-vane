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
  // What a held read hands over for the owner's Today says one read, never how many sites it would list.
  const oneRead = async reply => JSON.parse(JSON.stringify(await reply).replace(/(\\*)"measure\1":1(?!\d)/g, ''))
  const hidden = (code, state, version) => withheld(oneRead(send(state, version)), code, 'measure', 'sites":', 'Hidden branch')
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

test('A change that waits for the owner is on their Today in the Business until it is answered, withdrawn or too late', async t => {
  const ring = await businessRing(), app = await installation({ vars: ring.vars })
  t.after(() => app.close())
  const db = app.inspectDb, email = 'analyst@example.test'
  await db.prepare("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES('reader',?,'Analyst','member','active',1)").bind(email).run()
  const site_id = await app.addSite({ paths: [] })
  assert.equal((await app.form({ operation: 'team.grant', operatorId: 'reader', role: 'analyst', scope: 'selected', ['site_' + site_id]: 'on' }, app.owner)).status, 303)
  const company = await companyAgent(app, ring, { team: [email] })
  const list = 'vane.goals.list', save = 'vane.goals.save', brief = 'vane.growth.brief'
  const owner = await company.connect({ scope }), analyst = await company.as(email).connect({ scope })
  const { origin, site_version } = await owner.call(list, { site_id })
  const change = goal => ({ site_id, origin, site_version, mode: 'create', goal, rule: { kind: 'page', path: '/private-' + goal }, idempotency_key: crypto.randomUUID() })
  const goals = async () => (await owner.call(list, { site_id })).goals.map(g => g.goal)
  const before = await goals()
  await company.policy(policy('approval', 'live'))
  const send = (client, name, args) => client.exchange('tools/call', { name, arguments: args })
  const put = result => result._meta['com.runeditrun/business-request'] ?? result._meta['com.runeditrun/error']?.business_request
  const hold = async (args, name = save) => {
    const result = await withheld(send(owner, name, args), 'approval_required', site_id, origin, 'private-')
    const request = put(result)
    assert.equal(request.tool, 'native_approval.reference')
    assert.equal(request.arguments.id, approvalId(result))
    return request.arguments
  }

  // The agent passes on ids only. The Business reads what is asked, for this owner alone, and reading changes nothing.
  const join = change('join'), first = await hold(join)
  assert.deepEqual(await hold(join), first)
  const open = await company.today(first)
  assert.deepEqual([open.status, open.state, open.standing, open.path], [200, 'pending', false, '/agents/approvals/' + first.id])
  assert.deepEqual([open.ask.title, open.classes[0].class], ['Create, correct or retire one site goal', 'live'])
  for (const value of [site_id, origin, '/private-']) assert.ok(!JSON.stringify(open).includes(value))
  for (const claims of [{ owner: 'another' }, { business: 'another' }, { manager: 'another' }, { decision: crypto.randomUUID() }])
    assert.equal((await company.today(first, claims)).status, 404)
  assert.equal((await company.today(first, { sub: crypto.randomUUID() })).status, 401)
  assert.deepEqual(await goals(), before)

  // A yes carries it out once and closes it there too. A no and a missed deadline close theirs.
  assert.equal((await decide(app, first.id)).state, 'executed')
  const done = await company.today(first)
  assert.deepEqual([done.state, 'ask' in done], ['executed', false])
  assert.deepEqual((await goals()).sort(), [...before, 'join'].sort())
  const current = (await owner.call(list, { site_id })).site_version
  const refused = await hold({ ...change('trial'), site_version: current }), late = await hold({ ...change('demo'), site_version: current })
  await decide(app, refused.id, 'reject')
  assert.equal((await company.today(refused)).state, 'rejected')
  assert.equal((await company.today(late)).state, 'pending')
  await db.prepare("UPDATE agent_door_approvals SET saved=json_set(saved,'$.expires_at','2026-01-01T00:00:00.000Z') WHERE id=?").bind(late.id).run()
  assert.equal((await company.today(late)).state, 'ended')
  await app.scheduled()
  assert.equal((await company.today(late)).state, 'ended')

  // A policy that now forbids the change ends the request. A request of somebody who is not the owner is not theirs to put there.
  const forbidden = await hold({ ...change('plan'), site_version: current })
  await company.policy(policy('blocked', 'live'))
  assert.equal((await company.today(forbidden)).state, 'ended')
  await company.policy(policy('approval', 'live'))
  assert.equal((await company.today(forbidden)).state, 'pending')
  const theirs = await withheld(send(analyst, save, { ...change('other'), site_version: current }), 'approval_required')
  assert.equal(put(theirs), undefined)

  // Vane writes to nobody's customers, so no tool asks for a lasting yes. Every other held call reaches Today the same way.
  const tools = (await owner.rpc('tools/list')).tools
  assert.ok(tools.length && tools.every(tool => !tool._meta?.['com.runeditrun/standing']))
  await company.policy(policy('approval'))
  const week = await hold({ site_id, idempotency_key: crypto.randomUUID() }, brief)
  assert.equal((await company.today(week)).ask.title, 'Read the weekly growth brief')
  assert.equal((await decide(app, week.id)).state, 'executed')
  assert.equal((await company.today(week)).state, 'executed')
  await company.stop()
  assert.equal((await company.today(forbidden)).status, 404)
})
