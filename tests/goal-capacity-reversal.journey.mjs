import test from 'node:test'
import assert from 'node:assert/strict'
import { fixture, goalSave, live } from './agent-door/management.mjs'
import { ownerRead, receipt } from './agent-door/decisions.mjs'

test('Retained .42 rollback confines older settings writers and preserves rule 21, its history and receipt', async t => {
  const parent = process.env.VANE_42_DIST
  assert.ok(parent, 'Supply the unchanged 9b4c23c2 dist in VANE_42_DIST')
  const { app, company, client, site_id, origin, rights, optIn, goal, history, visit, range } = await fixture(t)
  const sites = () => ownerRead(app, '/api/vane/sites')
  const current = async () => (await sites()).find(s => s.id === site_id)
  const input = { siteId: site_id, name: 'Fern Studio', origin, consent: 'not-required',
    goals: Object.fromEntries(Array.from({ length: 20 }, (_, i) => ['page-' + i, '/private-done'])) }
  const configure = data => app.post('/api/vane/commands', { command: 'site.configure', input: data }, app.owner)
  const full = { ...input, goals: { ...input.goals, extra: '/private-done' } }
  await app.switchBuild(parent)
  await app.clock(Date.parse('2026-03-01T12:05Z'))
  const refused = await configure(full)
  assert.equal(refused.status, 400)
  assert.equal((await refused.json()).error, 'goals')
  const proposal = await configure(input)
  assert.equal(proposal.status, 201)
  assert.equal((await app.form({ operation: 'proposal.approve', id: (await proposal.json()).id }, app.owner)).status, 303)
  await app.switchBuild('dist')
  await app.clock(Date.parse('2026-03-01T12:10Z'))
  const policy = live(await optIn({ goals: 'on' }), 'review')
  await company.policy(policy)
  const revision = (await rights()).delegation_revision
  const create = { ...goal(revision, 'extra'), site_version: (await current()).version }
  const send = async () => (await client.exchange('tools/call', { name: goalSave, arguments: create })).body.result
  const saved = await send()
  assert.ok(saved.structuredContent.proposal_id)
  await visit(1, ['/private-done'])
  const counts = async () => (await ownerRead(app, '/api/vane/summary?' +
    new URLSearchParams({ siteId: site_id, from: range.from, to: range.to }))).goalBreakdown
  const before = await current(), records = await history(), measured = await counts()
  assert.equal(measured.length, 21)
  assert.deepEqual(before.config.goals, full.goals)
  await company.policy(policy, { paused: true })
  // Disposable compatibility probe. The old validator refuses full settings.
  // A shorter replacement would pass its count check, so fence all writes.
  await app.switchBuild(parent)
  assert.equal((await configure({ ...full, name: 'Renamed' })).status, 400)
  assert.deepEqual(await current(), before)
  await app.switchBuild(parent, { isolated: true })
  assert.deepEqual(await current(), before)
  assert.equal((await configure(input)).status, 503)
  assert.equal((await app.form({ operation: 'config.prepare', siteId: site_id, goals: '' }, app.owner)).status, 503)
  assert.equal((await app.post('/mcp', {})).status, 503)
  assert.equal((await app.collect(app.event(site_id))).status, 503)
  assert.deepEqual(await current(), before)
  await app.switchBuild('dist')
  await app.clock(Date.parse('2026-03-05T12:00Z'))
  assert.equal((await client.call(goalSave, create)).error, 'agents_paused')
  await company.policy(policy)
  assert.equal((await rights()).delegation_revision, revision)
  assert.deepEqual((await send())._meta[receipt], saved._meta[receipt])
  assert.deepEqual(await current(), before)
  assert.deepEqual(await counts(), measured)
  assert.deepEqual(await history(), records)
  assert.deepEqual(app.egress, [])
})
