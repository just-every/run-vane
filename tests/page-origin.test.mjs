import { createServer } from 'node:http'
import test from 'node:test'
import { join } from 'node:path'
import { assert, browse, installation, readFile } from './vane-helpers.mjs'

test('DASH-003, DASH-011 and API-002 keep the selected page load and goal across hosts', async t => {
  const old = process.env.VANE_63_ROOT
  // Chromium handles attachment downloads outside the page's request interception.
  const server = createServer(async (req, res) => {
    try {
      const response = await app.request(req.url, { method: req.method, headers: req.headers })
      res.writeHead(response.status, Object.fromEntries(response.headers))
      res.end(Buffer.from(await response.arrayBuffer()))
    } catch (error) { res.destroy(error) }
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise(resolve => server.close(resolve)))
  const app = await installation({ initialRoot: old ?? '.', origin: `http://127.0.0.1:${server.address().port}` })
  app.servesHttp = true
  t.after(() => app.close())
  const start = Date.parse('2026-05-12T09:00:00Z')
  const clock = minutes => app.clock(start + minutes * 60000)
  await clock(-1440)
  const site = async (name, a, b) => app.addSite({
    name, origin: 'https://' + a, origins: ['https://' + b], paths: [],
    goals: { subscribe: '/joined', sample: '/try' }, timeZone: 'UTC',
  })
  const walk = async (siteId, reader, minute, loads, campaign = 'launch', source = 'search.example') => {
    for (const label of loads) {
      await clock(minute++)
      const { origin, pathname: path } = new URL('https://' + label)
      const response = await app.post('/api/vane/collect', app.event(siteId, { path, campaign, source }), '', {
        origin, 'cf-connecting-ip': '203.0.113.' + reader, 'user-agent': 'Synthetic Browser',
      })
      assert.equal(response.status, 202, label)
    }
  }
  const a = 'a.paper.test', b = 'b.paper.test', article = a + '/article'
  const paper = await site('Paper', a, b)
  await walk(paper, 1, -1440, [article, a + '/joined'])
  await walk(paper, 1, 0, [a + '/index', article, a + '/end'])
  await walk(paper, 2, 5, [b + '/article', b + '/joined'])
  if (old) await app.switchBuild('dist')
  await clock(300)
  const { context } = await browse(t, app)
  await context.addCookies(app.owner.split('; ').map(pair => {
    const i = pair.indexOf('=')
    return { name: pair.slice(0, i), value: pair.slice(i + 1), url: app.origin }
  }))
  const page = await context.newPage()
  page.setDefaultTimeout(10000)
  const dates = 'from=2026-05-12&to=2026-05-13&compare=custom&compareFrom=2026-05-11&compareTo=2026-05-12'
  const open = async (id, query = '') => {
    const response = await page.goto(`${app.origin}/app/sites/${id}?section=report&${dates}${query}#pages`)
    assert.equal(response.status(), 200)
  }
  const click = async link => {
    const [response] = await Promise.all([page.waitForNavigation(), link.click()])
    assert.equal(response.status(), 200)
  }
  const row = (table, label) => page.locator(`[aria-label="${table}"] tbody tr`).filter({ has: page.getByText(label, { exact: true }) })
  const visits = page.locator('.vane-kpi').filter({ has: page.getByRole('heading', { name: 'Visits', exact: true }) }).locator('.vane-metric')
  const journey = page.locator('#journeys')
  const download = async table => {
    const [file] = await Promise.all([page.waitForEvent('download'), page.locator(`[data-csv="${table}"]`).click()])
    assert.ok(file.suggestedFilename().endsWith(`-${table}-2026-05-12-2026-05-13.csv`))
    // Fixture fields have no embedded commas or quotes.
    const [header, ...lines] = (await readFile(await file.path(), 'utf8')).trimEnd().split('\r\n')
    return lines.map(line => Object.fromEntries(header.split(',').map((key, i) => [key, line.split(',')[i]])))
  }
  await open(paper)
  assert.deepEqual((await row('Top pages', article).locator('td').allTextContents()).slice(0, 3), ['1','1','1'])
  const entry = row('Entry pages', article)
  assert.deepEqual((await entry.locator('td').allTextContents()).slice(0, 3), ['0','0','0'])
  await click(entry.locator('[data-filter-link]'))
  assert.equal(await visits.textContent(), '0')
  await open(paper)
  await click(entry.getByText('Journeys'))
  assert.match(await journey.textContent(), /0 visits entered at a\.paper\.test\/article, compared with 1/)
  await journey.locator('[name=journeyMode]').selectOption('page')
  await click(journey.locator('button'))
  assert.match(await journey.textContent(), /1 visit passed through a\.paper\.test\/article, compared with 1/)
  assert.match(await journey.textContent(), /a\.paper\.test\/end/)
  await journey.locator('[name=journeyHost]').fill('')
  await click(journey.locator('button'))
  assert.match(await journey.textContent(), /2 visits passed through \/article/)
  for (const [table, path] of [['entryPages', article], ['exitPages', a + '/joined']]) {
    const quiet = (await download(table)).find(r => r.path === path)
    assert.deepEqual([quiet.visitors, quiet.visits, quiet.previous, quiet.conversionRate], ['0','0','1',''])
  }

  const pages = await download('pages')
  assert.deepEqual(pages.filter(r => r.label.endsWith('/article')).map(r => [r.label, r.count]).sort(),
    [[article, '1'], [b + '/article', '1']])
  await open(paper, '&filter=page:is:/article')
  assert.equal(await visits.textContent(), '2')
  await open(paper, '&group=/article=/news')
  assert.equal((await download('topPages')).filter(r => r.path.endsWith('/news')).length, 2)
  assert.equal(await row('Top pages', a + '/news').locator('a').count(), 0)

  await app.restart()
  await clock(10)
  const x = 'east.ink.test', y = 'west.ink.test', item = x + '/item'
  const ink = await site('Ink', x, y)
  // Two readers, three visits, four item loads. Two subscribe events
  // belong to one visit. A different visit reaches only the sample goal.
  await walk(ink, 3, 10, [item, item, y + '/joined', y + '/joined'])
  await walk(ink, 4, 20, [item, x + '/try'])
  await walk(ink, 3, 70, [y + '/item', item, x + '/done'])
  await walk(ink, 5, 80, [x + '/index', y + '/item'])
  await walk(ink, 6, 90, [item], 'other')
  await walk(ink, 7, 100, [item], 'launch', 'other.example')
  await clock(300)
  const saved = await app.form({ operation: 'segment.save', siteId: ink, name: 'Launch', filters: 'utm_campaign:is:launch' }, app.owner)
  assert.equal(saved.status, 303)
  const segment = new URL(saved.headers.get('location'), app.origin).searchParams.get('segment')
  assert.ok(segment)
  const scope = `&segment=${segment}&filter=source:is:search.example&goal=subscribe&imported=off&hostOp=matches&host=*.ink.test`
  await open(ink, scope)
  const top = row('Top pages', item)
  const cells = await top.locator('td').allTextContents()
  assert.deepEqual(cells.slice(0, 3), ['2','4','3'])
  assert.ok(cells.includes('33.3%'))
  await click(top.getByText('Journeys'))
  assert.match(await journey.textContent(), /3 visits passed through east\.ink\.test\/item/)
  assert.match(await journey.textContent(), /west\.ink\.test\/joined/)
  await click(page.getByRole('button', { name: 'Update report' }))
  assert.equal(await journey.locator('[name=journeyHost]').inputValue(), x)
  await click(top.locator('[data-filter-link]'))
  assert.equal(await visits.textContent(), '3')
  const check = async () => {
    const link = new URL(await page.locator('[data-csv="topPages"]').getAttribute('href'), app.origin)
    for (const [name, value] of new URLSearchParams(dates + scope)) assert.equal(link.searchParams.get(name), value, name)
    assert.deepEqual(link.searchParams.getAll('filter'), ['source:is:search.example', 'page:is:' + item])
    const rows = await download('topPages')
    const r = rows.find(r => r.path === item)
    assert.deepEqual([r.visitors, r.pageviews, r.visits, r.conversions, r.conversionRate], ['2','4','3','1','33.3'])
    assert.equal(rows.find(r => r.path === y + '/joined').pageviews, '2')
    assert.ok(!rows.some(r => r.path === x + '/index'))
  }
  await check()
  await open(ink, scope)
  await click(row('Entry pages', item).locator('[data-filter-link]'))
  assert.equal(await visits.textContent(), '2')
  if (old) {
    const read = async () => {
      await clock(300)
      const response = await app.request(`/api/vane/summary?siteId=${ink}&${dates}&goal=subscribe`, { headers: { cookie: app.owner } })
      assert.equal(response.status, 200)
      const r = await response.json()
      assert.deepEqual([r.visitors, r.visits, r.pageviews, r.goals], [5,6,13,3])
    }
    await app.switchBuild(join(old, 'dist'))
    await read()
    await app.switchBuild('dist')
    await read()
    await open(ink, scope)
    await click(top.locator('[data-filter-link]'))
    await check()
  }
})
