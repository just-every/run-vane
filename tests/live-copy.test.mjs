import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { restoredStatements } from '../scripts/installer/restored.mjs'
import { installation } from './harness.mjs'
import { backup, cloudflare, ledger, restore } from './hosted-archives.mjs'

const DAY = 86_400_000, WAITS = /^not sent: this Vane was restored from a backup, and the owner has not yet said that it is the live one$/

// One site that writes to everybody: the owner, an outside address, a client's own user, a chat room, a webhook and a bucket.
async function start(t) {
  const app = await installation(), folder = await mkdtemp(join(tmpdir(), 'vane-live-copy-'))
  t.after(() => app.close())
  t.after(() => rm(folder, { recursive: true, force: true }))
  const seen = { mail: () => app.sentMail.splice(0).filter(mail => /report,|above 0/.test(mail.subject)).map(mail => `${mail.to[0]} ${/report,/.test(mail.subject) ? 'report' : 'alert'}`).sort(), out: [] }
  for (const [origin, status] of [['https://workflow.example', 202], ['https://hooks.example', 200], ['https://files.example', 200]]) app.fixtureSites[origin] = async request => { seen.out.push(`${request.method} ${new URL(request.url).hostname}`); return new Response(null, { status }) }
  let now = Date.parse('2026-10-20T09:00:00Z')
  await app.clock(now)
  const id = await app.addSite({ paths: [], timeZone: 'UTC' })
  const act = async (body, cookie = app.owner, status = [200, 303]) => { const response = await app.form(body, cookie); assert.ok([status].flat().includes(response.status), `${body.operation} ${response.status}`); return response }
  await act({ operation: 'agency.client.create', name: 'Oak' })
  const [client] = (await (await app.request('/api/vane/agency', { headers: { cookie: app.owner } })).json()).clients
  await act({ operation: 'agency.site.assign', siteId: id, clientId: client.id })
  await act({ operation: 'agency.invite', email: 'client@oak.example', clientId: client.id })
  const clientUser = await app.accept('client@oak.example'), admin = await app.invite('admin@example.test', 'admin')
  for (const [body, cookie] of [[{}], [{ email: 'partner@client.example' }], [{}, clientUser], [{}, admin]]) await act({ operation: 'report.subscribe', siteId: id, frequency: 'daily', hour: '8', ...body }, cookie)
  await act({ operation: 'chat.teams.connect', siteId: id, label: 'Marketing', endpoint: 'https://workflow.example/hook' })
  const chat = (await app.dump()).vane_chat_connections[0].id
  await act({ operation: 'chat.schedule', siteId: id, connectionId: chat, frequency: 'daily', hour: '8' })
  await act({ operation: 'webhook.create', siteId: id, url: 'https://hooks.example/vane', 'event_goal.conversions': 'on', 'event_traffic.alert': 'on' })
  await act({ operation: 'export.save', siteId: id, endpoint: 'https://files.example', bucket: 'figures', accessKeyId: 'SYNTHETIC1', secretAccessKey: 'synthetic-secret' })
  const people = Object.fromEntries((await app.dump()).oa_operators.map(person => [person.email, person.id]))
  await act({ operation: 'alert.create', siteId: id, metric: 'pageviews', direction: 'above', threshold: '0', cooldown: '1', webhooks: 'on', ['chat_' + chat]: 'on', ['person_' + people['owner@example.test']]: 'on', ['person_' + people['client@oak.example']]: 'on' })
  const run = async at => { now = at; await app.clock(now); await app.scheduled(); await app.scheduled() }
  // The next day at 8:00 the reports are due, and a visitor has just come.
  const day = async () => {
    await run(Date.parse(new Date(now + DAY).toISOString().slice(0, 10) + 'T06:00:00Z'))
    seen.mail()
    await app.clock(now += 2 * 3_600_000)
    const load = app.event(id)
    for (const path of ['/', '/thanks']) assert.equal((await app.collect({ ...load, id: crypto.randomUUID(), path })).status, 202)
    await run(now + 60_000)
    return { mail: seen.mail(), out: [...new Set(seen.out.splice(0))].sort() }
  }
  await ledger(app.inspectDb)
  return { app, id, chat, admin, clientUser, act, day, run, seen, file: name => join(folder, name), api: await cloudflare(t, app.inspectDb), all: async sql => (await app.inspectDb.prepare(sql).all()).results }
}
const everywhere = ['POST hooks.example', 'POST workflow.example', 'PUT files.example'], everybody = ['admin@example.test report', 'client@oak.example alert', 'client@oak.example report', 'owner@example.test alert', 'owner@example.test report', 'partner@client.example report']

test('a restored copy writes to nobody outside the team until its owner says once that it is the live one', async t => {
  const { app, id, chat, admin, clientUser, act, day, seen, file, api, all } = await start(t)
  const page = async (cookie = app.owner, path = '/app') => (await app.request(path, { headers: { cookie } })).text()
  const said = () => all("SELECT actor,subject FROM vane_audit WHERE action='restore.live'")
  // Restored by an earlier release, or never: nothing changes.
  await app.inspectDb.prepare("INSERT INTO vane_restore(id,digest,restored_by,at) VALUES(?,'d','rer import',1)").bind(crypto.randomUUID()).run()
  assert.deepEqual(await day(), { mail: everybody, out: everywhere })
  assert.ok(!(await page()).includes('data-live-copy'))
  await act({ operation: 'restore.live' })
  assert.deepEqual(await said(), [], 'there was nothing to say')

  await backup(api, file('first.rer'))
  await app.inspectDb.prepare((await restoredStatements(file('first.rer'))).statements[0]).run()
  assert.match(await page(), /data-live-copy.*This copy is the live one/, 'the owner is asked from the first moment')
  await app.clock(Date.parse('2026-10-22T05:00:00Z'))
  await app.scheduled()
  const before = (await all('SELECT MAX(rowid) AS n FROM vane_report_sends'))[0].n ?? 0
  assert.deepEqual(await day(), { mail: ['admin@example.test report', 'owner@example.test alert', 'owner@example.test report'], out: [] })
  const sends = await all(`SELECT email,state,reason FROM vane_report_sends WHERE rowid>${before} ORDER BY email`)
  assert.deepEqual(sends.map(send => [send.email, send.state]), [['admin@example.test', 'sent'], ['client@oak.example', 'failed'], ['owner@example.test', 'sent'], ['partner@client.example', 'failed']])
  for (const send of sends) if (send.state === 'failed') assert.match(send.reason, WAITS)
  for (const table of ['vane_chat_log', 'vane_webhook_attempts']) {
    const column = table === 'vane_chat_log' ? 'reason' : 'outcome', rows = await all(`SELECT ${column} AS reason FROM ${table} ORDER BY rowid DESC LIMIT 2`)
    assert.equal(rows.length, 2, table)
    for (const { reason } of rows) assert.match(reason, WAITS)
  }
  assert.match((await all('SELECT outcome FROM vane_alert_log ORDER BY rowid DESC LIMIT 1'))[0].outcome, /^sent to your team: email accepted by the mail provider for one person, .*; to everyone else not sent: this Vane was restored/)
  assert.deepEqual((await day()).out, [])
  assert.match((await all('SELECT last_result FROM vane_exports'))[0].last_result, /^2026-10-22 not sent: this Vane was restored/)
  assert.match(await page(app.owner, `/app/sites/${id}?section=settings`), /not sent: this Vane was restored from a backup/)
  // Nor by hand.
  await act({ operation: 'chat.test', id: chat })
  await act({ operation: 'export.run', siteId: id }, app.owner, 409)
  assert.deepEqual(seen.out, [])

  // Only the owner, from their own page.
  for (const cookie of [admin, clientUser]) {
    assert.ok(!(await page(cookie)).includes('data-live-copy'))
    await act({ operation: 'restore.live' }, cookie, 403)
  }
  const key = (await (await act({ operation: 'apikey.create', kind: 'stats', label: 'Reader', [`site_${id}`]: 'on' })).text()).match(/data-api-key>(vane_k_[0-9a-f]{64})</)[1]
  const send = headers => app.request('/app/action', { method: 'POST', headers: { origin: app.origin, 'content-type': 'application/x-www-form-urlencoded', ...headers }, body: 'operation=restore.live' })
  assert.equal((await send({ authorization: 'Bearer ' + key })).status, 401)
  assert.equal((await send({ cookie: app.owner, origin: 'https://foreign.example' })).status, 403)
  assert.equal((await app.post('/app/action', { operation: 'restore.live' }, app.owner)).status, 400)
  assert.equal((await app.post('/api/vane/commands', { command: 'restore.live', input: {} }, app.owner)).status, 400)
  assert.deepEqual(await said(), [])

  // A backup of this copy still waits where it is restored, whatever its older rows say.
  await backup(api, file('waiting.rer'))
  const again = await restore(t, file('waiting.rer'))
  assert.deepEqual((await again.all('SELECT id FROM vane_restore ORDER BY id')).map(row => row.id.split(':')[0]).filter(name => /^[a-z]+$/.test(name)), ['unsettled', 'waiting'])

  await Promise.all([act({ operation: 'restore.live' }), act({ operation: 'restore.live' })])
  await act({ operation: 'restore.live' })
  assert.deepEqual(await said(), [{ actor: (await all("SELECT id FROM oa_operators WHERE role='owner'"))[0].id, subject: 'installation' }], 'once, however often it is pressed')
  assert.ok(!(await page()).includes('data-live-copy'))
  assert.match(await page(app.owner, '/app?section=audit'), /Said that this restored copy is the live one/)
  await app.scheduled()
  assert.deepEqual([seen.mail(), seen.out], [[], []], 'nothing is made up for')
  assert.deepEqual(await day(), { mail: everybody, out: everywhere })
  assert.deepEqual(await all('SELECT last_day FROM vane_exports'), [{ last_day: '2026-10-23' }])
})
