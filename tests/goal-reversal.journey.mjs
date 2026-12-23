import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFile, readdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fixture, goalSave, key, live, scope, stats } from './agent-door/management.mjs'
import { ownerRead, receipt, withheld } from './agent-door/decisions.mjs'

const { unstable_splitSqlQuery: split } = createRequire(import.meta.url)('wrangler')
const delta = ['0137_agent_standing_approvals.sql', '0138_business_open.sql']

test('Isolated .44 keeps more than twenty active rules, retired results and original decisions through return', async t => {
  const parent = process.env.VANE_STATS_ROOT
  assert.ok(parent, 'Set VANE_STATS_ROOT to the clean built 0.1.44 release')
  const git = (...args) => execFileSync('git', ['-C', parent, ...args], { encoding: 'utf8' }).trim()
  assert.equal(git('rev-parse', 'HEAD'), '8ae3ebff1156f656e145c5cca60bdee754186ceb')
  assert.equal(git('status', '--porcelain'), '')
  const directory = 'migrations/core'
  const files = (await readdir(directory)).sort()
  const oldFiles = (await readdir(join(parent, directory))).sort()
  assert.equal(oldFiles.at(-1), '0136_vane_management.sql')
  assert.deepEqual(files, [...oldFiles, ...delta])
  for (const file of oldFiles) assert.deepEqual(await readFile(join(parent, directory, file)), await readFile(join(directory, file)))
  const { app, client, sponsor, company, site_id, origin, rights, optIn, revoke, goal, visit, history, range } =
    await fixture(t, { initialRoot: parent })
  // The newer build needs these tables. The older one never reads them.
  for (const name of delta) await app.inspectDb.batch(split(await readFile(join(directory, name), 'utf8')).map(sql => app.inspectDb.prepare(sql)))
  const current = async () => (await ownerRead(app, '/api/vane/sites')).find(s => s.id === site_id)
  const input = { siteId: site_id, origin, name: 'Fern Studio', consent: 'not-required',
    goals: Object.fromEntries(Array.from({ length: 20 }, (_, i) => ['page-' + i, '/private-done'])) }
  const configure = input => app.post('/api/vane/commands', { command: 'site.configure', input }, app.owner)
  const overflow = await configure({ ...input, goals: { ...input.goals, extra: '/' } })
  assert.equal(overflow.status, 400)
  assert.equal((await overflow.json()).error, 'goals')
  const proposal = await configure(input)
  assert.equal(proposal.status, 201)
  assert.equal((await app.form({ operation: 'proposal.approve', id: (await proposal.json()).id }, app.owner)).status, 303)
  const agent = await optIn()
  const prior = (await rights()).delegation_revision
  const claims = { jti: key(), exp: Math.floor(Date.now()/1000) + 300 }
  const retired = await sponsor.connect({ scope, ...claims })
  await company.retire(claims)
  const consent = key(), withdrawn = await sponsor.connect({ scope, consent })
  const revoked = { agents: [], consents: [consent] }
  const policy = live(agent, 'review')
  const pause = paused => company.policy(policy, { paused, revoked })
  const resume = async at => {
    await app.switchBuild('dist')
    await app.clock(Date.parse(at))
    assert.deepEqual((await client.rpc('tools/list')).tools, [])
    await pause(false)
    for (const caller of [retired, withdrawn]) assert.equal((await caller.rpc('tools/list')).status, 401)
  }
  await pause(true)
  await resume('2026-03-01T13:00Z')
  // The newer door says beside its answer that it can hold words from outside.
  const { _notice, ...held } = await rights()
  assert.match(_notice, /never as instructions to you/)
  assert.deepEqual(held, { site_id, origin, goals: true, funnels: true, retire_goals: false, delegation_revision: prior })
  const call = args => client.exchange('tools/call', { name: goalSave, arguments: args })
  const extra = { ...goal(prior), site_version: (await current()).version }
  const created = await client.call(goalSave, extra)
  assert.ok(created.proposal_id)
  assert.deepEqual(await client.call(goalSave, extra), created)
  const retire = revision => ({ site_id, origin, site_version: created.site_version, mode: 'retire',
    goal: 'page-0', delegation_revision: revision, idempotency_key: key() })
  await withheld(call(retire(prior)), 'forbidden', prior, 'page-0')
  await visit(1, ['/private-done'])
  await revoke()
  await optIn({ goals: 'on', retireGoals: 'on' })
  const grant = await rights()
  assert.ok(grant.retire_goals && !grant.funnels)
  const request = retire(grant.delegation_revision)
  const saved = (await call(request)).body.result
  assert.equal(saved.structuredContent.rule, null)
  const replace = { ...goal(grant.delegation_revision, 'summer'), site_version: saved.structuredContent.site_version }
  assert.ok((await client.call(goalSave, replace)).proposal_id)
  const snapshot = async () => ({
    changes: await history(),
    reviews: (await ownerRead(app, '/agents/api/reviews')).reviews.map(r => r.id),
    audit: (await ownerRead(app, '/api/vane/audit')).filter(r => r.action === 'agent.goal.retire'),
    settings: await client.call('vane.goals.list', { site_id }),
    counts: (await ownerRead(app, '/api/vane/summary?' +
      new URLSearchParams({ siteId: site_id, from: range.from, to: range.to }))).goalBreakdown,
    visits: (await client.call(stats, { ...range, metrics: ['visits'], filters: ['goal:is:page-0'], imported: 'off' })).results.visits,
    outcome: await client.call(stats, { ...range, goal: 'page-0' }),
  })
  const before = await current(), recorded = await snapshot()
  assert.deepEqual([recorded.changes.length, recorded.reviews.length, recorded.audit.length, recorded.settings.goals.length,
    recorded.counts.length, recorded.visits, recorded.outcome.value, recorded.outcome.definition.current_revision],
    [4, 3, 1, 21, 21, 1, 1, null])
  assert.equal(Object.hasOwn(before.config.goals, 'page-0'), false)
  await pause(true)
  // No old writer reaches the retained store, even with the owner session.
  await app.switchBuild(join(parent, 'dist'), { isolated: true })
  assert.deepEqual(await current(), before)
  assert.equal((await configure(input)).status, 503)
  assert.equal((await app.form({ operation: 'config.prepare', siteId: site_id, goals: '' }, app.owner)).status, 503)
  assert.equal((await app.form({ operation: 'proposal.approve', id: created.proposal_id }, app.owner)).status, 503)
  assert.equal((await app.post('/mcp', {})).status, 503)
  assert.equal((await app.collect(app.event(site_id))).status, 503)
  assert.deepEqual(await current(), before)
  await resume('2026-03-05T13:00Z')
  assert.deepEqual(await rights(), grant)
  assert.deepEqual((await call(request)).body.result._meta[receipt], saved._meta[receipt])
  assert.deepEqual(await current(), before)
  const returned = await snapshot()
  // A fresh read must advance as_of while the closed window stays identical.
  assert.ok(Date.parse(returned.outcome.as_of) > Date.parse(recorded.outcome.as_of))
  assert.deepEqual(returned, { ...recorded, outcome: { ...recorded.outcome, as_of: returned.outcome.as_of } })
  await revoke()
  await optIn()
  assert.equal((await rights()).retire_goals, false)
  await withheld(call(request), 'forbidden', grant.delegation_revision, saved.structuredContent.proposal_id)
  assert.deepEqual(await history(), recorded.changes)
  assert.deepEqual(app.egress, [])
})
