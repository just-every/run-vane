import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { autonomousPolicy } from '../src/modules/agent-door/conformance/crypto.mjs'
import { businessRing, companyAgent } from './agent-door/business.mjs'
import { ownerRead } from './agent-door/decisions.mjs'
import { statsFixture } from './stats-mcp-fixture.mjs'

test('API-004 Stats key on retained .43 → candidate → .43 → candidate', async t => {
 const initialRoot = process.env.VANE_43_ROOT
 assert.ok(initialRoot, 'Supply the unchanged bb32fddf build, package.json and migrations in VANE_43_ROOT')
 assert.equal(JSON.parse(await readFile(join(initialRoot, 'package.json'))).version, '0.1.43')
 const ring = await businessRing()
 const { app, site_id, range, request, rpc, read, refuse, rest } = await statsFixture(t, { initialRoot, vars: ring.vars })
 const company = await companyAgent(app, ring)
 const paired = await company.connect({ scope: 'vane:read' })
 const name = 'vane.stats.query'
 const sites = () => ownerRead(app, '/api/vane/sites')
 const audit = () => ownerRead(app, '/api/vane/audit')
 const before = await sites(), recorded = await audit()
 assert.equal(recorded.filter(row => row.action === 'apikey.create').length, 1)
 const native = { imported: 'off' }
 const exact = { ...native, filters: ['goal:is:signup'] }
 const goal = { goal: 'signup' }
 const outcome = { site_id, from: range.from, to: range.to, ...goal }
 const check = async (fixed, minute) => {
  await app.clock(Date.parse('2026-10-07T12:00Z') + minute * 60000)
  const { tools } = await rpc('tools/list')
  assert.deepEqual(tools.map(t => t.name), ['list_sites', 'query_stats'])
  const schema = tools[1].inputSchema.properties
  assert.equal(Object.hasOwn(schema, 'imported'), fixed)
  assert.equal(Object.hasOwn(schema, 'goal'), false)
  const listed = await rpc('tools/call', { name: 'list_sites', arguments: {} })
  assert.deepEqual(listed.structuredContent.sites.map(s => s.id), [site_id])
  const ordinary = await read({})
  assert.deepEqual(ordinary.results, { visits: 2, pageviews: 5 })
  assert.deepEqual(ordinary, await rest(range))
  const excluded = await rest({ ...range, ...native })
  const matches = await rest({ ...range, ...exact })
  assert.deepEqual(excluded.results, { visits: 2, pageviews: 2 })
  assert.deepEqual(matches.results, { visits: 1, pageviews: 1 })
  if (fixed) {
   await refuse(goal, 'unsupported_argument')
   assert.deepEqual(await read(native), excluded)
   assert.deepEqual(await read(exact), matches)
  } else {
   // Both requests used to look successful while silently widening the selection.
   assert.deepEqual(await read(goal), ordinary)
   assert.deepEqual(await read(native), ordinary)
  }
  assert.deepEqual(await paired.call(name, { ...range, ...native }), excluded)
  const answer = await paired.call(name, outcome)
  assert.equal(answer.status, 'partial')
  assert.equal(answer.value, 1)
  assert.equal(answer.window.time_zone, 'UTC')
  const write = await rpc('tools/call', { name: 'add_annotation', arguments: { site_id, day: range.from, text: 'Launch' } })
  assert.equal(write.structuredContent.error, 'grant_required')
  assert.equal((await request('tools/list', {}, '/mcp')).status, 401)
  assert.deepEqual(await sites(), before)
  assert.deepEqual(await audit(), recorded)
  assert.equal((await app.request('/stats/' + site_id)).status, 404)
  const settings = await app.request('/app/sites/' + site_id + '?section=settings', { headers: { cookie: app.owner } })
  assert.equal(settings.status, 200)
  const page = await settings.text()
  assert.ok(page.includes('No email reports yet.') && page.includes('No scheduled chat reports.'))
 }
 await check(false, 0)
 const change = async (dist, fixed, minute) => {
  await company.policy(autonomousPolicy(), { paused: true })
  await app.switchBuild(dist)
  assert.equal((await paired.call(name, outcome)).error, 'agents_paused')
  await company.policy(autonomousPolicy())
  await check(fixed, minute)
 }
 await change('dist', true, 1)
 await change(join(initialRoot, 'dist'), false, 2)
 await change('dist', true, 3)
 assert.deepEqual(app.egress, [])
})
