import test from 'node:test'
import assert from 'node:assert/strict'
import { installation } from './harness.mjs'

const at = time => Date.parse(`2026-03-03T${time}:00Z`)

test('with the Run Edit Run relay, each ended hour of visits reaches the Business once, resent with its key until recorded', async t => {
 const app = await installation({vars: {MAIL_PROVIDER: 'rer', MAIL_RELAY_URL: 'https://relay.example/api/managed-mail/', MAIL_API_KEY: 'test-only-relay-key'}})
 t.after(() => app.close())
 // The relay is the only fake: it pauses the first report it sees, records the rest.
 const reports = [], answers = [[409, {error: 'The owner has paused this Business.', code: 'business_paused'}]]
 app.fixtureSites['https://relay.example'] = async request => {
  if (new URL(request.url).pathname !== '/api/managed-mail/events') return Response.json({accepted: true}, {status: 202})
  reports.push({auth: request.headers.get('authorization'), body: await request.json()})
  const [status, body] = answers.shift() ?? [201, {status: 'recorded'}]
  return Response.json(body, {status})
 }
 await app.clock(at('10:00'))
 const id = await app.addSite()
 await app.scheduled()
 // Hour 10: two visits (35 minutes apart). Hour 11: the 10:50 visit continues at 11:10 and is not counted again; one new visit at 11:45.
 for (const time of ['10:05', '10:40', '10:50', '11:10', '11:45']) {
  await app.clock(at(time))
  assert.equal((await app.collect(app.event(id, {path: time === '10:50' ? '/thanks' : '/'}))).status, 202)
 }
 const summary = await (await app.request(`/api/vane/summary?siteId=${id}&from=2026-03-03&to=2026-03-04`, {headers: {cookie: app.owner}})).json()
 await app.clock(at('12:06'))
 await app.scheduled()
 const key = hour => `visits-${id}-20260303${hour}`
 assert.deepEqual(reports, [
  {auth: 'Bearer test-only-relay-key', body: {type: 'site.qualified_visit', count: 2, idempotency_key: key('10')}},
  {auth: 'Bearer test-only-relay-key', body: {type: 'site.qualified_visit', count: 1, idempotency_key: key('11')}},
 ])
 assert.equal(summary.visits, 3, 'the hours add up to the visits Vane itself shows')
 // The paused hour waits, then goes again with the same key and the same count; a recorded hour never goes again.
 await app.clock(at('12:08'))
 await app.scheduled()
 assert.equal(reports.length, 2)
 await app.clock(at('12:12'))
 await app.scheduled()
 assert.deepEqual(reports.slice(2).map(r => r.body), [{type: 'site.qualified_visit', count: 2, idempotency_key: key('10')}])
 await app.clock(at('13:30'))
 await app.scheduled()
 assert.equal(reports.length, 3, 'an hour with no visits sends nothing')
})
