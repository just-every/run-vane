import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { fixture, funnelSave, goalSave, inspect, key, live, scope } from './agent-door/management.mjs'
import { ownerRead, receipt, withheld } from './agent-door/decisions.mjs'
import { autonomousPolicy } from '../src/modules/agent-door/conformance/crypto.mjs'

const { unstable_splitSqlQuery: split } = createRequire(import.meta.url)('wrangler')
const directory = 'migrations/core', added = ['0136_vane_management.sql', '0137_agent_standing_approvals.sql', '0138_business_open.sql']
const files = async root => (await readdir(join(root, directory))).filter(file => file.endsWith('.sql')).sort()

test('0.1.40 → .41 → retained .40 → .41 keeps settings, restrictions, reviews, counts and original receipts', async t => {
  const parent = process.env.VANE_40_ROOT
  assert.ok(parent, 'Supply the unchanged .40 build, package.json and migrations in VANE_40_ROOT')
  assert.equal(JSON.parse(await readFile(join(parent, 'package.json'))).version, '0.1.40')
  const oldFiles = await files(parent)
  assert.deepEqual(await files('.'), [...oldFiles, ...added])
  for (const name of oldFiles) assert.deepEqual(await readFile(join(parent, directory, name)), await readFile(join(directory, name)))
  const { app, company, client, old, sponsor, rights, site_id, optIn, revoke, goal, funnel, counts, visit, history } =
    await fixture(t, { initialRoot: parent })
  const names = async caller => (await caller.rpc('tools/list')).tools.map(t => t.name)
  const original = await names(old)
  assert.deepEqual(await names(client), original)
  assert.equal((await rights()).error, 'tool_not_found')
  const before = goal()
  assert.equal((await old.call(goalSave, before)).error, 'forbidden')
  const claims = { jti: key(), exp: Math.floor(Date.now()/1000) + 300 }
  const retired = await sponsor.connect({ scope, ...claims })
  await company.retire(claims)
  const consent = key(), withdrawn = await sponsor.connect({ scope, consent })
  const revoked = { agents: [], consents: [consent] }
  const pause = () => company.policy(autonomousPolicy(), { paused: true, revoked })
  const load = async (build, document) => {
    await app.switchBuild(build)
    await app.clock(Date.parse('2026-03-01T13:00Z'))
    assert.deepEqual(await names(old), [])
    await company.policy(document, { revoked })
    for (const denied of [retired, withdrawn]) assert.equal((await denied.rpc('tools/list')).status, 401)
    assert.deepEqual(await names(old), original)
  }
  await pause()
  for (const name of added) {
    const migration = split(await readFile(join(directory, name), 'utf8'))
    await app.inspectDb.batch(migration.map(sql => app.inspectDb.prepare(sql)))
  }
  await load('dist', autonomousPolicy())
  assert.ok((await names(client)).includes(inspect))
  assert.equal((await rights()).delegation_revision, null)
  const agent = await optIn()
  const revision = (await rights()).delegation_revision
  await company.policy(live(agent, 'review'), { revoked })
  assert.equal((await old.call(goalSave, before)).error, 'forbidden')
  const create = goal(revision)
  const send = () => client.exchange('tools/call', { name: goalSave, arguments: create })
  const saved = (await send()).body.result
  const ordered = funnel(revision, saved.structuredContent.site_version)
  const applied = await client.call(funnelSave, ordered)
  assert.ok(applied.proposal_id)
  await visit(1, ['/offer','/start','/private-done'])
  assert.deepEqual(await counts(), [1,[1,1,1]])
  const snapshot = async () => ({
    changes: await history(),
    reviews: (await ownerRead(app, '/agents/api/reviews')).reviews.map(row => row.id),
    audit: (await ownerRead(app, '/api/vane/audit')).filter(r => r.action.startsWith('agent.') || r.action === 'team.delegate'),
  })
  const recorded = await snapshot()
  assert.deepEqual([recorded.changes.length,recorded.reviews.length], [2,2])
  await pause()
  await load(join(parent, 'dist'), autonomousPolicy())
  assert.deepEqual(await names(client), original)
  assert.equal((await rights()).error, 'tool_not_found')
  // The old Worker projects unknown arguments away. The original digest
  // cannot match, and fresh writes still require native owner approval.
  await withheld(send(), 'idempotency_conflict', site_id, revision, create.goal)
  const edit = { ...create, idempotency_key: key(), mode: 'replace', site_version: applied.site_version, rule: { kind: 'page', path: '/later' } }
  assert.equal((await client.call(goalSave, edit)).error, 'forbidden')
  assert.deepEqual(await snapshot(), recorded)
  await visit(2, ['/offer','/start','/private-done'])
  assert.deepEqual(await counts(), [2,[2,2,2]])
  await pause()
  await load('dist', live(agent, 'review'))
  await app.clock(Date.parse('2026-03-05T12:00Z'))
  assert.deepEqual(await counts(), [2,[2,2,2]])
  assert.equal((await rights()).delegation_revision, revision)
  assert.deepEqual((await send()).body.result._meta[receipt], saved._meta[receipt])
  assert.deepEqual(await client.call(funnelSave, ordered), applied)
  assert.deepEqual(await snapshot(), recorded)
  await revoke()
  await app.restart()
  await withheld(send(), 'forbidden', site_id, revision, create.goal)
  assert.equal((await client.call(goalSave, edit)).error, 'forbidden')
  assert.deepEqual(await history(), recorded.changes)
  assert.deepEqual(app.egress, [])
})
