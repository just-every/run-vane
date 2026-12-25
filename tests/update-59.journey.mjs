import { execFileSync } from 'node:child_process'
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { installation } from './harness.mjs'

const directory = 'migrations/core', here = resolve('dist')
const www = 'https://fern.example', shop = 'https://shop.fern.example'
const plain = text => String(text).replaceAll('\u200b', '').replace(/[\u202f\u00a0]/g, ' ')
const at = (day, hour) => Date.parse(`${day}T00:00Z`) + hour * 3600000

/** A built 0.1.59 without any change of its own. The update brings no migration, so both programs serve one store. */
async function released() {
  const parent = process.env.VANE_59_ROOT
  assert.ok(parent, 'Set VANE_59_ROOT to the clean built 0.1.59 release')
  const git = (...args) => execFileSync('git', ['-C', parent, ...args], { encoding: 'utf8' }).trim()
  assert.equal(git('rev-parse', 'HEAD'), '465d8e6b8babdecc93f0f5cda98fd33f5609bd4c')
  assert.equal(git('diff', 'HEAD', '--name-only'), '')
  const files = (await readdir(join(parent, directory))).sort()
  assert.deepEqual((await readdir(directory)).sort(), files, 'the update brings no migration')
  for (const name of files) assert.ok((await readFile(join(directory, name))).equals(await readFile(join(parent, directory, name))), name)
  return { parent, before: join(parent, 'dist') }
}

test('A filled 0.1.59 store updates, goes back and updates again: no row and no figure moves, and a reader who may see visitors only never gets the sales', async t => {
  const { parent, before } = await released(), app = await installation({ initialRoot: parent })
  t.after(() => app.close())
  await app.clock(at('2026-03-02', 7))
  const site = await app.addSite({ paths: [], goals: {}, origins: [shop], timeZone: 'UTC', currency: 'EUR', retainForever: true, consent: 'not-required', customGoals: { order: { event: 'order', revenue: true, currency: 'EUR' } } })
  const act = async (operation, fields, status = 303) => { const r = await app.form({ operation, siteId: site, ...fields }, app.owner); assert.equal(r.status, status, `${operation}: ${await r.text()}`) }
  const page = async section => { const r = await app.request(`/app/sites/${site}?section=${section}`, { headers: { cookie: app.owner } }); assert.equal(r.status, 200); return plain(await r.text()) }
  const figures = async () => { const r = await app.request(`/api/vane/summary?siteId=${site}&from=2026-03-01&to=2026-05-01`, { headers: { cookie: app.owner } }); const { pageviews, visitors, goals, revenue } = await r.json(); return { pageviews, visitors, goals, revenue } }
  let seen = 0, last = 0
  // Four visits on the website and two in the shop, one of which orders for 40 euros. The alerts are read each morning.
  const day = async (date, { orders = 1, consent = 'not-required' } = {}) => {
    await app.clock(at(date, 9.1))
    await app.scheduled()
    for (const [i, origin] of [www, www, www, www, shop, shop].entries()) {
      await app.clock(last = at(date, 10 + i))
      const visit = app.event(site, { id: randomUUID(), consent }), from = { origin, 'cf-connecting-ip': `198.51.${100 + (++seen >> 8)}.${seen & 255}` }
      assert.equal((await app.post('/api/vane/collect', visit, '', from)).status, 202)
      if (i === 5) for (let n = 0; n < orders; n++) assert.equal((await app.post('/api/vane/custom', { id: randomUUID(), siteId: site, page: visit.id, name: 'order', consent, revenue: { amount: 40, currency: 'EUR' } }, '', from)).status, 202)
    }
  }
  const dates = (from, count) => Array.from({ length: count }, (_, i) => new Date(at(from, 0) + i * 86400000).toISOString().slice(0, 10))
  const change = async dist => {
    const stored = await app.dump(), shown = await figures()
    await app.switchBuild(dist)
    await app.clock(last) // a new process starts on the computer's own time
    assert.deepEqual(await app.dump(), stored)
    assert.deepEqual(await figures(), shown)
    for (const section of ['report', 'settings', 'history']) await page(section)
  }
  const mailsTo = who => app.sentMail.filter(m => JSON.stringify(m.to).includes(who))
  for (const metric of ['silent-site', 'silent-page', 'silent-goal']) await act('alert.create', { metric, cooldown: '6' })
  await act('report.subscribe', { email: 'team@fern.example', frequency: 'daily', weekday: '1', hour: '9' })
  await act('maintenance.add', { kind: 'once', day: '2026-03-10', from: '11:00', to: '13:00' })
  await act('tracking-outage.record', { start: '2026-03-05T20:00', end: '2026-03-05T21:00', clock: 'site' })
  for (const date of dates('2026-03-02', 30)) await day(date)

  // Forward: the new program reads what 0.1.59 stored, and the owner gives a lender a report without the sales.
  await change(here)
  await act('report.subscribe', { email: 'lender@outside.example', frequency: 'daily', weekday: '1', hour: '9', figures: 'visitors' })
  const link = await app.form({ operation: 'share.create', siteId: site, label: 'Lender', share_totals: 'on' }, app.owner)
  const shared = (await link.text()).match(/\/share\/vane_s_[0-9a-f]{64}/)[0], lentPage = async () => { const r = await app.request(shared); return { status: r.status, text: plain(await r.text()) } }
  assert.equal((await lentPage()).status, 200)
  assert.doesNotMatch((await lentPage()).text, /onversion/)
  for (const date of dates('2026-04-01', 2)) await day(date)
  assert.ok(mailsTo('lender@outside.example').length)
  const lent = mailsTo('lender@outside.example').length, team = mailsTo('team@fern.example').length

  // Back: 0.1.59 knows no report without sales. It sends the lender nothing rather than too much, and everybody else as before.
  await change(before)
  for (const date of dates('2026-04-03', 2)) await day(date)
  assert.equal(mailsTo('lender@outside.example').length, lent)
  // Nor does it open the lender's link, because it would show there how many ordered.
  assert.deepEqual([(await lentPage()).status, /onversion/.test((await lentPage()).text)], [500, false])
  assert.ok(mailsTo('team@fern.example').length > team)

  // Forward again: the lender's report and link go on.
  await change(here)
  assert.equal((await lentPage()).status, 200)
  for (const date of dates('2026-04-05', 2)) await day(date)
  assert.ok(mailsTo('lender@outside.example').length > lent)
  for (const mail of mailsTo('lender@outside.example')) for (const part of [mail.text, mail.html]) assert.doesNotMatch(part, /EUR|€|Revenue|order\b/i)
  const { pageviews, goals } = await figures()
  assert.deepEqual([pageviews, goals], [36 * 6, 36], 'every visit and order once, whichever program took it')
})
