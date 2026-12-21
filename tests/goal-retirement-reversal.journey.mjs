import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fixture, goalSave, key, live, scope, stats } from './agent-door/management.mjs'
import { ownerRead, receipt, withheld } from './agent-door/decisions.mjs'
import { autonomousPolicy } from '../src/modules/agent-door/conformance/crypto.mjs'

test('Retained .42 keeps old rights and results, return recovers one reviewed retirement', async t => {
  const parent = process.env.VANE_42_ROOT
  assert.ok(parent, 'Supply the unchanged .42 build, package.json and migrations in VANE_42_ROOT')
  assert.equal(JSON.parse(await readFile(join(parent, 'package.json'))).version, '0.1.42')
  const directory = 'migrations/core'
  const files = await readdir(directory)
  assert.deepEqual((await readdir(join(parent, directory))).sort(), files.sort())
  for (const file of files) assert.deepEqual(await readFile(join(parent, directory, file)), await readFile(join(directory, file)))
  const { app, client, sponsor, company, site_id, origin, rights, optIn, revoke, goal, visit, history, range } =
    await fixture(t, { initialRoot: parent })
  const agent = await optIn() // .42 grants both goals and funnels
  const prior = (await rights()).delegation_revision
  const first = goal(prior)
  const created = await client.call(goalSave, first)
  assert.ok(created.proposal_id)
  await visit(1, ['/private-done'])
  const args = revision => ({ site_id, origin, site_version: created.site_version, mode: 'retire',
    goal: first.goal, delegation_revision: revision, idempotency_key: key() })
  const call = request => client.exchange('tools/call', { name: goalSave, arguments: request })
  const claims = { jti: key(), exp: Math.floor(Date.now()/1000) + 300 }
  const retired = await sponsor.connect({ scope, ...claims })
  await company.retire(claims)
  const consent = key(), withdrawn = await sponsor.connect({ scope, consent })
  const revoked = { agents: [], consents: [consent] }
  const load = async (build, policy = live(agent, 'review')) => {
    await company.policy(autonomousPolicy(), { paused: true, revoked })
    await app.switchBuild(build)
    await app.clock(Date.parse('2026-03-05T13:00Z'))
    assert.deepEqual((await client.rpc('tools/list')).tools, [])
    await company.policy(policy, { revoked })
    for (const caller of [retired, withdrawn]) assert.equal((await caller.rpc('tools/list')).status, 401)
  }
  await load('dist', autonomousPolicy())
  assert.deepEqual(await rights(), { site_id, origin, goals: true, funnels: true, retire_goals: false, delegation_revision: prior })
  await withheld(call(args(prior)), 'forbidden', prior, first.goal)
  assert.deepEqual(await client.call(goalSave, first), created)
  await company.policy(live(agent, 'review'), { revoked })
  await revoke()
  await optIn({ goals: 'on', retireGoals: 'on' })
  const revision = (await rights()).delegation_revision
  const request = args(revision)
  const saved = (await call(request)).body.result
  assert.equal(saved.structuredContent.rule, null)
  const snapshot = async () => ({
    changes: await history(),
    reviews: (await ownerRead(app, '/agents/api/reviews')).reviews.map(r => r.id),
    audit: (await ownerRead(app, '/api/vane/audit')).filter(r => r.action === 'agent.goal.retire'),
    settings: await client.call('vane.goals.list', { site_id }),
    visits: (await client.call(stats, { ...range, metrics: ['visits'], filters: ['goal:is:' + first.goal], imported: 'off' })).results.visits,
  })
  const recorded = await snapshot()
  assert.deepEqual([recorded.changes.length, recorded.reviews.length, recorded.audit.length, recorded.settings.goals, recorded.visits],
    [2, 1, 1, [], 1])
  await load(join(parent, 'dist'))
  assert.equal((await rights()).retire_goals, undefined)
  await withheld(call(request), 'invalid_arguments', first.goal, revision)
  assert.deepEqual(await snapshot(), recorded)
  await load('dist')
  assert.equal((await rights()).retire_goals, true)
  assert.deepEqual((await call(request)).body.result._meta[receipt], saved._meta[receipt])
  assert.deepEqual(await snapshot(), recorded)
  assert.equal((await client.call(stats, { ...range, goal: first.goal })).value, 1)
  await load(join(parent, 'dist'))
  await revoke()
  await optIn()
  await load('dist')
  assert.equal((await rights()).retire_goals, false)
  await withheld(call(request), 'forbidden', revision, saved.structuredContent.proposal_id)
  assert.deepEqual(await history(), recorded.changes)
  assert.deepEqual(app.egress, [])
})
