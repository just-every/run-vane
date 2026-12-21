import assert from 'node:assert/strict'
import test from 'node:test'
import { installation } from './harness.mjs'

async function history(app, siteId) {
 const data = [1, 2, 3].map(n => ({
  id: 'synthetic-visit-' + n, createdAt: '2026-10-01T10:0' + n + ':00Z',
  urlPath: '/', referrerDomain: 'archive.example', eventType: 1,
 }))
 const document = { data, count: data.length, page: 1, pageSize: data.length }
 const post = async (path, body) => {
  const response = await app.post('/api/vane/import-' + path, { siteId, ...body }, app.owner)
  assert.equal(response.status, 200)
  return response.json()
 }
 const { carry, fingerprint } = await post('preview', { document })
 const done = await post('apply', { document: carry, fingerprint })
 assert.equal(done.complete, true)
 return () => post('undo', { jobId: done.job.id })
}

test('API-004 Stats key distinguishes ordinary traffic, exact goal visits and imported history', async t => {
 const app = await installation()
 t.after(() => app.close())
 await app.clock(Date.parse('2026-10-05T10:00Z'))
 const site_id = await app.addSite({ timeZone: 'UTC', goals: { signup: '/thanks' } })
 const other = await app.addSite({ origin: 'https://other.example' })
 const collect = async (path, source) => assert.equal((await app.collect(app.event(site_id, { path, source }))).status, 202)
 await collect('/', 'first.example')
 await app.clock(Date.parse('2026-10-05T12:00Z'))
 await collect('/thanks', 'second.example')
 const report = await app.request('/api/vane/summary?siteId=' + site_id + '&from=2026-10-05&to=2026-10-06', { headers: { cookie: app.owner } })
 assert.deepEqual((await report.json()).goalBreakdown.map(row => [row.label, row.count]), [['signup', 1]])
 const undo = await history(app, site_id)
 const created = await app.form({ operation: 'apikey.create', kind: 'stats', label: 'Local', ['site_' + site_id]: 'on' }, app.owner)
 const headers = { authorization: 'Bearer ' + (await created.text()).match(/data-api-key>([^<]+)</)[1],
  accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' }
 const request = (method, params) => app.post('/api/v1/mcp', { jsonrpc: '2.0', id: 1, method, params }, '', headers)
 const rpc = async (method, params) => {
  const response = await request(method, params)
  assert.equal(response.status, 200)
  return (await response.json()).result
 }
 const { tools } = await rpc('tools/list', {})
 const schema = tools.find(tool => tool.name === 'query_stats').inputSchema
 const range = { site_id, from: '2026-10-01', to: '2026-10-06', metrics: ['visits', 'pageviews'], dimension: 'source' }
 const query = args => rpc('tools/call', { name: 'query_stats', arguments: { ...range, ...args } })
 assert.equal(schema.additionalProperties, false)
 assert.equal(Object.hasOwn(schema.properties, 'goal'), false)
 assert.deepEqual(schema.properties.imported.enum, ['on', 'off'])
 assert.match(schema.properties.filters.items.description, /goal:is:signup/)

 const read = async args => {
  const answer = await query(args)
  assert.equal(answer.isError, false)
  assert.deepEqual(JSON.parse(answer.content[0].text), answer.structuredContent)
  return answer.structuredContent
 }
 const refuse = async (args, error) => {
  const answer = await query(args)
  assert.equal(answer.isError, true)
  assert.deepEqual(Object.keys(answer.structuredContent).sort(), ['error', 'message'])
  assert.equal(answer.structuredContent.error, error)
  assert.deepEqual(answer.content, [{ type: 'text', text: JSON.stringify(answer.structuredContent) }])
 }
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
 const first = await read({ ...exact, filters: [...exact.filters, 'source:is:first.example'] })
 assert.equal(first.results.visits, 0)
 await app.clock(Date.parse('2026-10-05T12:00:30Z'))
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
