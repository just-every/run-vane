import assert from 'node:assert/strict'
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

export async function statsFixture(t, options) {
 const app = await installation(options)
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
 let id = 0
 const request = (method, params, path = '/api/v1/mcp') => app.post(path, { jsonrpc: '2.0', id: ++id, method, params }, '', headers)
 const rpc = async (method, params) => {
  const response = await request(method, params)
  assert.equal(response.status, 200)
  return (await response.json()).result
 }
 const range = { site_id, from: '2026-10-01', to: '2026-10-06', metrics: ['visits', 'pageviews'], dimension: 'source' }
 const query = args => rpc('tools/call', { name: 'query_stats', arguments: { ...range, ...args } })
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
 const rest = async ({ metrics, filters = [], ...fields }) => {
  const search = new URLSearchParams(fields)
  if (metrics) search.set('metrics', metrics.join(','))
  for (const filter of filters) search.append('filter', filter)
  const response = await app.request('/api/v1/stats?' + search, { headers })
  assert.equal(response.status, 200)
  return response.json()
 }
 return { app, site_id, other, undo, request, rpc, range, query, read, refuse, rest }
}
