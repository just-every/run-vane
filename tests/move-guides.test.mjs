import test from 'node:test'
import assert from 'node:assert/strict'
import { installation } from './harness.mjs'
import { businessRing, companyAgent } from './agent-door/business.mjs'

// The steps of docs/move-from-plausible.md and docs/move-from-google-analytics.md that are about what may go wrong, done
// with files made here and a true record written down first.
const day = n => `2026-03-${String(n).padStart(2, '0')}`, compact = n => day(n).replaceAll('-', ''), key = () => crypto.randomUUID()
const saved = (from, to, truth) => ['"date","visitors","pageviews","bounces","visits","visit_duration"',
  ...Object.entries(truth).filter(([n]) => n >= from && n <= to).map(([n, views]) => `"${day(n)}",${views},${views},${views},${views},0`)].join('\n') + '\n'
const views = csv => { const [head, ...lines] = csv.trim().split(/\r?\n/).map(line => line.replaceAll('"', '').split(',')); return lines.map(line => ({ day: line[head.indexOf('date')], views: Number(line[head.indexOf('pageviews')]) })) }
const sum = rows => rows.reduce((total, row) => total + row.views, 0)
/** The files of a ZIP without compression, as Vane writes it. */
function files(bytes) {
  const buffer = Buffer.from(bytes), found = {}
  for (let at = 0; buffer.readUInt32LE(at) === 0x04034b50;) {
    assert.equal(buffer.readUInt16LE(at + 8), 0, 'stored')
    const size = buffer.readUInt32LE(at + 18), name = at + 30, body = name + buffer.readUInt16LE(at + 26) + buffer.readUInt16LE(at + 28)
    found[buffer.toString('utf8', name, name + buffer.readUInt16LE(at + 26))] = buffer.toString('utf8', body, body + size)
    at = body + size
  }
  return found
}
async function visit(app, siteId, n, count, origin = 'https://fern.example') {
  await app.clock(Date.parse(day(n) + 'T12:00Z'))
  for (let i = 0; i < count; i++) assert.equal((await app.post('/api/vane/collect', app.event(siteId), '', { origin, 'cf-connecting-ip': `198.51.100.${i + 1}` })).status, 202)
}

test('Going back to Plausible: one saved ZIP and Vane’s ZIP, cut at one day, hold every day once, and uncut or with two saved ZIPs they do not', async t => {
  const ring = await businessRing(), app = await installation({ vars: ring.vars })
  t.after(() => app.close())
  // True page views. Plausible counted 2 to 6 March, Vane 5 to 8 March, both together on the 5th and 6th.
  const truth = { 2: 4, 3: 6, 4: 5, 5: 7, 6: 3, 7: 8, 8: 2 }, total = Object.values(truth).reduce((a, b) => a + b)
  await app.clock(Date.parse('2026-03-05T08:00Z'))
  const site_id = await app.addSite({ paths: [], goals: {}, timeZone: 'UTC', retainForever: true })
  const { call } = await (await companyAgent(app, ring)).connect({ scope: 'vane:read vane:history' }), document = saved(2, 4, truth)
  const { fingerprint } = await call('vane.history.preview', { site_id, document, cutover: day(5) })
  assert.equal((await call('vane.history.apply', { site_id, document, cutover: day(5), fingerprint, idempotency_key: key() })).complete, true)
  for (const n of [5, 6, 7, 8]) await visit(app, site_id, n, truth[n])
  await app.clock(Date.parse('2026-03-09T08:00Z'))
  const download = async (query = '') => files(await (await app.request('/api/vane/site-zip?siteId=' + site_id + query, { headers: { cookie: app.owner } })).arrayBuffer()), zip = await download()
  const own = views(zip[Object.keys(zip).find(name => name.startsWith('imported_visitors_'))]), last = views(saved(2, 6, truth)), first = views(saved(2, 4, truth))
  // The saved ZIP stays as it is, and Vane's begins on the day after it. Plausible takes the days of an import from the file
  // names and cuts off what another import holds, so the names must not reach into each other either.
  const after = await download('&first=' + day(7)), name = Object.keys(after).find(name => name.startsWith('imported_visitors_'))
  assert.equal(name, 'imported_visitors_20260307_20260308.csv')
  assert.ok(Object.entries(after).filter(([file]) => file.startsWith('imported_')).every(([file, text]) => file.includes('_20260307_') && !text.includes(day(6))))
  const cut = day(7), joined = [...last, ...views(after[name])]
  assert.deepEqual(joined, [...last.filter(row => row.day < cut), ...own.filter(row => row.day >= cut)])
  assert.match(zip['read_first.txt'], /- The first day Vane counted is 2026-03-05, which can be only part of a day\./)
  assert.deepEqual(joined.map(row => [row.day, row.views]), Object.entries(truth).map(([n, count]) => [day(n), count]))
  assert.equal(sum(joined), total)
  assert.equal(sum(last) + sum(own), total + truth[5] + truth[6], 'uncut, the weeks of both count twice')
  assert.equal(sum(first) + sum(joined), total + truth[2] + truth[3] + truth[4], 'a second saved ZIP repeats its days')
  // The imported days are in a file of their own, which says whose they are.
  assert.ok(Object.keys(zip).some(name => name.startsWith('plausible_') && zip[name].includes(day(2))))
  assert.ok(!own.some(row => row.day < day(5)))
})

test('Matching totals hide a gap: the shop’s lost day is made up by a good day on the website, and only the day by hostname and the note name it', async t => {
  const ring = await businessRing(), app = await installation({ vars: ring.vars }), shop = 'https://shop.fern.example'
  t.after(() => app.close())
  await app.clock(Date.parse('2026-03-02T08:00Z'))
  const site_id = await app.addSite({ paths: [], goals: {}, origins: [shop], timeZone: 'UTC', retainForever: true }), truth = {}
  const { call } = await (await companyAgent(app, ring)).connect({ scope: 'vane:read vane:history' })
  for (const n of [2, 3, 4, 5, 6]) { await visit(app, site_id, n, 10); await visit(app, site_id, n, 6, shop); truth[n] = 16 }
  // On the 9th the shop lost its tag: 6 true page views are missing. A newsletter brought 6 more to the website on that day.
  await visit(app, site_id, 9, 16)
  truth[9] = 22
  await visit(app, site_id, 10, 10); await visit(app, site_id, 10, 6, shop); truth[10] = 16
  await app.clock(Date.parse('2026-03-11T08:00Z'))
  // Google had no gap, but it missed the six who declined its banner, so its total is Vane's.
  const document = ['date,sessions,screenPageViews', ...Object.keys(truth).map(n => `${compact(n)},16,16`)].join('\n'), ga4 = { property: 'properties/123', time_zone: 'UTC', currency: 'USD' }
  const { fingerprint } = await call('vane.history.preview', { site_id, document, ga4 })
  assert.equal((await call('vane.history.apply', { site_id, document, ga4, fingerprint, idempotency_key: key() })).complete, true)
  const beside = await call('vane.history.read', { site_id, side_by_side: true, from: day(2), to: day(11) }), text = JSON.stringify(beside)
  const counted = await call('vane.stats.query', { site_id, from: day(9), to: day(10), metrics: ['pageviews'], dimension: 'hostname' })
  assert.equal((await (await app.request(`/api/vane/summary?siteId=${site_id}&from=${day(9)}&to=${day(10)}`, { headers: { cookie: app.owner } })).json()).pageviews, 16, 'the total of that day matches')
  assert.match(text, /hostname_without_page_loads/)
  assert.match(text, /shop\.fern\.example/)
  assert.deepEqual(counted.breakdown.map(row => row.value), ['fern.example'], 'by hostname the shop has no row on that day')
  assert.match(counted.coverage.silent_times.join(' '), /shop\.fern\.example on 2026-03-09/, 'and the answer says so')
  const report = await (await app.request(`/app/sites/${site_id}?from=${day(9)}&to=${day(10)}`, { headers: { cookie: app.owner } })).text()
  assert.match(report, /No page load arrived from shop\.fern\.example on 2026-03-09, though the rest of the site was counted/)
})
