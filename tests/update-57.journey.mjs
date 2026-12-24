import { execFileSync } from 'node:child_process'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { installation } from './harness.mjs'
import { makeKey, ownAgent, stopKey } from './agent-door/own-key.mjs'
import { enroll, login } from './security-fixtures.mjs'

const { unstable_splitSqlQuery: split } = createRequire(import.meta.url)('wrangler')
const directory = 'migrations/core', added = '0139_vane_second_step_reset.sql', here = resolve('dist')
const RESET = '/auth/security/reset-second-step', ENROLL = '/auth/security/enroll'

/** A clean built 0.1.57, and the new migration given to its store before the new program serves, as an update does. */
async function released(t) {
  const parent = process.env.VANE_57_ROOT
  assert.ok(parent, 'Set VANE_57_ROOT to the clean built 0.1.57 release')
  const git = (...args) => execFileSync('git', ['-C', parent, ...args], { encoding: 'utf8' }).trim()
  assert.equal(git('rev-parse', 'HEAD'), 'd4ad1e365f3c8faf5491f4b49f56b1690a608b98')
  assert.equal(git('status', '--porcelain'), '')
  const files = (await readdir(join(parent, directory))).sort()
  assert.deepEqual((await readdir(directory)).sort(), [...files, added].sort(), 'the update brings one migration')
  for (const name of files) assert.ok((await readFile(join(directory, name))).equals(await readFile(join(parent, directory, name))), name)
  const app = await installation({ initialRoot: parent })
  t.after(() => app.close())
  t.after(() => assert.equal(git('status', '--porcelain'), ''))
  return { app, before: join(parent, 'dist'), migrate: async () => app.inspectDb.batch(split(await readFile(join(directory, added), 'utf8')).map(sql => app.inspectDb.prepare(sql))) }
}
const get = (app, path, cookie) => app.request(path, { headers: { cookie } })
const said = async response => { assert.equal(response.status, 200, await response.clone().text()); return response.json() }

test('A filled 0.1.57 store takes 0139 while 0.1.57 serves, updates, returns and updates again, and a reset second step survives every way', async t => {
  const { app, before, migrate } = await released(t)
  const at = iso => app.clock(Date.parse(iso + 'Z')), form = async (body, status = 303) => assert.equal((await app.form(body, app.owner)).status, status, body.operation)
  await at('2026-03-02T12:00')
  const siteId = await app.addSite({ paths: [], timeZone: 'UTC', retainForever: true, consent: 'not-required' })
  const load = async (iso, order) => {
    await at(iso)
    const page = app.event(siteId, { path: '/thanks' })
    assert.equal((await app.collect(page)).status, 202)
    if (order === undefined) return
    const { status } = await app.post('/api/vane/custom', { id: crypto.randomUUID(), siteId, page: page.id, name: 'Purchase', consent: 'not-required', orderId: order, revenue: { amount: 10, currency: 'USD' } }, '', { origin: 'https://fern.example' })
    return status < 300
  }
  await load('2026-03-02T12:00:00', 'A-1')
  await form({ operation: 'report.subscribe', siteId, frequency: 'weekly', weekday: '1', hour: '8' })
  const member = await app.invite('member@example.test', 'member'), lost = await enroll(app, member), own = await enroll(app, app.owner)
  await app.invite('left@example.test', 'member')
  const id = async email => (await app.dump()).oa_operators.find(row => row.email === email).id
  const person = await id('member@example.test'), left = await id('left@example.test')
  await form({ operation: 'team.remove', operatorId: left })
  const look = await makeKey(app, 'look'), ended = await makeKey(app, 'look')
  assert.deepEqual([look.status, ended.status], [201, 201])
  const [reader, stopped] = [look, ended].map(made => ownAgent(app, made.key.token))
  assert.equal((await stopKey(app, ended.key.agent)).status, 200)
  await at('2026-03-09T08:05'); await app.scheduled()
  const reports = () => app.sentMail.filter(mail => /weekly report/.test(mail.subject)).length
  assert.equal(reports(), 1)

  const figures = async () => {
    const { pageviews, visitors, visits, revenue } = await said(await get(app, `/api/vane/summary?siteId=${siteId}&from=2026-03-01&to=2026-04-01`, app.owner))
    return { pageviews, visitors, visits, total: revenue.total }
  }
  // Neither direction changes a stored row or a figure, starts a stopped key or sends a report again.
  const change = async dist => {
    const stored = await app.dump(), shown = await figures(), sent = reports()
    await app.switchBuild(dist)
    assert.deepEqual(await app.dump(), stored)
    await at('2026-03-09T09:00')
    assert.deepEqual(await figures(), shown)
    assert.equal((await reader.call('vane.sites.list', {})).error, undefined)
    assert.equal((await stopped.call('vane.sites.list')).status, 401)
    await app.scheduled()
    assert.equal(reports(), sent)
  }

  // The migration comes first, and 0.1.57 goes on beside it.
  const stored = await app.dump()
  await migrate()
  assert.deepEqual(await app.dump(), { ...stored, vane_second_step_resets: [], vane_security_deployment_sessions: [] })
  await load('2026-03-09T08:30')
  await login(app, 'owner@example.test')

  await change(here)
  // An order that 0.1.57 recorded is known to the new release, and new kinds of ID are taken.
  const paid = (await figures()).total
  for (const order of ['A-1', '#1002', '#1002', 1003, 1003]) assert.ok(await load('2026-03-09T09:10', order))
  assert.equal((await figures()).total, paid + 20)
  await form({ operation: 'team.readmit', operatorId: left, role: 'viewer', scope: 'chosen', ['site_' + siteId]: 'on' })
  assert.equal((await get(app, '/api/vane/sites', await login(app, 'left@example.test'))).status, 200)

  // The owner resets the member's lost authenticator, and the member has not set up the new one yet.
  const reset = async code => {
    assert.equal((await app.post('/auth/step-up', { action: 'credentials:mint', returnTo: '/app' }, app.owner)).status, 202)
    const link = app.sentMail.findLast(mail => JSON.stringify(mail.to).includes('owner@example.test')).html.match(/href="([^"]*\/auth\/confirm\?token=[^"]+)"/)[1]
    assert.equal((await app.post('/auth/confirm', { token: new URL(link.replaceAll('&amp;', '&'), app.origin).searchParams.get('token') }, app.owner)).status, 303)
    const page = await (await get(app, `${RESET}?person=${person}`, app.owner)).text()
    const done = await app.post(RESET, { person, lost: page.match(/name="lost" value="(\d+)"/)[1], ...(/name="code"/.test(page) ? { code } : {}) }, app.owner)
    assert.equal(done.status, 303, await done.text())
  }
  const pending = async () => (await app.dump()).vane_second_step_resets.map(row => row.operator_id)
  const arrives = async () => { const cookie = await login(app, 'member@example.test'); return { cookie, to: (await get(app, '/app', cookie)).headers.get('location') } }
  await reset(own.codes[0])
  assert.deepEqual(await pending(), [person])
  assert.equal((await arrives()).to, ENROLL)

  // What the undo warns of: 0.1.57 lets that person in with their email alone. Where everybody needs an authenticator it does not.
  await change(before)
  const open = await arrives()
  assert.equal(open.to, null)
  assert.equal((await get(app, '/api/vane/sites', open.cookie)).status, 200)
  assert.equal((await app.post('/auth/security/policy', { requireSecond: true }, app.owner)).status, 303)
  assert.equal((await get(app, '/app', open.cookie)).headers.get('location'), ENROLL)
  assert.equal((await get(app, '/api/vane/sites', open.cookie)).status, 403)
  assert.equal((await get(app, '/api/vane/sites', await login(app, 'left@example.test'))).status, 403, 'the person let in again is held like everybody')
  // 0.1.57 refuses the wider IDs, and the money with them.
  const held = (await figures()).total
  for (const order of ['#1004', 1005]) assert.equal(await load('2026-03-09T09:20', order), false)
  assert.equal((await figures()).total, held)
  // The member sets up the new authenticator there, and the row of the reset stays behind.
  const fresh = await enroll(app, open.cookie)
  assert.equal((await get(app, '/api/vane/sites', open.cookie)).status, 200)
  assert.deepEqual(await pending(), [person])

  // The next update asks for the authenticator that was set up on 0.1.57, and for nothing else.
  await change(here)
  const back = await arrives()
  assert.notEqual(back.to, ENROLL)
  assert.equal((await app.post('/auth/security/verify', { code: lost.codes[0] }, back.cookie)).status, 403, 'the lost one stays gone')
  assert.equal((await app.post('/auth/security/verify', { code: fresh.codes[0] }, back.cookie)).status, 303)
  assert.equal((await get(app, '/api/vane/sites', back.cookie)).status, 200)

  // The safe way: the reset is answered before going back, and 0.1.57 asks for the new authenticator.
  await reset(own.codes[1])
  const answered = await enroll(app, (await arrives()).cookie)
  assert.deepEqual(await pending(), [])
  await change(before)
  const safe = await login(app, 'member@example.test')
  assert.equal((await get(app, '/api/vane/sites', safe)).status, 403)
  assert.equal((await app.post('/auth/security/verify', { code: fresh.codes[1] }, safe)).status, 403)
  assert.equal((await app.post('/auth/security/verify', { code: answered.codes[0] }, safe)).status, 303)
  assert.equal((await get(app, '/api/vane/sites', safe)).status, 200)
})

test('A restored copy whose owner answered goes back and forth and sends everything once; one left waiting writes outside on 0.1.57 only', async t => {
  const { app, before, migrate } = await released(t), out = []
  app.fixtureSites['https://workflow.example'] = async () => { out.push('chat'); return new Response(null, { status: 202 }) }
  await migrate()
  await app.switchBuild(here)
  const start = Date.parse('2026-10-20T09:00:00Z'), form = async body => assert.ok([200, 303].includes((await app.form(body, app.owner)).status), body.operation)
  await app.clock(start)
  const siteId = await app.addSite({ paths: [], timeZone: 'UTC' })
  await form({ operation: 'report.subscribe', siteId, frequency: 'daily', hour: '8' })
  await form({ operation: 'report.subscribe', siteId, frequency: 'daily', hour: '8', email: 'partner@client.example' })
  await form({ operation: 'chat.teams.connect', siteId, label: 'Marketing', endpoint: 'https://workflow.example/hook' })
  await form({ operation: 'chat.schedule', siteId, connectionId: (await app.dump()).vane_chat_connections[0].id, frequency: 'daily', hour: '8' })
  // The next day after eight, twice, as the schedule does: what came due goes out once, to whom this says.
  let day = 0
  const morning = async () => {
    app.sentMail.length = out.length = 0
    await app.clock(start + ++day * 86_400_000)
    await app.scheduled(); await app.scheduled()
    return [...app.sentMail.filter(mail => /report,/.test(mail.subject)).map(mail => mail.to[0]), ...out].sort()
  }
  const everybody = ['chat', 'owner@example.test', 'partner@client.example'], team = ['owner@example.test']
  const again = async dist => { app.sentMail.length = out.length = 0; await app.switchBuild(dist); await app.clock(start + day * 86_400_000); await app.scheduled(); assert.deepEqual([app.sentMail, out], [[], []], 'the change itself sends nothing') }
  assert.deepEqual(await morning(), everybody)

  // What `rer import` writes for a copy that was just restored.
  const restored = async () => app.inspectDb.prepare("INSERT INTO vane_restore(id,digest,restored_by,at) VALUES(?,'d','rer import',?)").bind(`unsettled:${start + day * 86_400_000}:${crypto.randomUUID()}`, start).run()
  const row = async () => (await app.dump()).vane_restore.map(({ id }) => id.split(':').length > 1 ? id.split(':')[0] : 'answered')
  await restored()
  assert.deepEqual(await row(), ['unsettled'])
  await app.scheduled()
  assert.deepEqual(await row(), ['waiting'])
  assert.deepEqual(await morning(), team)
  // Left waiting: 0.1.57 does not ask and writes to everybody. After the next update the question is there again.
  await again(before)
  assert.deepEqual(await morning(), everybody)
  await again(here)
  assert.match(await (await get(app, '/app', app.owner)).text(), /data-live-copy/)
  assert.deepEqual(await morning(), team)

  // Answered first: every release sends each report once, and nothing is made up for.
  await form({ operation: 'restore.live' })
  assert.deepEqual(await row(), ['answered'])
  for (const dist of [before, here]) {
    await again(dist)
    assert.deepEqual(await morning(), everybody)
    assert.doesNotMatch(await (await get(app, '/app', app.owner)).text(), /data-live-copy/)
  }
})
