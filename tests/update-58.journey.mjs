import { execFileSync } from 'node:child_process'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { installation } from './harness.mjs'

const { unstable_splitSqlQuery: split } = createRequire(import.meta.url)('wrangler')
const directory = 'migrations/core', added = '0140_vane_gap_notes.sql', here = resolve('dist')
const www = 'https://fern.example', shop = 'https://shop.fern.example'
const plain = text => String(text).replaceAll('\u200b', '').replace(/[\u202f\u00a0]/g, ' ')

/** A clean built 0.1.58, and the new migration given to its store before the new program serves, as an update does. */
async function released(t) {
  const parent = process.env.VANE_58_ROOT
  assert.ok(parent, 'Set VANE_58_ROOT to the clean built 0.1.58 release')
  const git = (...args) => execFileSync('git', ['-C', parent, ...args], { encoding: 'utf8' }).trim()
  assert.equal(git('rev-parse', 'HEAD'), '1539649c2ebf676ec01368024b3d089689905cf4')
  assert.equal(git('status', '--porcelain'), '')
  const files = (await readdir(join(parent, directory))).sort()
  assert.deepEqual((await readdir(directory)).sort(), [...files, added].sort(), 'the update brings one migration')
  for (const name of files) assert.ok((await readFile(join(directory, name))).equals(await readFile(join(parent, directory, name))), name)
  const app = await installation({ initialRoot: parent })
  t.after(() => app.close())
  t.after(() => assert.equal(git('status', '--porcelain'), ''))
  return { app, before: join(parent, 'dist'), migrate: async () => app.inspectDb.batch(split(await readFile(join(directory, added), 'utf8')).map(sql => app.inspectDb.prepare(sql))) }
}

test('A filled 0.1.58 store takes 0140 while 0.1.58 serves, updates, goes back in the middle of a lost tag and updates again: no figure moves, no warning is lost or sent twice, and the note of an outage stays', async t => {
  const { app, before, migrate } = await released(t), at = (day, hour) => Date.parse(`${day}T00:00Z`) + hour * 3600000
  const act = async (operation, fields, status = 303) => { const r = await app.form({ operation, siteId, ...fields }, app.owner); assert.equal(r.status, status, `${operation}: ${await r.text()}`) }
  await app.clock(at('2026-03-02', 8))
  const siteId = await app.addSite({ paths: [], goals: {}, origins: [shop], timeZone: 'UTC', retainForever: true })
  let seen = 0
  const half = async (day, hour, origins = [www, shop]) => {
    await app.clock(at(day, hour) + 60000)
    await Promise.all(origins.flatMap(origin => [1, 2].map(async () => {
      const ip = `198.51.${100 + (++seen >> 8)}.${seen & 255}`
      assert.equal((await app.post('/api/vane/collect', app.event(siteId), '', { origin, 'cf-connecting-ip': ip })).status, 202)
    })))
    await app.scheduled()
  }
  const morning = async (day, hour) => { await app.clock(at(day, hour)); await app.scheduled() }
  await act('alert.create', { metric: 'pageviews', direction: 'below', threshold: '2', cooldown: '6', quietFrom: '19:00', quietTo: '08:00' })
  await act('alert.create', { metric: 'silent-site', cooldown: '6', quietFrom: '18:00', quietTo: '10:30' })
  await act('report.subscribe', { frequency: 'daily', weekday: '1', hour: '8' })
  await act('maintenance.add', { kind: 'weekly', weekday: '7', from: '02:00', to: '03:00' })
  for (const day of ['2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05', '2026-03-06', '2026-03-09', '2026-03-10']) {
    await morning(day, 8.1)
    for (let hour = 9; hour < 18; hour += 0.5) await half(day, hour)
  }
  await act('tracking-outage.record', { start: '2026-03-05T20:00', end: '2026-03-05T21:00', clock: 'site' })

  const figures = async () => {
    const response = await app.request(`/api/vane/summary?siteId=${siteId}&from=2026-03-01&to=2026-04-01`, { headers: { cookie: app.owner } })
    assert.equal(response.status, 200)
    const { pageviews, visitors, visits } = await response.json()
    return { pageviews, visitors, visits }
  }
  const page = async section => { const response = await app.request(`/app/sites/${siteId}?section=${section}`, { headers: { cookie: app.owner } }); assert.equal(response.status, 200); return plain(await response.text()) }
  // Neither direction changes a stored row or a figure by itself, and both sections open.
  const change = async dist => {
    const stored = await app.dump(), shown = await figures()
    await app.switchBuild(dist)
    assert.deepEqual(await app.dump(), stored)
    assert.deepEqual(await figures(), shown)
    for (const section of ['report', 'settings', 'history']) await page(section)
  }
  const warnings = () => app.sentMail.filter(m => /No page loads from|Tracking health/.test(m.subject)).map(m => plain(m.subject))
  const reports = () => app.sentMail.filter(m => /daily report/.test(m.subject)).length

  // The migration comes first, and 0.1.58 goes on beside it: it records, warns and reports as before.
  const stored = await app.dump()
  await migrate()
  const empty = (rows, column) => rows.map(row => ({ ...row, [column]: null }))
  assert.deepEqual(await app.dump(), { ...stored, vane_alerts: empty(stored.vane_alerts, 'silent_json'), vane_tracking_outages: empty(stored.vane_tracking_outages, 'note') })
  await morning('2026-03-11', 8.1)
  for (let hour = 9; hour < 18; hour += 0.5) await half('2026-03-11', hour)
  await act('tracking-outage.record', { start: '2026-03-04T20:00', end: '2026-03-04T21:00', clock: 'site' })
  assert.deepEqual(warnings(), [])

  // Updated. The shop's tag is lost from 10:00 to 15:00 on Thursday, and that is named once.
  await change(here)
  const outage = (await app.dump()).vane_tracking_outages.find(o => o.start_at === at('2026-03-04', 20))
  await act('tracking-outage.correct', { id: outage.id, start: '2026-03-04T20:00', end: '2026-03-04T22:00', clock: 'site', note: 'Found by the agency' })
  await act('maintenance.add', { kind: 'weekly', weekday: '6', from: '23:00', to: '01:00' })
  await morning('2026-03-12', 8.1)
  const sent = reports()
  for (let hour = 9; hour < 13.5; hour += 0.5) await half('2026-03-12', hour, hour >= 10 ? [www] : undefined)
  const hourly = 'Fern Studio: No page loads from shop.fern.example'
  assert.deepEqual(warnings(), [hourly])

  // Back to 0.1.58 while the tag is still missing. It keeps the windows, the outage and the note, and tells nothing twice.
  await change(before)
  assert.match(await page('settings'), /Saturdays 23:00–24:00.*Sundays 00:00–01:00/s)
  assert.doesNotMatch(await page('settings'), /Found by the agency/)
  for (let hour = 13.5; hour < 15; hour += 0.5) await half('2026-03-12', hour, [www])
  assert.deepEqual(warnings(), [hourly])

  // Updated again: the same silence stays told, the note is there, and the daily finding waits for the end of quiet hours.
  await change(here)
  assert.match(await page('settings'), /Found by the agency/)
  for (let hour = 15; hour < 18; hour += 0.5) await half('2026-03-12', hour)
  assert.deepEqual(warnings(), [hourly])
  await morning('2026-03-13', 9.1)
  assert.equal(reports(), sent + 1)
  assert.deepEqual(warnings(), [hourly], 'quiet hours hold it')

  // Back and forth once more with the finding still held: 0.1.58 leaves it alone, and the next update sends it once.
  await change(before)
  await morning('2026-03-13', 9.5)
  assert.deepEqual(warnings(), [hourly])
  await change(here)
  for (const hour of [10.6, 10.7, 12]) await morning('2026-03-13', hour)
  assert.deepEqual(warnings(), [hourly, 'Fern Studio: Tracking health: no page loads for part of a day from shop.fern.example'])
  assert.equal(reports(), sent + 1)
  assert.deepEqual((await app.dump()).vane_tracking_outages.map(o => [o.end_at, o.note]).sort((x, y) => x[0] - y[0]), [[at('2026-03-04', 22), 'Found by the agency'], [at('2026-03-05', 21), null]])
  assert.ok(await app.archive())
})
