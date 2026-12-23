import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import test from 'node:test'
import { installation } from './harness.mjs'
import { businessRing, companyAgent } from './agent-door/business.mjs'
import { approvalId, decide, policy } from './agent-door/decisions.mjs'
import { makeKey, ownAgent, ownKeys, stopKey } from './agent-door/own-key.mjs'

const { unstable_splitSqlQuery: split } = createRequire(import.meta.url)('wrangler')
const migrations = async root => (await readdir(join(root, 'migrations/core'))).filter(name => name.endsWith('.sql')).sort()
const delta = ['0137_agent_standing_approvals.sql', '0138_business_open.sql'], key = () => ({ idempotency_key: crypto.randomUUID() })
const [parent, release] = process.env.VANE_55_ROOT ? [process.env.VANE_55_ROOT, '0.1.55'] : [process.env.VANE_54_ROOT, '0.1.54']

async function published(t, options) {
  assert.ok(parent, 'Set VANE_55_ROOT to an untouched built 8ed3e9ea tree, or VANE_54_ROOT to one of 94e78d78')
  assert.equal(JSON.parse(await readFile(join(parent, 'package.json'))).version, release)
  const old = await migrations(parent)
  assert.deepEqual((await migrations('.')).filter(name => !old.includes(name)), delta)
  for (const file of old) assert.ok((await readFile(join(parent, 'migrations/core', file))).equals(await readFile(join('migrations/core', file))), file)
  const app = await installation({ ...options, initialRoot: parent })
  t.after(() => app.close())
  return { app, async update() {
    for (const file of delta) await app.inspectDb.batch(split(await readFile(join('migrations/core', file), 'utf8')).map(sql => app.inspectDb.prepare(sql)))
    await app.switchBuild('dist')
  } }
}
const change = (list, goal) => ({ site_id: list.site_id, origin: list.origin, site_version: list.site_version, goal, mode: 'create', rule: { kind: 'page', path: '/' }, ...key() })

test('A published store beside a Business keeps its people, waiting approval and grants through the update and the way back', async t => {
  const ring = await businessRing(), { app, update } = await published(t, { vars: ring.vars })
  const site_id = await app.addSite(), claimed = app.owner
  const admin = await app.invite('admin@example.test', 'admin'), member = await app.invite('member@example.test', 'member')
  const scope = 'vane:read vane:goals', company = await companyAgent(app, ring), client = await company.connect({ scope })
  await company.policy(policy('approval', 'live'))
  const list = await client.call('vane.goals.list', { site_id }), waiting = change({ site_id, ...list }, 'waiting')
  const save = async args => (await client.exchange('tools/call', { name: 'vane.goals.save', arguments: args })).body.result
  const held = approvalId(await save(waiting))
  const people = async () => (await app.inspectDb.prepare('SELECT id,email,role,status,version FROM oa_operators ORDER BY id').all()).results
  const before = await people()
  await update()

  assert.deepEqual(await people(), before)
  for (const cookie of [app.owner, claimed, admin, member]) assert.equal((await app.request('/api/vane/sites', { headers: { cookie } })).status, 200)
  assert.equal((await makeKey(app, 'look', { cookie: admin })).status, 403)
  // The bearer from before the update still works, and its request still waits for the owner.
  assert.equal(approvalId(await save(waiting)), held)
  // A session from before the update reads. Beside a Business its person signs in once more before they answer or make a key.
  assert.equal((await makeKey(app, 'work')).code, 'person_proof_required')
  await app.signIn()
  assert.equal((await decide(app, held)).state, 'executed')
  const { site_version } = (await save(waiting)).structuredContent
  assert.equal(site_version, list.site_version + 1)
  const work = await makeKey(app, 'work'), agent = ownAgent(app, work.key.token)
  assert.equal(work.status, 201, JSON.stringify(work))
  const mine = change({ site_id, ...list, site_version }, 'mine'), asked = await agent.call('vane.goals.save', mine)
  assert.equal(asked.error, 'approval_required', JSON.stringify(asked))

  // The way back: the published build knows no keys. It refuses them, keeps their rows and goes on with the Business.
  await app.switchBuild(join(parent, 'dist'))
  assert.equal((await agent.call('vane.sites.list')).status, 401)
  assert.ok((await client.call('vane.sites.list', {})).sites)
  assert.equal((await app.request('/api/vane/sites', { headers: { cookie: app.owner } })).status, 200)

  // And forward again: the key and its request are where they were.
  await app.switchBuild('dist')
  assert.ok((await agent.call('vane.sites.list')).result)
  assert.equal((await decide(app, asked.approval.id)).state, 'executed')
  assert.equal((await agent.call('vane.goals.save', mine)).result.site_version, site_version + 1)
})

test('A published store without a Business lets an own agent in after the update, and a key stopped before the way back stays stopped', async t => {
  const { app, update } = await published(t, { vars: { MAIL_PROVIDER: 'none' } }), site_id = await app.addSite()
  assert.equal((await app.collect(app.event(site_id))).status, 202)
  await update()
  const [look, work] = [await makeKey(app, 'look'), await makeKey(app, 'work')], [reader, worker] = [look, work].map(made => ownAgent(app, made.key.token))
  assert.equal((await reader.call('vane.stats.query', { site_id, period: 'today', metrics: ['pageviews'] })).result.results.pageviews, 1)
  assert.equal((await stopKey(app, work.key.agent)).status, 200)
  await app.switchBuild(join(parent, 'dist'))
  for (const agent of [reader, worker]) assert.equal((await agent.call('vane.sites.list')).status, 401)
  assert.equal((await app.collect(app.event(site_id))).status, 202)
  await app.switchBuild('dist')
  assert.ok((await reader.call('vane.sites.list')).result)
  assert.equal((await worker.call('vane.sites.list')).status, 401)
  assert.deepEqual((await ownKeys(app)).keys.map(item => item.state).sort(), ['active', 'stopped'])
})
