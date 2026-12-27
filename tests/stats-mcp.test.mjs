import assert from 'node:assert/strict'
import test from 'node:test'
import { statsFixture } from './stats-mcp-fixture.mjs'
import { businessRing, companyAgent } from './agent-door/business.mjs'

test('API-004 campaign evidence excludes imported pageviews on either side of a Stats comparison', async t => {
 const ring = await businessRing()
 const { app, range, read, rest, rpc } = await statsFixture(t, { vars: ring.vars })
 const call = await companyAgent(app, ring, { signIn: false })
 await app.clock(Date.parse('2026-10-07T12:00Z'))
 // Oct 1 has three imported pageviews. Oct 5 has two visits by one
 // visitor, both tagged launch. No visit can be inferred for Oct 1.
 const imported = { from: '2026-10-01', to: '2026-10-02' }, native = { from: '2026-10-05', to: '2026-10-06' }
 const compare = async (selected, earlier) => {
  const args = { ...range, ...selected, dimension: 'utm_campaign', compare: 'custom', compare_from: earlier.from, compare_to: earlier.to }
  const api = await rest(args), agent = await call('vane.stats.query', args)
  assert.deepEqual(await read(args), api)
  assert.deepEqual([agent.visit_evidence, agent.compare.visit_evidence], [api.visit_evidence, api.compare.visit_evidence])
  return { api, agent }
 }
 const { api, agent } = await compare(native, imported)
 assert.deepEqual([api.visit_evidence, api.compare.visit_evidence, api.compare.requested], ['observed', 'no_visits', true])
 assert.deepEqual([api.results.visits, api.untagged.visits, api.previous.pageviews, api.previous.visits, api.compare.untagged.visits], [2, 0, 3, 0, 0])
 assert.deepEqual([agent.previous.pageviews, agent.previous.visits, agent.compare.untagged.visits], [3, null, null])
 const reverse = await compare(imported, native)
 assert.deepEqual([reverse.api.visit_evidence, reverse.api.compare.visit_evidence], ['no_visits', 'observed'])
 assert.deepEqual([reverse.api.results.pageviews, reverse.api.results.visits, reverse.agent.results.visits, reverse.agent.untagged.visits], [3, 0, null, null])
 for (const s of [reverse.api, reverse.agent]) {
  const [launch] = s.breakdown
  assert.deepEqual([s.breakdown.length, launch.value, launch.previous, launch.previousMetrics.visits, s.compare.untagged.visits], [1, 'launch', 1, 2, 0])
 }
 const spec = await (await app.request('/api/v1/openapi.json')).json()
 const stats = spec.paths['/api/v1/stats'].get
 assert.equal(stats.parameters.find(p => p.name === 'compare').schema.default, 'previous')
 const tool = (await rpc('tools/list')).tools.find(t => t.name === 'query_stats')
 const reader = await call.connect({ scope: 'vane:read' })
 const paired = (await reader.rpc('tools/list')).tools.find(t => t.name === 'vane.stats.query')
 for (const help of [stats.responses['200'].description, tool.description, paired.description]) {
  assert.match(help, /compare\.visit_evidence/)
  assert.match(help, /no_visits/)
 }
 assert.deepEqual(app.egress, [])
})

test('API-004 Stats key distinguishes ordinary traffic, exact goal visits and imported history', async t => {
 const { app, other, undo, request, rpc, range, query, read, refuse, rest } = await statsFixture(t)
 const { tools } = await rpc('tools/list', {})
 const schema = tools.find(tool => tool.name === 'query_stats').inputSchema
 assert.equal(schema.additionalProperties, false)
 assert.equal(Object.hasOwn(schema.properties, 'goal'), false)
 assert.deepEqual(schema.properties.imported.enum, ['on', 'off'])
 assert.match(schema.properties.filters.items.description, /goal:is:signup/)

 const sources = report => report.breakdown.map(row => [row.value, row.visits, row.pageviews]).sort()
 const ordinary = await read({})
 assert.equal(ordinary.imported, true)
 assert.deepEqual(ordinary.results, { visits: 2, pageviews: 5 })
 assert.deepEqual(sources(ordinary), [['first.example', 1, 1], ['second.example', 1, 1]])
 const native = await read({ imported: 'off' })
 assert.equal(native.imported, false)
 assert.deepEqual(native.results, { visits: 2, pageviews: 2 })
 assert.deepEqual(sources(native), sources(ordinary))
 assert.deepEqual(await read({ imported: 'on' }), ordinary)
 const pages = async imported => (await read({ imported, dimension: 'page' })).breakdown.map(row => [row.value, row.pageviews]).sort()
 assert.deepEqual(await pages('on'), [['/', 4], ['/thanks', 1]])
 assert.deepEqual(await pages('off'), [['/', 1], ['/thanks', 1]])
 const comparison = { from: '2026-10-05', compare: 'custom', compare_from: '2026-10-01', compare_to: '2026-10-02' }
 assert.equal((await read(comparison)).previous.pageviews, 3)
 assert.equal((await read({ ...comparison, imported: 'off' })).previous.pageviews, 0)

 const exact = { imported: 'off', filters: ['goal:is:signup'] }
 const converted = await read(exact)
 assert.deepEqual(converted.filters, exact.filters)
 assert.deepEqual(converted.results, { visits: 1, pageviews: 1 })
 assert.deepEqual(sources(converted), [['second.example', 1, 1]])
 assert.deepEqual(await rest({ ...range, ...exact }), converted)
 assert.deepEqual(await rest({ ...range, imported: 'off' }), native)
 const first = await read({ ...exact, filters: [...exact.filters, 'source:is:first.example'] })
 assert.equal(first.results.visits, 0)
 await app.clock(Date.parse('2026-10-05T12:00:30Z'))
 await refuse({ site_id: other, goal: 'signup' }, 'forbidden')
 await refuse({ filters: ['goal:is:Signup'] }, 'goal_not_configured')
 await refuse({ site_id: other, filters: ['goal:is:Signup'] }, 'forbidden')
 for (const args of [{ goal: 'signup' }, { ...exact, goal: 'missing' }, { filter: 'goal:is:signup' },
  { source: 'first.example' }, { constructor: true }, { ['__proto__']: {} }]) await refuse(args, 'unsupported_argument')
 for (const args of [{ compare_from: '2026-02-30' }, { imported: false }, { imported: 'no' }, { imported: '' }, { filters: 'goal:is:signup' },
  { filters: [null] }, { metrics: 'visits' }, { metrics: ['visits,pageviews'] }, { dimension: ['source'] }])
  await refuse(args, 'invalid_arguments')

 // Simulate losing a read response. A retry still consumes quota, and changes no traffic.
 await app.clock(Date.parse('2026-10-05T12:01Z'))
 await query(exact)
 assert.deepEqual(await read(exact), converted)
 assert.deepEqual(await read({}), ordinary)
 for (let i = 3; i < 30; i++) await refuse({ goal: 'signup' }, 'unsupported_argument')
 const limited = await request('tools/call', { name: 'query_stats', arguments: range })
 assert.equal(limited.status, 429)
 assert.ok(Number(limited.headers.get('retry-after')) > 0)
 await app.clock(Date.parse('2026-10-05T12:02Z'))
 assert.equal((await undo()).complete, true)
 assert.deepEqual((await read({})).results, native.results)
 assert.deepEqual(await read(exact), converted)
 const page = await (await app.request('/app?section=api', { headers: { cookie: app.owner } })).text()
 const id = page.match(/value="apikey.revoke"><input type="hidden" name="id" value="([^"]+)"/)[1]
 assert.equal((await app.form({ operation: 'apikey.revoke', id }, app.owner)).status, 303)
 assert.equal((await request('tools/call', { name: 'query_stats', arguments: range })).status, 401)
 assert.deepEqual(app.egress, [])
})

test('API-004 keeps Stats presets, comparisons, saved segments and the full metric and dimension lists', async t => {
 const { app, site_id, rpc, read, refuse, rest } = await statsFixture(t)
 const tools = (await rpc('tools/list')).tools
 const { properties } = tools.find(tool => tool.name === 'query_stats').inputSchema
 const spec = await (await app.request('/api/v1/openapi.json')).json()
 const options = spec.paths['/api/v1/stats'].get.parameters
 for (const field of ['period', 'compare', 'dimension', 'imported']) {
  assert.deepEqual(properties[field].enum, options.find(p => p.name === field).schema.enum)
 }
 const metrics = ['visitors', 'visits', 'pageviews', 'bounce_rate', 'visit_duration', 'views_per_visit', 'conversion_rate']
 assert.deepEqual(properties.metrics.items.enum, metrics)
 const saved = await app.form({ operation: 'segment.save', siteId: site_id, name: 'Converted', filters: 'goal:is:signup' }, app.owner)
 assert.equal(saved.status, 303)
 const segment = new URL(saved.headers.get('location'), app.origin).searchParams.get('segment')
 assert.ok(segment)
 const args = { site_id, period: '7d', segment, metrics, filters: ['source:is:second.example'], dimension: 'channel', imported: 'off' }
 // Exercise the preset without the explicit dates used in the other journey.
 for (const compare of ['year', 'previous']) {
  const selection = { ...args, compare }
  const answer = await read({ ...selection, from: undefined, to: undefined })
  assert.deepEqual(answer, await rest(selection))
  assert.equal(answer.results.visits, 1)
  assert.equal(answer.compare.mode, compare)
 }
 assert.equal((await app.form({ operation: 'segment.delete', id: segment }, app.owner)).status, 303)
 await refuse({ segment }, 'segment')
 assert.deepEqual(app.egress, [])
})
