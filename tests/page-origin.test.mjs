import { createServer } from 'node:http'
import test from 'node:test'
import { join } from 'node:path'
import { assert, browse, installation, readFile } from './vane-helpers.mjs'

test('DASH-003, DASH-011 and API-002 keep the selected page load and goal across hosts', async t => {
  const old = process.env.VANE_63_ROOT
  // Chromium handles attachment downloads outside the page's request interception.
  const server = createServer(async (req, res) => {
    try {
      const body = []
      for await (const chunk of req) body.push(chunk)
      const response = await app.request(req.url, { method: req.method, headers: req.headers, body: body.length ? Buffer.concat(body) : undefined })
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
  const assets = async dist => {
    // These styles differ between .63 and the candidate. Read what the
    // running installation serves, including after each change of build.
    for (const file of ['ui/overview.css', 'ui/surfaces.css']) {
      const response = await app.request('/' + file)
      assert.equal(response.status, 200)
      assert.ok(Buffer.from(await response.arrayBuffer()).equals(await readFile(join(dist, 'client', file))), file)
    }
  }
  const switchTo = async dist => {
    await app.switchBuild(dist)
    await clock(300)
    await assets(dist)
  }
  const save = async (siteId, name, filters) => {
    const saved = await app.form({ operation: 'segment.save', siteId, name, filters }, app.owner)
    assert.equal(saved.status, 303)
    const id = new URL(saved.headers.get('location'), app.origin).searchParams.get('segment')
    assert.ok(id)
    return id
  }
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
  const bare = await save(paper, 'All articles', 'page:is:/article')
  const press = 'press.paper.test'
  const reviews = await app.addSite({ name: 'Reviews', origin: 'https://' + press, paths: [], goals: { purchase: '/paid' }, timeZone: 'UTC' })
  await walk(reviews, 8, -1440, [press + '/review*'])
  await walk(reviews, 9, 0, [press + '/review-print', press + '/paid'])
  const pattern = await save(reviews, 'All reviews', 'entry:is:/review*')
  if (old) {
    await assets(join(old, 'dist'))
    await switchTo('dist')
  }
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
  const figures = async (table, label) => {
    const columns = await page.locator(`[aria-label="${table}"] thead th`).allTextContents()
    const values = await row(table, label).locator('th,td').allTextContents()
    return ['Visitors', 'Pageviews', 'Visits', 'Conversions', 'Conversion rate'].map(name => values[columns.indexOf(name)])
  }
  const visits = page.locator('.vane-kpi').filter({ has: page.getByRole('heading', { name: 'Visits', exact: true }) }).locator('.vane-metric')
  const journey = page.locator('#journeys')
  const saveInBrowser = async name => {
    await page.getByLabel('Segment name').fill(name)
    await click(page.getByRole('button', { name: 'Save as segment' }))
    const query = new URL(page.url()).searchParams
    assert.ok(query.get('segment'))
    assert.deepEqual(query.getAll('filter'), [])
    for (const [key, value] of new URLSearchParams(dates)) assert.equal(query.get(key), value, key)
    return query.get('segment')
  }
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
  const gained = (await download('entryPages')).find(r => r.path === b + '/article')
  assert.deepEqual([gained.previous, gained.visits, gained.conversions, gained.conversionRate], ['0','1','1','100'])

  const pages = await download('pages')
  assert.deepEqual(pages.filter(r => r.label.endsWith('/article')).map(r => [r.label, r.count]).sort(),
    [[article, '1'], [b + '/article', '1']])
  await open(paper, '&filter=page:is:/article')
  assert.equal(await visits.textContent(), '2')
  await open(paper, '&group=/article=/news')
  assert.equal((await download('topPages')).filter(r => r.path.endsWith('/news')).length, 2)
  assert.equal(await row('Top pages', a + '/news').locator('a').count(), 0)

  await app.restart()
  await clock(300)
  const checkBare = async () => {
    await open(paper, '&segment=' + bare)
    assert.equal(await visits.textContent(), '2')
  }
  await checkBare()
  await click(entry.getByText('Journeys'))
  assert.match(await journey.textContent(), /0 visits entered at a\.paper\.test\/article, compared with 1/)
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
  const segment = await save(ink, 'Launch', 'utm_campaign:is:launch')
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
  const qualified = await saveInBrowser('Launch readers of East')
  assert.notEqual(qualified, segment)
  assert.equal(await visits.textContent(), '3')
  assert.equal(new URL(page.url()).searchParams.get('goal'), 'subscribe')
  assert.equal(new URL(page.url()).searchParams.get('host'), '*.ink.test')
  await open(ink, scope)
  await click(row('Entry pages', item).locator('[data-filter-link]'))
  assert.equal(await visits.textContent(), '2')

  // DASH-007: a typed * is a pattern, but the comparison-only row is one literal path.
  const purchase = '&goal=purchase'
  const checkReview = async (extra = '') => {
    await open(reviews, purchase + extra)
    assert.equal(await visits.textContent(), '1')
    const review = row('Entry pages', '/review*')
    assert.deepEqual(await figures('Entry pages', '/review*'), ['0','0','0','0','—'])
    await click(review.getByText('Journeys'))
    assert.ok((await journey.textContent()).includes('0 visits entered at /review*, compared with 1'))
    await click(review.locator('[data-filter-link]'))
    assert.equal(await visits.textContent(), '0')
    assert.ok((await journey.textContent()).includes('0 visits entered at /review*, compared with 1'))
    assert.deepEqual((await download('entryPages')).map(r => [r.path, r.visits, r.conversions, r.conversionRate, r.previous]),
      [['/review*', '0', '0', '', '1']])
  }
  await checkReview()
  const reviewLiteral = await saveInBrowser('Starred review')
  const checkReviewLiteral = async expected => {
    // Inspect the day the literal was loaded, so zero on .63 is observable
    // even without hostname qualification.
    const response = await app.request(`/api/vane/summary?siteId=${reviews}&from=2026-05-11&to=2026-05-12&segment=${reviewLiteral}`,
      { headers: { cookie: app.owner } })
    assert.equal(response.status, 200)
    assert.equal((await response.json()).visits, expected)
  }

  // Of five in-scope visits, the first three load this literal on IPv6.
  // The first and third enter there. Only the first purchases, twice.
  // The last two have a wildcard lookalike or visit the literal on another host.
  const ip = '[2001:db8::42]', desk = 'print_desk.paper.test', path = '/guide+print/**', guide = ip + path
  const journal = await app.addSite({ name: 'Journal', origin: 'https://' + ip, origins: ['https://' + desk],
    paths: [], goals: { purchase: '/paid', sample: '/try' }, timeZone: 'UTC' })
  await walk(journal, 10, -1440, [guide, desk + '/paid'])
  await walk(journal, 10, 0, [guide, desk + '/paid', desk + '/paid'])
  await walk(journal, 11, 5, [desk + '/start', guide, ip + '/try'])
  await walk(journal, 12, 10, [guide, guide, desk + '/end'])
  await walk(journal, 13, 15, [ip + '/guide+print/red/issue', desk + '/paid'])
  await walk(journal, 14, 20, [ip + '/index', desk + path, desk + '/paid'])
  await walk(journal, 15, 25, [guide, desk + '/paid'], 'other')
  const atLimit = ip + '/' + 'x'.repeat(190 - ip.length) + '*', overLimit = atLimit + '*'
  await walk(journal, 16, 30, [guide, atLimit, overLimit, desk + '/paid'], 'launch', 'other.example')
  await clock(300)
  const launch = await save(journal, 'Launch', 'utm_campaign:is:launch')
  const audience = purchase + `&segment=${launch}&filter=source:is:search.example&imported=off`
  const summary = query => app.request(`/api/vane/summary?siteId=${journal}&${dates}${audience}&${new URLSearchParams(query)}`, { headers: { cookie: app.owner } })
  // Typed wildcards still reach the nested issue. A bare literal can match
  // the print desk as well. Negation excludes whole visits in each case.
  for (const [filter, count] of [
    ['page:is:' + guide, 4], ['page:is_not:' + guide, 1],
    ['page:is:literal:' + path, 4], ['entry:is_not:literal:' + guide, 3],
  ]) {
    const response = await summary({ filter })
    assert.equal(response.status, 200)
    assert.equal((await response.json()).visits, count, filter)
  }
  for (const journeyHost of [ip + ':443', '2001:db8::42', '*.paper.test', desk + '/index']) {
    assert.equal((await summary({ journey: path, journeyHost })).status, 400, journeyHost)
  }
  const guideRow = row('Top pages', guide)
  await open(journal, purchase)
  // At 201 characters including literal:, never offer a truncated value,
  // a wildcard, or a path without its host. The Journey still fits.
  assert.equal(await row('Top pages', atLimit).locator('[data-filter-link]').count(), 1)
  assert.equal(await row('Top pages', overLimit).locator('[data-filter-link]').count(), 0)
  await click(row('Top pages', overLimit).getByText('Journeys'))
  assert.ok((await journey.textContent()).includes('1 visit passed through ' + overLimit))
  await click(guideRow.getByText('Journeys'))
  assert.ok((await journey.textContent()).includes('5 visits passed through ' + guide))
  await open(journal, audience)
  const checkGuide = async () => {
    assert.deepEqual(await figures('Top pages', guide), ['3','4','3','1','33.3%'])
    assert.deepEqual(await figures('Entry pages', guide), ['2','2','2','1','50.0%'])
    await click(guideRow.getByText('Journeys'))
    assert.equal(await journey.locator('[name=journeyHost]').inputValue(), ip)
    assert.ok((await journey.textContent()).includes(`3 visits passed through ${guide}, compared with 1`))
    assert.ok((await journey.textContent()).includes(`${desk}/paid → ${desk}/paid → (exit)`))
    const rows = await download('topPages')
    const r = rows.find(r => r.path === guide)
    assert.deepEqual([r.visitors, r.pageviews, r.visits, r.conversions, r.conversionRate, r.previous], ['3','4','3','1','33.3','1'])
  }
  await checkGuide()
  await click(guideRow.locator('[data-filter-link]'))
  assert.equal(await visits.textContent(), '3')
  const literal = await saveInBrowser('Print guide')
  const selected = new URL(page.url()).searchParams
  assert.deepEqual(['goal','journeyHost','journey','imported'].map(k => selected.get(k)), ['purchase',ip,path,'off'])
  assert.ok((await page.locator('[data-active-filters]').textContent()).includes('Page is exactly ' + guide))
  const paid = (await download('topPages')).find(r => r.path === desk + '/paid')
  assert.deepEqual([paid.pageviews, paid.visits, paid.conversions], ['2','1','1'])
  await app.restart()
  await clock(300)
  await checkReview('&segment=' + pattern)
  await checkReviewLiteral(1)
  const reopenGuide = async () => {
    await open(journal, purchase + '&segment=' + literal)
    assert.equal(await visits.textContent(), '3')
    await checkGuide()
  }
  await reopenGuide()
  await click(row('Entry pages', guide).getByText('Journeys'))
  assert.ok((await journey.textContent()).includes(`2 visits entered at ${guide}, compared with 1`))
  await click(row('Entry pages', guide).locator('[data-filter-link]'))
  assert.equal(await visits.textContent(), '2')
  const [included] = await download('entryPages')
  assert.deepEqual([included.path, included.visits, included.conversions, included.conversionRate], [guide,'2','1','50'])
  // The goal selector changed the numerator. Adding the goal as a filter
  // now restricts the entire report to the one converting visit.
  await page.getByLabel('Filter dimension').selectOption('goal')
  await page.getByLabel('Filter comparison').selectOption('is')
  await page.getByLabel('Filter value').fill('purchase')
  await click(page.getByRole('button', { name: 'Add filter', exact: true }))
  assert.equal(await visits.textContent(), '1')
  assert.ok((await journey.textContent()).includes(`1 visit entered at ${guide}`))
  const [converted] = await download('entryPages')
  assert.deepEqual([converted.path, converted.visits, converted.conversions, converted.conversionRate], [guide,'1','1','100'])
  if (old) {
    const read = async () => {
      await clock(300)
      const response = await app.request(`/api/vane/summary?siteId=${ink}&${dates}&goal=subscribe`, { headers: { cookie: app.owner } })
      assert.equal(response.status, 200)
      const r = await response.json()
      assert.deepEqual([r.visitors, r.visits, r.pageviews, r.goals], [5,6,13,3])
    }
    const checkQualified = async expected => {
      await open(ink, '&segment=' + qualified)
      assert.equal(await visits.textContent(), expected)
    }
    await checkQualified('3')
    await switchTo(join(old, 'dist'))
    await read()
    await checkBare()
    // .63 compares the qualified label to a path alone. Its successful
    // response with zero visits is not evidence that those visits vanished.
    await checkQualified('0')
    await checkReviewLiteral(0)
    await open(journal, purchase + '&segment=' + literal)
    assert.equal(await visits.textContent(), '0')
    await open(reviews, purchase + '&segment=' + pattern)
    assert.equal(await visits.textContent(), '1')
    await switchTo('dist')
    await read()
    await checkBare()
    await checkQualified('3')
    await checkReviewLiteral(1)
    await reopenGuide()
    await open(ink, scope)
    await click(top.locator('[data-filter-link]'))
    await check()
  }
})
