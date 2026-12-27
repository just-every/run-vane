import test from 'node:test'
import { createServer } from 'node:http'
import { assert, browse, installation, readFile } from './vane-helpers.mjs'
import { businessRing, companyAgent } from './agent-door/business.mjs'
import { explainMix } from '../src/vane/movement/mix.ts'

const shop = 'http://127.0.0.1:8098'
const range = { from: '2026-10-12', to: '2026-10-19', compare: 'previous' }
// One browser, one hour between visits, one minute between loads. Only the
// first load sets the campaign. The same goal can match twice in a visit.
const weeks = [
  ['2026-10-05', [
    ['amber', '/signup', '/paid'], ['amber', '/signup'], ['amber', '/signup'], ['amber'],
    ['birch', '/signup', '/paid'], ['birch', '/paid'], ['birch'], [null, '/paid'],
  ]],
  ['2026-10-12', [
    ['amber', '/signup?utm_campaign=birch', '/signup'], ['amber', '/signup'], ['amber', '/signup'], ['amber', '/signup'], ['amber'],
    ['birch', '/signup', '/paid', '/paid'], ['birch', '/paid?utm_campaign=amber'], ['birch', '/paid'], ['birch'], [null, '/paid'], [null],
  ]],
]
// Hand count of converting visits and all visits, independent of Vane.
const ledger = {
  signup: { amber: [3, 4, 4, 5], birch: [1, 3, 1, 4], untagged: [0, 1, 0, 2] },
  paid: { amber: [1, 4, 0, 5], birch: [2, 3, 3, 4], untagged: [1, 1, 1, 2] },
}
const paths = ([tag, ...rest]) => ['/offer' + (tag ? '?utm_campaign=' + tag : ''), ...rest]
const reportLink = (html, table) => [...html.matchAll(/href="([^"]+)" data-csv="(\w+)"/g)]
  .find(m => m[2] === table)?.[1].replaceAll('&amp;', '&')
const read = async (app, path) => {
  const response = await app.request(path, { headers: { cookie: app.owner } })
  assert.equal(response.status, 200)
  return response.text()
}
// Read the file by column name, including quoted labels and filter lists.
function csv(text) {
  const [header, ...lines] = text.trimEnd().split('\r\n')
  const names = header.split(',')
  return lines.map(line => {
    const cells = [...(',' + line).matchAll(/,(?:"((?:[^"]|"")*)"|([^,]*))/g)].map(m => m[1]?.replaceAll('""', '"') ?? m[2])
    assert.equal(cells.length, names.length)
    return Object.fromEntries(names.map((name, i) => [name, cells[i]]))
  })
}

// Chromium fetches attachments outside request interception. Serve the
// signed-in report and its downloads from the same local Worker and store.
async function reportSite(t) {
  const server = createServer(async (req, res) => {
    try {
      const response = await app.request(req.url, { method: req.method, headers: req.headers })
      res.writeHead(response.status, Object.fromEntries(response.headers))
      res.end(Buffer.from(await response.arrayBuffer()))
    } catch (error) { res.destroy(error) }
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => { server.close(); server.closeAllConnections() })
  const origin = `http://127.0.0.1:${server.address().port}`
  const ring = await businessRing(origin), app = await installation({ origin, vars: ring.vars })
  t.after(() => app.close())
  return { ring, app }
}

async function correctGoal(context, app, site_id, paid) {
  app.servesHttp = true
  await context.addCookies(app.owner.split('; ').map(pair => {
    const i = pair.indexOf('=')
    return { name: pair.slice(0, i), value: pair.slice(i + 1), url: app.origin }
  }))
  const page = await context.newPage()
  const url = `${app.origin}/app/sites/${site_id}?section=report&${new URLSearchParams({ ...range, goal: 'signup' })}#sources`
  assert.equal((await page.goto(url)).status(), 200)
  const table = page.locator('[data-campaign-comparison]')
  const click = async locator => {
    const [response] = await Promise.all([page.waitForNavigation(), locator.click()])
    assert.equal(response.status(), 200)
  }
  const cells = label => table.locator('tbody tr').filter({ hasText: label }).locator('td').allTextContents()
  assert.deepEqual((await cells('amber')).slice(0, 2), ['3 / 4 · 75.0%', '4 / 5 · 80.0%'])
  await page.locator('.vane-range summary').click()
  await page.getByLabel('Conversion goal').selectOption('paid')
  await click(page.getByRole('button', { name: 'Update report' }))
  assert.match(await table.textContent(), /Oct 5 – 11, 2026.*Revision 1/)
  assert.match(await table.textContent(), /Oct 12 – 18, 2026.*Revision 1/)
  assert.deepEqual((await cells('amber')).slice(0, 2), ['1 / 4 · 25.0%', '0 / 5 · 0.0%'])
  assert.deepEqual((await cells('birch')).slice(0, 2), ['2 / 3 · 66.7%', '3 / 4 · 75.0%'])
  assert.deepEqual((await cells('No campaign tag')).slice(0, 2), ['1 / 1 · 100.0%', '1 / 2 · 50.0%'])
  await page.setViewportSize({ width: 320, height: 800 })
  assert.ok(await table.evaluate(t => {
    const [campaign, , selected] = t.tHead.rows[0].cells
    return getComputedStyle(campaign).position === 'sticky' && selected.getBoundingClientRect().right <= t.parentElement.getBoundingClientRect().right + 1
  }), 'Keep the campaign beside both periods on a small screen')
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Download campaign comparison' }).click()])
  assert.ok(file.suggestedFilename().endsWith('-paid-campaignComparison-2026-10-12-2026-10-19.csv'))
  assert.deepEqual(csv(await readFile(await file.path(), 'utf8')), paid)
  await click(table.getByRole('link', { name: 'birch' }))
  assert.equal(await table.locator('tbody tr').count(), 1)
  assert.deepEqual((await cells('birch')).slice(0, 2), ['2 / 3 · 66.7%', '3 / 4 · 75.0%'])
  await page.close()
}

test('Campaign comparison keeps the paid visit ledger when the goal changes from signup, including a campaign that stopped converting', async t => {
  const old = process.env.VANE_64_DIST
  const { ring, app } = await reportSite(t)
  if (old) await app.switchBuild(old)
  await app.clock(Date.parse('2026-10-04T10:00Z'))
  const site_id = await app.addSite({ name: 'Quarry', origin: shop, timeZone: 'UTC', paths: [], goals: { signup: '/signup', paid: '/paid' } })
  const call = await companyAgent(app, ring, { signIn: false })
  const query = args => call('vane.stats.query', { site_id, dimension: 'utm_campaign', ...range, ...args })
  const html = `<!doctype html><title>Shop</title><script src="${app.origin}/vane.js" data-site="${site_id}"></script>`
  const pages = ['/setup', ...weeks.flatMap(([, visits]) => visits.flatMap(paths))]
  const { context, requests } = await browse(t, app, Object.fromEntries(pages.map(path => [shop + path, html])))
  const tab = await context.newPage()
  const load = async path => {
    const [sent] = await Promise.all([tab.waitForResponse(r => new URL(r.url()).pathname === '/api/vane/collect' && r.request().method() === 'POST'), tab.goto(shop + path)])
    assert.equal(sent.status(), 202, path)
  }
  await load('/setup')
  for (const [day, visits] of weeks) for (const [i, visit] of visits.entries()) {
    for (const [minute, path] of paths(visit).entries()) {
      await app.clock(Date.parse(day + 'T08:00Z') + i * 3600000 + minute * 60000)
      await load(path)
    }
  }
  await tab.close()
  const report = goal => read(app, `/app/sites/${site_id}?section=report&${new URLSearchParams({ ...range, goal })}`)
  const check = async (goal, legacy = false) => {
    await app.clock(Date.parse('2026-10-20T19:00Z'))
    const result = await query({ goal, dates: 'site', unit: 'visits' })
    const { previous, verdict, reasons } = result.comparison
    const totals = [4, 8, goal === 'paid' ? 4 : 5, 11]
    assert.deepEqual([previous.status, result.status, result.definition.revision, verdict, reasons], ['complete', 'complete', 1, 'inconclusive', ['too_few_visits']])
    assert.deepEqual([previous.numerator, previous.denominator, result.numerator, result.denominator], totals)
    const counts = (period, value) => {
      const row = period.breakdown.find(r => r.value === value)
      return [row.numerator, row.denominator]
    }
    for (const [name, expected] of Object.entries(ledger[goal])) {
      const tag = name === 'untagged' ? null : name
      assert.deepEqual([...counts(previous, tag), ...counts(result, tag)], expected)
    }
    const explanation = explainMix([result])
    assert.match(explanation, /Too few visits for a verdict/)
    assert.ok(explanation.includes('"' + goal + '" by utm_campaign · revision 1'))
    const ordinary = await query({ metrics: ['visits'], filters: ['goal:is:' + goal], imported: 'off' })
    const amber = ordinary.breakdown.find(r => r.value === 'amber')
    const page = await report(goal)
    const link = reportLink(page, 'campaignComparison')
    if (legacy) {
      assert.equal(amber, undefined)
      assert.equal(link, undefined)
      const detail = csv(await read(app, reportLink(page, 'utmCampaigns')))
      assert.deepEqual(detail.map(r => [r.label, r.previous, r.goal]), [['amber', '1', undefined], ['birch', '1', undefined]])
      return
    }
    assert.deepEqual([amber?.previousMetrics.visits, amber?.visits], goal === 'paid' ? [1, 0] : [3, 4])
    assert.equal(ordinary.compare.untagged?.visits, goal === 'paid' ? 1 : 0)
    assert.equal(ordinary.breakdown.reduce((n, row) => n + row.previousMetrics.visits, ordinary.compare.untagged.visits), ordinary.previous.visits)
    assert.equal(ordinary.breakdown.reduce((n, row) => n + row.visits, ordinary.untagged.visits), ordinary.results.visits)
    assert.deepEqual([ordinary.previous.visits, ordinary.results.visits], [totals[0], totals[2]])
    assert.ok(link, 'Download the campaign comparison from this report')
    const rows = csv(await read(app, link))
    assert.equal(rows.length, 3)
    for (const row of rows) {
      assert.deepEqual([row.goalSelection, row.unit, row.rateUnit, row.attribution, row.previousGoalRevision, row.goalRevision, row.filters],
        ['named', 'visits', 'percent', 'visit entry', '1', '1', '[]'])
      assert.deepEqual([row.siteId, row.goal, row.timeZone, row.previousFrom, row.previousToExclusive, row.from, row.toExclusive],
        [site_id, goal, 'UTC', '2026-10-05', '2026-10-12', '2026-10-12', '2026-10-19'])
      assert.deepEqual([row.previousConversions, row.previousVisits, row.conversions, row.visits], ledger[goal][row.campaign || 'untagged'].map(String))
      assert.deepEqual([row.previousTotalConversions, row.previousTotalVisits, row.totalConversions, row.totalVisits], totals.map(String))
    }
    return rows
  }
  if (old) { await check('paid', true); await app.switchBuild('dist') }
  const signup = await check('signup'), paid = await check('paid')
  assert.deepEqual(paid.map(r => [r.campaign, r.previousConversionRate, r.conversionRate]), [['amber', '25', '0'], ['birch', '66.7', '75'], ['', '100', '50']])
  const any = await report('')
  const [all] = csv(await read(app, reportLink(any, 'campaignComparison')))
  assert.deepEqual([all.goalSelection, all.goal, all.previousTotalConversions, all.totalConversions], ['any', '', '6', '8'])
  // The two later tags show up as page loads, never as extra entries.
  const pageviews = csv(await read(app, reportLink(any, 'campaigns')))
  assert.deepEqual(pageviews.filter(r => r.label !== 'none').map(r => [r.label, r.count]), [['amber', '6'], ['birch', '5']])
  const unobserved = await query({ metrics: ['visits'], compare: 'custom', compare_from: '2026-09-21', compare_to: '2026-09-28' })
  assert.deepEqual([unobserved.compare.status, unobserved.compare.untagged.visits, unobserved.previous.visits], ['no_source', null, null])
  const birch = await query({ goal: 'paid', dates: 'site', unit: 'visits', filters: ['utm_campaign:is:birch'] })
  const earlier = birch.comparison.previous
  assert.deepEqual([earlier.numerator, earlier.denominator, birch.numerator, birch.denominator], ledger.paid.birch)
  await correctGoal(context, app, site_id, paid)
  assert.ok(requests.every(origin => origin === shop || origin === app.origin))
  await app.restart()
  assert.deepEqual(await check('paid'), paid)
  assert.deepEqual(await check('signup'), signup)
  if (old) {
    await app.switchBuild(old)
    await check('paid', true)
    await app.switchBuild('dist')
    assert.deepEqual(await check('paid'), paid)
  }
  assert.equal(app.egress.length, 0)
})

test('Campaign comparison keeps unmeasured goals, one-sided campaigns and a corrected selection distinct', async t => {
  const ring = await businessRing(), app = await installation({ vars: ring.vars })
  t.after(() => app.close())
  const at = time => app.clock(Date.parse(time + 'Z'))
  await at('2026-10-01T19:00')
  const site = { name: 'Gallery', origin: 'https://gallery.example', paths: [], goals: { signup: '/join' },
    consent: 'not-required', sampleRate: 100, retentionDays: 90, timeZone: 'America/Los_Angeles' }
  const site_id = await app.addSite(site)
  const load = async (time, campaign, path, n) => {
    await at(time)
    const event = app.event(site_id, { path, campaign })
    const headers = { origin: site.origin, 'user-agent': 'Synthetic Browser', 'cf-connecting-ip': '192.0.2.' + n }
    assert.equal((await app.post('/api/vane/collect', event, '', headers)).status, 202)
  }
  const configure = async (time, paid) => {
    await at(time)
    const input = { ...site, siteId: site_id, goals: { ...site.goals, paid } }
    const proposal = await app.post('/api/vane/commands', { command: 'site.configure', input }, app.owner)
    assert.equal(proposal.status, 201)
    assert.equal((await app.form({ operation: 'proposal.approve', id: (await proposal.json()).id }, app.owner)).status, 303)
  }
  const dune = '+Dune, "ad"'
  await load('2026-10-01T19:02', 'sail', '/join', 1)
  await load('2026-10-05T19:02', 'sail', '/done', 1)
  await load('2026-10-05T19:03', 'stream', '/join', 2)
  await configure('2026-10-10T19:00', '/done')
  await load('2026-10-12T19:02', 'sail', '/done', 1)
  await load('2026-10-12T19:03', dune, '/join', 2)
  await at('2026-10-14T19:02')
  const call = await companyAgent(app, ring, { signIn: false })
  const params = { goal: 'paid', from: '2026-10-12', to: '2026-10-13', compare: 'custom', compareFrom: '2026-10-05', compareTo: '2026-10-06' }
  const outcome = await call('vane.stats.query', { site_id, goal: params.goal, dimension: 'utm_campaign', dates: 'site',
    from: params.from, to: params.to, compare: params.compare, compare_from: params.compareFrom, compare_to: params.compareTo })
  assert.equal(outcome.comparison.previous.status, 'no_source')
  assert.deepEqual(outcome.comparison.previous.reasons.map(r => r.code), ['rule_after_window'])
  const report = q => read(app, '/app/sites/' + site_id + '?section=report&' + new URLSearchParams(q))
  const page = await report(params)
  assert.match(page, /Goal inactive/)
  const rows = csv(await read(app, reportLink(page, 'campaignComparison')))
  assert.equal(rows.length, 3)
  for (const r of rows) {
    assert.deepEqual([r.timeZone, r.previousFrom, r.previousToExclusive, r.previousGoalRuleState, r.goalRuleState],
      [site.timeZone, params.compareFrom, params.compareTo, 'inactive', 'active'])
    assert.deepEqual([r.previousConversions, r.previousConversionRate, r.previousTotalConversions, r.previousTotalVisits], ['', '', '', '2'])
  }
  assert.deepEqual(rows.map(r => [r.campaign, r.previousVisits, r.conversions, r.visits, r.conversionRate]),
    [["'" + dune, '0', '0', '1', '0'], ['sail', '1', '1', '1', '100'], ['stream', '1', '0', '0', '']])
  const early = await report({ goal: 'paid', from: params.compareFrom, to: params.compareTo })
  const named = csv(await read(app, reportLink(early, 'utmCampaigns')))
  assert.deepEqual([named[0].goal, named[0].previousUnit, named[0].goalRuleState], ['paid', 'visitors', 'inactive'])
  assert.deepEqual(named.map(r => [r.label, r.visits, r.conversions, r.conversionRate]), [['sail', '1', '', ''], ['stream', '1', '', '']])
  // A saved segment and a new, exact campaign filter both belong in the file.
  const saved = await app.form({ operation: 'segment.save', siteId: site_id, name: 'Joined', filters: ['page:is:/join'] }, app.owner)
  assert.equal(saved.status, 303)
  const segment = new URL(saved.headers.get('location'), app.origin).searchParams.get('segment')
  assert.ok(segment)
  const filter = 'utm_campaign:is:' + dune
  const refined = await report({ ...params, goal: 'signup', filter, segment, hostOp: 'is', host: 'gallery.example', imported: 'off' })
  const subset = csv(await read(app, reportLink(refined, 'campaignComparison')))
  assert.equal(subset.length, 1)
  const [only] = subset
  assert.deepEqual([only.hostOp, only.host], ['is', 'gallery.example'])
  assert.deepEqual([only.goal, only.segmentId, JSON.parse(only.filters), only.imported], ['signup', segment, ['page:is:/join', filter], 'off'])
  assert.deepEqual([only.previousVisits, only.previousConversionRate, only.visits, only.conversions, only.conversionRate], ['0', '', '1', '1', '100'])

  // A new rule with the same name must not manufacture a trend or
  // retroactively turn the old /done visit into an /active visit.
  await configure('2026-10-16T19:00', '/active')
  await load('2026-10-19T19:02', 'sail', '/active', 1)
  await at('2026-10-21T19:02')
  const changed = await report({ ...params, from: '2026-10-19', to: '2026-10-20', compareFrom: params.from, compareTo: params.to })
  assert.match(changed, /Choose periods with the same rule/)
  assert.doesNotMatch(changed.match(/<table data-campaign-comparison>([\s\S]+?)<\/table>/)[1], /data-change/)
  const sail = csv(await read(app, reportLink(changed, 'campaignComparison'))).find(r => r.campaign === 'sail')
  assert.deepEqual([sail.previousGoalRevision, sail.goalRevision, sail.previousConversions, sail.conversions], ['1', '2', '1', '1'])
  const mixed = await report({ goal: 'paid', from: '2026-10-12', to: '2026-10-20' })
  const both = csv(await read(app, reportLink(mixed, 'campaignComparison'))).find(r => r.campaign === 'sail')
  assert.deepEqual([both.previousGoalRuleState, both.goalRuleState, both.goalRevision, both.conversions, both.visits, both.conversionRate],
    ['partial', 'changed', '', '2', '2', ''])
  assert.equal(app.egress.length, 0)
})
