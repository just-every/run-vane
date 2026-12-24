import test from 'node:test'
import assert from 'node:assert/strict'
import { installation } from './harness.mjs'

const at = time => Date.parse(`2026-03-03T${time}:00Z`)

async function relayInstallation(t) {
 const app = await installation({vars: {MAIL_PROVIDER: 'rer', MAIL_RELAY_URL: 'https://relay.example/api/managed-mail/', MAIL_API_KEY: 'test-only-relay-key'}})
 t.after(() => app.close())
 return app
}

test('with the Run Edit Run relay, each ended hour of visits reaches the Business once, resent with its key until recorded', async t => {
 const app = await relayInstallation(t)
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
  {auth: 'Bearer test-only-relay-key', body: {type: 'site.qualified_visit', count: 2, idempotency_key: key('10'), source_day: '2026-03-03'}},
  {auth: 'Bearer test-only-relay-key', body: {type: 'site.qualified_visit', count: 1, idempotency_key: key('11'), source_day: '2026-03-03'}},
 ])
 assert.equal(summary.visits, 3, 'the hours add up to the visits Vane itself shows')
 // The paused hour waits, then goes again with the same key and the same count; a recorded hour never goes again.
 await app.clock(at('12:08'))
 await app.scheduled()
 assert.equal(reports.length, 2)
 await app.clock(at('12:12'))
 await app.scheduled()
 assert.deepEqual(reports.slice(2).map(r => r.body), [{type: 'site.qualified_visit', count: 2, idempotency_key: key('10'), source_day: '2026-03-03'}])
 await app.clock(at('13:30'))
 await app.scheduled()
 assert.equal(reports.length, 3, 'an hour with no visits sends nothing')
 // A restored copy leaves the Business to the original until its owner calls it the live one; the hours before stay unsent.
 await app.inspectDb.prepare("INSERT INTO vane_restore(id,digest,restored_by,at) VALUES('waiting:copy','d','rer import',1)").run()
 const visit = async time => {await app.clock(at(time)); assert.equal((await app.collect(app.event(id))).status, 202)}
 await visit('14:10')
 await app.clock(at('15:06'))
 await app.scheduled()
 assert.equal((await app.form({operation: 'restore.live'}, app.owner)).status, 303)
 await app.scheduled()
 assert.equal(reports.length, 3)
 await visit('15:10')
 await app.clock(at('16:06'))
 await app.scheduled()
 assert.deepEqual(reports.slice(3).map(r => r.body.idempotency_key), [key('15')])
})

test('a relay that never answers holds a run up once, for seconds, and the hours reach it when it answers again', {timeout: 40_000}, async t => {
 const app = await relayInstallation(t)
 let calls = 0, answering = false
 const release = []
 app.fixtureSites['https://relay.example'] = async () => {
  calls++
  if (!answering) await new Promise(done => release.push(done))
  return Response.json({status: 'recorded'}, {status: 201})
 }
 t.after(() => release.forEach(done => done()))
 await app.clock(at('10:00'))
 const id = await app.addSite()
 await app.scheduled()
 for (const time of ['10:05', '11:05', '12:05']) {
  await app.clock(at(time))
  assert.equal((await app.collect(app.event(id))).status, 202)
 }
 await app.clock(at('13:06'))
 const started = performance.now()
 await app.scheduled()
 assert.ok(performance.now() - started < 25_000)
 assert.equal(calls, 1, 'the other hours wait for the next run')
 answering = true
 await app.clock(at('13:26'))
 await app.scheduled()
 assert.equal(calls, 4)
 assert.deepEqual((await app.dump()).vane_number_events, [])
})

test('late hours split at UTC midnight by visit start even when the site has one local day', async t => {
 const app = await relayInstallation(t)
 const reports = []
 app.fixtureSites['https://relay.example'] = async request => {
  reports.push(await request.json())
  return Response.json({status: 'recorded'}, {status: 201})
 }
 await app.clock(Date.parse('2024-02-29T22:06Z'))
 const id = await app.addSite({timeZone: 'America/Los_Angeles'})
 await app.scheduled()
 // Both on-the-hour loads continue the previous visit, even across UTC midnight.
 for (const time of ['02-29T22:10', '02-29T22:45', '02-29T23:00', '02-29T23:40', '03-01T00:00', '03-01T00:35']) {
  await app.clock(Date.parse(`2024-${time}Z`))
  assert.equal((await app.collect(app.event(id))).status, 202)
 }
 const summary = await (await app.request(`/api/vane/summary?siteId=${id}&from=2024-02-29&to=2024-03-01`, {headers: {cookie: app.owner}})).json()
 assert.equal(summary.visits, 4, 'all four visits fall on the same site-local day')
 await app.clock(Date.parse('2024-03-01T01:04Z'))
 await app.scheduled()
 assert.equal(reports.length, 2, 'the midnight hour is still settling')
 await app.clock(Date.parse('2024-03-01T01:06Z'))
 await app.scheduled()
 assert.deepEqual(app.egress, Array(3).fill('https://relay.example/api/managed-mail/events'))
 assert.deepEqual(reports, [
  {type: 'site.qualified_visit', count: 2, idempotency_key: `visits-${id}-2024022922`, source_day: '2024-02-29'},
  {type: 'site.qualified_visit', count: 1, idempotency_key: `visits-${id}-2024022923`, source_day: '2024-02-29'},
  {type: 'site.qualified_visit', count: 1, idempotency_key: `visits-${id}-2024030100`, source_day: '2024-03-01'},
 ])
 const totals = {}
 for (const {source_day, count} of reports) totals[source_day] = (totals[source_day] ?? 0) + count
 assert.deepEqual(totals, {'2024-02-29': 3, '2024-03-01': 1})
})

test('undated and dated retries keep the exact queued bodies through lost acknowledgements', async t => {
 const app = await relayInstallation(t)
 await app.clock(at('10:06'))
 const id = await app.addSite()
 await app.scheduled()
 // Storage from the previous producer, already attempted and waiting to retry.
 const key = `visits-${id}-2026030309`
 const legacy = JSON.stringify({type: 'site.qualified_visit', count: 2, idempotency_key: key})
 await app.inspectDb.prepare(`INSERT INTO vane_number_events(idempotency_key,body,state,attempts,next_at,created_at)
  VALUES(?,?,'pending',1,?,?)`).bind(key, legacy, at('10:11'), at('10:06')).run()
 assert.equal((await app.collect(app.event(id))).status, 202)
 const calls = [], recorded = new Map()
 app.fixtureSites['https://relay.example'] = async request => {
  const body = await request.text(), {idempotency_key} = JSON.parse(body)
  calls.push(body)
  if (recorded.has(idempotency_key)) {
   if (recorded.get(idempotency_key) !== body) return Response.json({code: 'conflict'}, {status: 409})
   return Response.json({status: 'duplicate'}, {status: 200})
  }
  recorded.set(idempotency_key, body)
  // The relay recorded the event but the gateway lost the acknowledgement.
  return new Response(null, {status: 504})
 }
 await app.clock(at('11:06'))
 await app.scheduled()
 const dated = JSON.stringify({type: 'site.qualified_visit', count: 1, idempotency_key: `visits-${id}-2026030310`, source_day: '2026-03-03'})
 assert.deepEqual(calls, [legacy, dated])
 const queued = async () => {
  const {results} = await app.inspectDb.prepare('SELECT idempotency_key,body FROM vane_number_events ORDER BY created_at').all()
  for (const row of results) assert.equal(row.idempotency_key, JSON.parse(row.body).idempotency_key)
  return results.map(row => row.body)
 }
 assert.deepEqual(await queued(), [legacy, dated])
 await app.clock(at('11:12'))
 await app.scheduled()
 assert.deepEqual(calls, [legacy, dated, dated])
 assert.deepEqual(await queued(), [legacy])
 await app.clock(at('11:22'))
 await app.scheduled()
 assert.deepEqual(await queued(), [])
 await app.clock(at('12:06'))
 await app.scheduled()
 assert.deepEqual(calls, [legacy, dated, dated, legacy])
 assert.equal(recorded.size, 2)
})
