import { execFileSync } from 'node:child_process'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { installation } from './harness.mjs'
import { makeKey, ownAgent, stopKey } from './agent-door/own-key.mjs'

const directory = 'migrations/core'

test('A filled 0.1.56 store updates, returns and updates again with its figures, settings, keys, mail, waiting proposal and unsubscribe links', async t => {
  const parent = process.env.VANE_56_ROOT
  assert.ok(parent, 'Set VANE_56_ROOT to the clean built 0.1.56 release')
  const git = (...args) => execFileSync('git', ['-C', parent, ...args], { encoding: 'utf8' }).trim()
  assert.equal(git('rev-parse', 'HEAD'), 'd099e117ad9bef3c48260a0b7454a932fdbb16b7')
  assert.equal(git('status', '--porcelain'), '')
  const files = (await readdir(join(parent, directory))).sort()
  assert.deepEqual((await readdir(directory)).sort(), files, 'the update brings no migration')
  for (const name of files) assert.ok((await readFile(join(directory, name))).equals(await readFile(join(parent, directory, name))), name)

  const app = await installation({ initialRoot: parent })
  t.after(() => app.close())
  const at = iso => app.clock(Date.parse(iso + 'Z')), run = async iso => { await at(iso); await app.scheduled() }
  const form = async body => assert.equal((await app.form(body, app.owner)).status, 303, body.operation)
  await at('2026-03-02T12:00')
  const siteId = await app.addSite({ paths: [], timeZone: 'UTC', retainForever: true })
  const load = async (iso, person, path = '/', source) => {
    await at(iso)
    assert.equal((await app.post('/api/vane/collect', app.event(siteId, { path, ...(source ? { source } : {}) }), '', { origin: 'https://fern.example', 'cf-connecting-ip': '203.0.113.' + person })).status, 202)
  }

  // What 0.1.56 holds before the update.
  await load('2026-03-02T12:00:00', 1, '/', 'www.google.com'); await load('2026-03-02T12:00:30', 1, '/thanks')
  await load('2026-03-03T12:00:00', 2)
  await form({ operation: 'report.subscribe', siteId, frequency: 'weekly', weekday: '1', hour: '8' })
  for (const name of ['first', 'second', 'third']) {
    await app.invite(name + '@example.test', 'member')
    await form({ operation: 'report.subscribe', siteId, frequency: 'weekly', weekday: '1', hour: '8', email: name + '@example.test' })
  }
  const look = await makeKey(app, 'look'), ended = await makeKey(app, 'look')
  assert.deepEqual([look.status, ended.status], [201, 201])
  const [reader, stopped] = [look, ended].map(made => ownAgent(app, made.key.token))
  assert.equal((await stopKey(app, ended.key.agent)).status, 200)
  const proposed = await app.post('/api/vane/commands', { command: 'site.configure', input: { siteId, name: 'Fern', origin: 'https://fern.example', config: { ...JSON.parse((await app.dump()).vane_sites[0].config_json), excludePaths: ['/private/**'] } } }, app.owner)
  assert.equal(proposed.status, 201, await proposed.clone().text())
  const proposal = (await proposed.json()).id
  await run('2026-03-09T08:05')
  const reports = email => app.sentMail.filter(mail => mail.to[0] === email && /weekly report/.test(mail.subject))
  const link = email => new URL(reports(email).at(-1).text.match(/Unsubscribe with one click: (\S+)/)[1]).pathname
  for (const name of ['first', 'second', 'third']) assert.equal(reports(name + '@example.test').length, 1, name)
  const old = Object.fromEntries(['first', 'second', 'third'].map(name => [name, link(name + '@example.test')]))

  const read = async (name, args) => { const { result, error } = await reader.call(name, args), { as_of, ...rest } = result ?? {}; assert.equal(error, undefined); return rest }
  const page = async section => (await (await app.request(`/app/sites/${siteId}?section=${section}&from=2026-03-02&to=2026-03-05`, { headers: { cookie: app.owner } })).text()).replace(/<(script|style)[\s\S]*?<\/\1>/g, '').replace(/<[^>]+>/g, '\n').split('\n').map(line => line.trim()).filter(Boolean)
  const answers = async () => ({
    week: await (await app.request('/api/vane/summary?' + new URLSearchParams({ siteId, from: '2026-03-02', to: '2026-03-05' }), { headers: { cookie: app.owner } })).json(),
    figures: await read('vane.stats.query', { site_id: siteId, from: '2026-03-02', to: '2026-03-05', metrics: ['visits', 'pageviews', 'visitors', 'bounce_rate', 'visit_duration'] }),
    sites: await read('vane.sites.list', {}), settings: await page('settings'), report: await page('report'),
  })
  const subscribers = async () => (await app.dump()).vane_report_subscriptions.map(row => row.email).sort()
  // Neither direction changes a stored row or any answer.
  const change = async (dist, iso) => {
    await at(iso)
    const before = await answers(), stored = await app.dump()
    await app.switchBuild(dist)
    assert.deepEqual(await app.dump(), stored)
    await at(iso)
    assert.deepEqual(await answers(), before)
    assert.equal((await stopped.call('vane.sites.list')).status, 401)
  }

  await change(resolve('dist'), '2026-03-09T09:00')
  await app.scheduled()
  assert.equal(reports('first@example.test').length, 1, 'no report is sent twice')
  // A link that 0.1.56 sent ends its reader's subscription after the update.
  assert.match(await (await app.request(old.first)).text(), /unsubscribed/i)
  assert.deepEqual(await subscribers(), ['owner@example.test', 'second@example.test', 'third@example.test'])
  // Signing in answers before the mail has gone out, and the mail still goes out.
  await app.signIn()
  await form({ operation: 'proposal.approve', id: proposal })
  await load('2026-03-10T12:00:00', 3)
  await run('2026-03-16T08:05')
  assert.deepEqual(['first', 'second'].map(name => reports(name + '@example.test').length), [1, 2])
  assert.equal(link('second@example.test'), old.second, 'the link of a subscription stays the same')

  await change(join(parent, 'dist'), '2026-03-16T09:00')
  await app.scheduled()
  assert.equal(reports('second@example.test').length, 2)
  assert.match(await (await app.request(link('second@example.test'))).text(), /unsubscribed/i)
  assert.deepEqual(await subscribers(), ['owner@example.test', 'third@example.test'])
  await app.signIn()
  await load('2026-03-17T12:00:00', 4)

  await change(resolve('dist'), '2026-03-17T13:00')
  assert.match(await (await app.request(old.third)).text(), /unsubscribed/i)
  const last = await app.dump()
  assert.deepEqual(JSON.parse(last.vane_sites[0].config_json).excludePaths, ['/private/**'])
  assert.equal(last.vane_proposals.find(row => row.id === proposal).state, 'approved')
  const { series } = await (await app.request('/api/vane/summary?' + new URLSearchParams({ siteId, from: '2026-03-02', to: '2026-03-18' }), { headers: { cookie: app.owner } })).json()
  assert.deepEqual(series.map(day => day.pageviews), [2, 1, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1])
  assert.equal(git('status', '--porcelain'), '')
})
