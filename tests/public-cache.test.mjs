import test from 'node:test'
import assert from 'node:assert/strict'
import { installation } from './harness.mjs'

const MINUTE = 60_000, start = Date.parse('2026-03-10T12:00:00Z')
const pageviews = html => Number(html.match(/<h2>Pageviews<\/h2><p class="vane-metric">(\d+)</)?.[1])

async function twoSites(t, options) {
  const a = await installation(options)
  t.after(() => a.close())
  await a.clock(start)
  const names = { fern: ['Fern Studio', 'https://fern.example'], oak: ['Oak Books', 'https://oak.example'] }
  const ids = { fern: await a.addSite({ paths: [] }), oak: await a.addSite({ name: names.oak[0], origin: names.oak[1], paths: [] }) }
  const publish = async (site, publicReports) => {
    const [name, origin] = names[site]
    const input = { siteId: ids[site], name, origin, paths: [], goals: { signup: '/thanks' }, consent: 'not-required', sampleRate: 100, retentionDays: 90, publicReports }
    const proposal = await (await a.post('/api/vane/commands', { command: 'site.configure', input }, a.owner)).json()
    assert.equal((await a.form({ operation: 'proposal.approve', id: proposal.id }, a.owner)).status, 303)
  }
  await publish('fern', ['totals'])
  await publish('oak', ['totals', 'pages'])
  const load = async (site, path = '/') =>
    assert.equal((await a.post('/api/vane/collect', a.event(ids[site], { path }), '', { origin: names[site][1] })).status, 202)
  for (const path of ['/', '/', '/thanks']) await load('fern', path)
  await load('oak', '/oak-only')
  const share = async body => (await (await a.form({ operation: 'share.create', siteId: ids.fern, ...body }, a.owner)).text()).match(/data-share-url>[^<]*(\/share\/vane_s_[0-9a-f]{64})</)[1]
  const read = async (path, headers = {}) => { const r = await a.request(path, { headers }); return { status: r.status, html: await r.text() } }
  return { a, fern: ids.fern, publish, load, share, read, fernPage: '/stats/' + ids.fern, oakPage: '/stats/' + ids.oak }
}

test('SHARE-001 and SHARE-002 a public page and a shared link read their report once a minute, however many ask at once', async t => {
  const { a, share, read, fernPage, oakPage } = await twoSites(t, { meter: true })
  const usage = async () => (await a.request('/__test/hosting-usage', { method: 'POST' })).json()
  const cost = async run => { await usage(); const result = await run(); return { ...result, rows: (await usage()).rowsRead } }
  for (const path of [fernPage, oakPage, await share({ label: 'Open', share_totals: 'on' })]) {
    const first = await cost(() => read(path)), again = await cost(() => read(path))
    assert.equal(first.status, 200)
    assert.equal(again.html, first.html)
    assert.ok(again.rows < 40 && first.rows > again.rows * 3, `${path}: ${first.rows} rows, then ${again.rows}`)
  }
  // A switch value Vane does not know is no new page.
  const odd = await cost(() => read(fernPage + '?imported=1&anything=else'))
  assert.ok(odd.rows < 40, String(odd.rows))
  await a.clock(start + 5 * MINUTE)
  const alone = await cost(() => read(fernPage))
  assert.ok(alone.rows > 120, String(alone.rows))
  await a.clock(start + 10 * MINUTE)
  await usage()
  const burst = await Promise.all(Array.from({ length: 16 }, () => read(fernPage))), { rowsRead } = await usage()
  assert.ok(burst.every(r => r.status === 200 && r.html === alone.html))
  assert.ok(rowsRead < alone.rows + 16 * 40, `${rowsRead} rows for sixteen at once, ${alone.rows} for one`)
})

test('SHARE-001 and SHARE-002 asking for ever more periods stops costing full reads, never stops the page itself, and an impossible date is refused', async t => {
  const { a, share, read, fernPage } = await twoSites(t, { meter: true })
  const usage = async () => (await a.request('/__test/hosting-usage', { method: 'POST' })).json()
  const day = n => new Date(start - n * 86_400_000).toISOString().slice(0, 10)
  const open = await share({ label: 'Open', share_totals: 'on' })
  for (const path of [fernPage, open]) {
    await usage()
    const answers = []
    for (let n = 1; n <= 40; n++) answers.push((await read(`${path}?from=${day(n)}&to=${day(-1)}`)).status)
    assert.deepEqual([answers.filter(s => s === 200).length, answers.filter(s => s === 429).length], [12, 28], path)
    const refused = (await usage()).rowsRead
    assert.deepEqual([(await read(path)).status, (await read(`${path}?from=${day(1)}&to=${day(-1)}`)).status], [200, 200], 'its own period and a kept one still answer')
    await usage()
    for (let n = 41; n <= 80; n++) assert.equal((await read(`${path}?from=${day(n)}&to=${day(-1)}`)).status, 429)
    assert.ok((await usage()).rowsRead < 40 * 40 && refused > 0)
  }
  await a.clock(start + 2 * MINUTE)
  assert.equal((await read(`${fernPage}?from=${day(50)}&to=${day(-1)}`)).status, 200)
  for (const path of [fernPage, open]) for (const query of ['?from=junk&to=junk', '?from=2026-02-30&to=2026-03-02', '?from=2026-03-02&to=2026-03-01'])
    assert.equal((await read(path + query)).status, 400, path + query)
})

test('SHARE-001 and SHARE-002 a kept page never answers for another site, link, password, segment, report choice or period, and what the team decides shows at once', async t => {
  const { a, fern, publish, load, share, read, fernPage, oakPage } = await twoSites(t)
  const segment = async filters => new URL((await a.form({ operation: 'segment.save', siteId: fern, name: 'Pages', filters }, a.owner)).headers.get('location'), a.origin).searchParams.get('segment')
  const open = await share({ label: 'Open', share_totals: 'on' })
  const locked = await share({ label: 'Locked', share_totals: 'on', share_pages: 'on', password: 'correct horse battery' })
  const cut = await share({ label: 'Segment', share_totals: 'on', share_pages: 'on', segment: await segment('page:is:/thanks') })
  for (const round of [1, 2]) {
    const pages = await Promise.all([fernPage, oakPage, open, cut].map(path => read(path)))
    assert.deepEqual(pages.map(p => pageviews(p.html)), [3, 1, 3, 3], 'round ' + round)
    const [own, other, link, filtered] = pages.map(p => p.html)
    assert.ok(!own.includes('Oak Books') && !other.includes('Fern Studio'))
    assert.ok(!own.includes('Top pages') && !link.includes('Top pages') && !link.includes('Segment:'))
    assert.ok(filtered.includes('Segment: Pages') && filtered.includes('Top pages'))
  }
  // The password comes first on every request, also right after someone who knows it read the page.
  const unlock = await a.request(locked, { method: 'POST', headers: { origin: a.origin, 'content-type': 'application/x-www-form-urlencoded' }, body: 'password=correct+horse+battery' })
  const opened = await read(locked, { cookie: a.cookieOf(unlock) })
  assert.deepEqual([opened.status, pageviews(opened.html)], [200, 3])
  for (const headers of [{}, { cookie: 'vane_share=99999999999999.forged' }]) {
    const refused = await read(locked, headers)
    assert.equal(refused.status, 401)
    assert.ok(!refused.html.includes('Pageviews'))
  }
  assert.equal(pageviews((await read(fernPage + '?from=2026-03-01&to=2026-03-02')).html), 0)
  assert.equal(pageviews((await read(fernPage + '?from=2026-03-10&to=2026-03-11')).html), 3)

  // New visits wait for the minute to pass.
  await load('fern', '/later')
  assert.equal(pageviews((await read(fernPage)).html), 3)
  await a.clock(start + 5 * MINUTE)
  for (const path of [fernPage, open, cut]) assert.equal(pageviews((await read(path)).html), 4)
  // A segment, a setting, an erasure, a revoked link and a page turned off do not wait.
  await segment('page:is:/nobody')
  assert.equal(pageviews((await read(cut)).html), 0)
  await publish('fern', ['totals', 'pages'])
  assert.ok((await read(fernPage)).html.includes('Top pages'))
  const erase = await (await a.post('/api/vane/commands', { command: 'history.erase', input: { siteId: fern } }, a.owner)).json()
  assert.equal((await a.form({ operation: 'proposal.approve', id: erase.id }, a.owner)).status, 303)
  for (const path of [fernPage, open]) assert.equal(pageviews((await read(path)).html), 0)
  const link = (await a.dump()).vane_share_links.find(l => l.label === 'Open').id
  assert.equal((await a.form({ operation: 'share.revoke', id: link }, a.owner)).status, 303)
  assert.equal((await read(open)).status, 404)
  await publish('fern', [])
  assert.equal((await read(fernPage)).status, 404)
})
