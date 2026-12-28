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
  // Correct just the dates on the narrow screen. Keep both the selected
  // goal and the campaign filter through the update and the new download.
  const form = page.locator('.vane-range')
  const compare = async (from, to) => {
    await form.getByLabel('Compare with').selectOption('custom')
    await form.locator('summary').click()
    await form.getByLabel('Compared from').fill(from)
    await form.getByLabel('Compared until (exclusive)').fill(to)
    await click(form.getByRole('button', { name: 'Update report' }))
  }
  const warning = page.getByText(/No visits recorded for this site in the compared period/)
  await compare('2026-09-21', '2026-09-28')
  assert.ok(await warning.isVisible())
  assert.deepEqual(await cells('birch'), ['—', '3 / 4 · 75.0%', '—'])
  await compare('2026-10-05', '2026-10-12')
  assert.equal(await warning.count(), 0)
  assert.deepEqual((await cells('birch')).slice(0, 2), ['2 / 3 · 66.7%', '3 / 4 · 75.0%'])
  const [again] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Download campaign comparison' }).click()])
  const corrected = csv(await readFile(await again.path(), 'utf8'))
  assert.equal(corrected.length, 1)
  assert.deepEqual([corrected[0].goal, corrected[0].previousFrom, corrected[0].previousVisitEvidence, JSON.parse(corrected[0].filters)],
    ['paid', '2026-10-05', 'observed', ['utm_campaign:is:birch']])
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

test('A named event goal follows its linked visit across site midnight in the report, CSV and manager', async t => {
  const ring = await businessRing(), app = await installation({ vars: ring.vars })
  t.after(() => app.close())
  const at = time => app.clock(Date.parse(time + '-04:00'))
  await at('2026-10-18T12:00')
  const site_id = await app.addSite({ timeZone: 'America/New_York', paths: [], goals: {},
    customGoals: { reserve: { event: 'Reserve', currency: 'USD', revenue: false } } })
  const load = async (time, campaign, path) => {
    await at(time)
    const page = app.event(site_id, { campaign, path })
    assert.equal((await app.collect(page)).status, 202)
    return page.id
  }
  const reserve = async (time, page) => {
    await at(time)
    const event = { id: crypto.randomUUID(), siteId: site_id, page, name: 'Reserve', consent: 'not-required' }
    assert.equal((await app.post('/api/vane/custom', event, '', { origin: 'https://fern.example' })).status, 202)
  }
  const before = await load('2026-10-18T23:58', 'Tin', '/book')
  await load('2026-10-19T00:01', 'Tin', '/book') // Same path, new visit. Reserve still names the earlier load.
  await reserve('2026-10-19T00:02', before)
  await load('2026-10-25T18:58', 'tin', '/offer')
  const last = await load('2026-10-25T23:58', 'tin', '/book')
  await reserve('2026-10-26T00:02', last)
  await at('2026-10-26T00:03')

  const week = { goal: 'reserve', from: '2026-10-19', to: '2026-10-26' }
  const params = new URLSearchParams({ siteId: site_id, ...week, compare: 'previous' })
  const report = JSON.parse(await read(app, '/api/vane/summary?' + params))
  const file = csv(await read(app, '/api/vane/csv?table=campaignComparison&' + params))
  const expected = { Tin: '0/1', tin: '1/2' }
  const counts = rows => Object.fromEntries(rows.map(r => [r.campaign, `${r.conversions}/${r.visits}`]))
  assert.deepEqual(counts(report.campaignComparison), expected)
  assert.deepEqual(counts(file), expected)

  const call = await companyAgent(app, ring, { signIn: false })
  const query = args => call('vane.stats.query', { site_id, ...week, dates: 'site', dimension: 'utm_campaign', ...args })
  const result = await query({ compare: 'previous', unit: 'visits' })
  const byCampaign = outcome => Object.fromEntries(outcome.breakdown.map(r => [r.value, `${r.numerator}/${r.denominator}`]))
  assert.deepEqual([result.numerator, result.denominator], [1, 3])
  assert.deepEqual(byCampaign(result), expected)
  assert.deepEqual(byCampaign(result.comparison.previous), { Tin: '1/1' })
  assert.deepEqual(byCampaign(await query({ filters: ['page:is:/book', 'utm_campaign:is:tin'] })), { tin: '1/1' })
  assert.deepEqual(byCampaign(await query({ dates: 'utc' })), { Tin: '1/2', tin: '0/1' })

  // A second accepted event on that page adds an action but no new visit.
  await reserve('2026-10-26T00:04', last)
  await at('2026-10-26T00:05')
  assert.deepEqual(byCampaign(await query({ unit: 'events' })), { Tin: '0/1', tin: '2/2' })
  assert.deepEqual(byCampaign(await query({ unit: 'visits' })), expected)
  assert.deepEqual(app.egress, [])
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
  assert.ok(named.every(r => r.previousVisitEvidence === 'no_visits' && r.visitEvidence === 'observed'))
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
  assert.deepEqual([only.previousVisitEvidence, only.visitEvidence], ['no_matches', 'observed'])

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

test('Campaign headings join both downloads after a rank change even when the spreadsheet labels collide', async t => {
  const app = await installation()
  t.after(() => app.close())
  await app.clock(Date.parse('2026-10-01T09:00Z'))
  const id = await app.addSite({ timeZone: 'UTC' })
  const a = '+Kiln', b = "'+Kiln"
  for (const [day, tags] of [['05', [a, a, b]], ['12', [b, a, b]]]) {
    for (const [i, campaign] of tags.entries()) {
      await app.clock(Date.parse(`2026-10-${day}T1${i}:00Z`))
      assert.equal((await app.collect(app.event(id, { campaign }))).status, 202)
    }
  }
  await app.clock(Date.parse('2026-10-20T09:00Z'))
  const path = `/app/sites/${id}`
  const html = await read(app, path + '?section=report&' + new URLSearchParams(range))
  const table = html.match(/<table data-campaign-comparison>([\s\S]+?)<\/table>/)[1]
  const headings = [...table.matchAll(/<th scope="row">(.*?)<a href="([^"]+)" data-filter-link>([^<]+)<\/a>/g)]
  assert.equal(headings.length, 2)
  const files = await Promise.all(['campaignComparison', 'utmCampaigns'].map(name => read(app, reportLink(html, name)).then(csv)))
  for (const [i, file] of files.entries()) {
    assert.equal(new Set(file.map(row => i ? row.label : row.campaign)).size, 1)
    assert.equal(new Set(file.map(row => row.campaignIdentity)).size, 2)
  }
  for (const [, prefix, href, label] of headings) {
    const tag = label.replaceAll('&#39;', "'"), identity = prefix.replace(/<[^>]*>/g, '') + tag
    const [summary, detail] = files.map(file => file.find(row => row.campaignIdentity === identity))
    assert.deepEqual([summary.previousVisits, summary.visits, detail.visits], tag === a ? ['2', '1', '1'] : ['1', '2', '2'])
    const filtered = await read(app, path + href.replaceAll('&amp;', '&'))
    const rows = csv(await read(app, reportLink(filtered, 'campaignComparison')))
    assert.deepEqual(rows.map(row => [row.campaignIdentity, JSON.parse(row.filters)]), [[identity, ['utm_campaign:is:' + tag]]])
  }
})

test('Running campaign comparison qualifies goal and page filters through the same site-local cutoff', async t => {
  const ring = await businessRing(), app = await installation({ vars: ring.vars })
  t.after(() => app.close())
  const at = local => app.clock(Date.parse('2026-10-' + local + '-04:00'))
  await at('04T09:00')
  const site_id = await app.addSite({ timeZone: 'America/New_York', paths: [], goals: { hold: '/reserved' } })
  const created = await app.form({ operation: 'apikey.create', kind: 'stats', label: 'Tin', ['site_' + site_id]: 'on' }, app.owner)
  const headers = { authorization: 'Bearer ' + (await created.text()).match(/data-api-key>([^<]+)</)[1] }
  const call = await companyAgent(app, ring, { signIn: false })
  const load = async (time, visitors, path = '/offer', campaign = '+Tin') => {
    await at(time)
    for (const n of visitors) {
      const client = { origin: 'https://fern.example', 'user-agent': 'Synthetic Browser', 'cf-connecting-ip': '192.0.2.' + n }
      assert.equal((await app.post('/api/vane/collect', app.event(site_id, { path, campaign }), '', client)).status, 202)
    }
  }
  // Six +Tin entries, including two still browsing at noon on the last day.
  await load('05T18:00', [1, 2])
  await load('11T11:30', [3, 4])
  await load('11T11:35', [3], '/reserved')
  await load('11T11:40', [7], '/reserved', 'Copper')
  await load('11T11:55', [5])
  await load('11T11:58', [6])
  await load('11T12:05', [5], '/reserved')
  await load('11T12:06', [6], '/reserved')
  await load('19T18:00', [1, 2, 3])
  await load('25T11:15', [4, 5])
  await load('25T11:20', [4, 5], '/reserved')

  const dates = { from: '2026-10-19', to: '2026-10-26', compare: 'custom', imported: 'off' }
  const args = { ...dates, site_id, compare_from: '2026-10-05', compare_to: '2026-10-12', dimension: 'utm_campaign' }
  const check = async (filter, previous, current, converted) => {
    const filters = ['utm_campaign:is:+Tin', filter]
    const stats = new URLSearchParams({ ...args, metrics: 'visits' })
    const report = new URLSearchParams({ ...dates, compareFrom: args.compare_from, compareTo: args.compare_to, goal: 'hold' })
    for (const f of filters) { stats.append('filter', f); report.append('filter', f) }
    const response = await app.request('/api/v1/stats?' + stats, { headers })
    assert.equal(response.status, 200)
    const manager = await call('vane.stats.query', { ...args, metrics: ['visits'], filters })
    const page = await read(app, '/app/sites/' + site_id + '?section=report&' + report)
    const table = page.match(/<table data-campaign-comparison>([\s\S]+?)<\/table>/)[1]
    const visits = s => {
      const pair = [s.previous.visits, s.results.visits]
      assert.deepEqual(s.breakdown.map(r => [r.value, r.previousMetrics.visits, r.visits]), [['+Tin', ...pair]])
      return pair
    }
    const rates = [`${converted ? previous : 0} / ${previous}`, `${converted ? current : 0} / ${current}`]
    assert.deepEqual({ stats: visits(await response.json()), manager: visits(manager), report: table.match(/\d+ \/ \d+/g) },
      { stats: [previous, current], manager: [previous, current], report: [...rates, ...rates] })
  }
  const compare = async (time, holds) => {
    await at(time)
    await t.test(time + ' goal', () => check('goal:is:hold', holds, 2, true))
    await t.test(time + ' negative goal', () => check('goal:is_not:hold', 6 - holds, 3, false))
    await t.test(time + ' page', () => check('page:is:/reserved', holds, 2, true))
  }
  await compare('25T12:00', 1)
  await t.test('12:05 includes the first late reservation and keeps the overlapping Sunday whole in the selection', async () => {
    await at('25T12:05')
    const overlap = new URLSearchParams({ ...dates, siteId: site_id, from: args.compare_from,
      compareFrom: args.compare_from, compareTo: args.compare_to, filter: 'utm_campaign:is:+Tin' })
    overlap.append('filter', 'goal:is:hold')
    const summary = JSON.parse(await read(app, '/api/vane/summary?' + overlap))
    assert.deepEqual([summary.previousVisits, summary.visits, summary.previousPageviews, summary.pageviews], [2, 5, 4, 10])
  })
  await compare('25T12:10', 3)
  await at('26T09:00')
  await t.test('completed weeks include both late reservations', () => check('goal:is:hold', 3, 2, true))
  assert.equal(await app.inspectDb.prepare('SELECT COUNT(*) AS n FROM vane_report_kept').first('n'), 0)
})

test('Campaign comparison distinguishes an unobserved week from zero untagged visits after correcting the dates', async t => {
  const old = process.env.VANE_65_DIST
  const ring = await businessRing(), app = await installation({ vars: ring.vars })
  t.after(() => app.close())
  if (old) await app.switchBuild(old)
  const at = time => app.clock(Date.parse(time + 'Z'))
  await at('2026-09-14T12:00')
  // Both goals were active for the missing week. A rule alone cannot establish traffic.
  const site_id = await app.addSite({ name: 'Acorn Books', paths: [], timeZone: 'UTC', retentionDays: 30, goals: { signup: '/join', trial: '/start' } })
  const other = await app.addSite({ name: 'Maple Books', origin: 'https://maple.example' })
  await at('2026-09-22T12:00')
  assert.equal((await app.collect(app.event(other), 'https://maple.example')).status, 202)
  const created = await app.form({ operation: 'apikey.create', kind: 'stats', label: 'Books', ['site_' + site_id]: 'on' }, app.owner)
  const headers = { authorization: 'Bearer ' + (await created.text()).match(/data-api-key>([^<]+)</)[1] }
  const call = await companyAgent(app, ring, { signIn: false })
  // One browser, an hour between visits. Retagging and duplicate matches within
  // a visit must leave the entry label and the visit denominator alone.
  const traffic = [
    ['2026-10-02', 'seed'],
    ['2026-10-05', 'fir', '/join', '/join'], ['2026-10-05', 'pine', '/start'], ['2026-10-05', 'ash'],
    ['2026-10-12', 'fir', '/start'], ['2026-10-12', 'fir'], ['2026-10-12', 'mist', '/join'], ['2026-10-12', undefined, '/join'],
  ]
  for (const [i, [day, campaign, ...more]] of traffic.entries()) {
    for (const [m, path] of ['/offer', ...more].entries()) {
      await at(day + 'T' + (10 + i) + ':0' + m)
      assert.equal((await app.collect(app.event(site_id, { path, campaign: m ? 'later' : campaign }))).status, 202)
    }
  }
  // Independent ledger: [prior visits, selected visits, prior signup visits, selected signup visits].
  const counts = { fir: [1, 2, 1, 0], pine: [1, 0, 0, 0], ash: [1, 0, 0, 0], mist: [0, 1, 0, 1], '': [0, 1, 0, 1] }
  const missing = { compare: 'custom', compare_from: '2026-09-21', compare_to: '2026-09-28' }
  const corrected = { compare: 'custom', compare_from: '2026-10-05', compare_to: '2026-10-12' }
  const selection = { site_id, dimension: 'utm_campaign', from: range.from, to: range.to }
  const query = async (params, status = 200) => {
    const { filters = [], metrics = ['visits'], ...args } = { ...selection, imported: 'off', ...params }
    const url = new URLSearchParams({ ...args, metrics: metrics.join(',') })
    for (const filter of filters) url.append('filter', filter)
    const response = await app.request('/api/v1/stats?' + url, { headers })
    assert.equal(response.status, status)
    const api = await response.json()
    if (status !== 200) return assert.equal(api.results, undefined)
    const agent = await call('vane.stats.query', { ...args, metrics, filters })
    assert.equal(agent.isError, undefined)
    return [api, agent]
  }
  const report = async ({ compare, compare_from, compare_to }) => {
    const params = new URLSearchParams({ ...range, imported: 'off', goal: 'signup', compare, compareFrom: compare_from, compareTo: compare_to })
    const page = await read(app, '/app/sites/' + site_id + '?section=report&' + params)
    const table = page.match(/<table data-campaign-comparison>([\s\S]+?)<\/table>/)[1]
    const rows = csv(await read(app, reportLink(page, 'campaignComparison')))
    assert.ok(rows.every(r => r.previousFrom === compare_from && r.previousToExclusive === compare_to))
    return { page, table, rows }
  }
  const check = async (legacy = false) => {
    await at('2026-10-20T14:00')
    const [api, agent] = await query(missing)
    const before = s => [s.previous.visits, s.compare.untagged.visits, ...s.breakdown.map(r => r.previousMetrics.visits)]
    assert.deepEqual(before(api), [0, 0, 0, 0])
    assert.deepEqual(before(agent), [null, null, null, null])
    assert.equal(agent.compare.status, 'no_source')
    const empty = await report(missing)
    assert.equal(empty.rows.length, 3)
    assert.ok(empty.rows.every(r => r.previousVisits === '0' && r.previousTotalVisits === '0' && r.previousGoalRevision === '1'))
    if (legacy) {
      assert.equal(api.compare.visit_evidence, undefined)
      assert.equal(empty.rows[0].previousVisitEvidence, undefined)
      assert.match(empty.table, /data-change/)
    } else {
      for (const s of [api, agent]) {
        assert.deepEqual([s.compare.requested, s.compare.visit_evidence, s.visit_evidence], [true, 'no_visits', 'observed'])
        assert.deepEqual([s.results.visits, s.untagged.visits], [4, 1])
      }
      assert.match(api.compare.notes.join(' '), /No visits recorded/)
      assert.match(empty.page, /No visits recorded for this site in the compared period/)
      assert.doesNotMatch(empty.table, /data-change|0 \/ 0/)
      assert.ok(empty.rows.every(r => r.previousVisitEvidence === 'no_visits' && r.visitEvidence === 'observed'))
    }

    for (const s of await query(corrected)) {
      if (!legacy) assert.deepEqual([s.compare.visit_evidence, s.visit_evidence], ['observed', 'observed'])
      assert.deepEqual([s.previous.visits, s.compare.untagged.visits, s.results.visits, s.untagged.visits], [3, 0, 4, 1])
      assert.equal(s.breakdown.length, 4)
      for (const row of s.breakdown) assert.deepEqual([row.previousMetrics.visits, row.visits], counts[row.value].slice(0, 2))
    }
    const fixed = await report(corrected)
    assert.match(fixed.table, /data-change/)
    assert.doesNotMatch(fixed.page, /No visits recorded for this site in the compared period/)
    assert.equal(fixed.rows.length, 5)
    for (const r of fixed.rows) {
      if (!legacy) assert.deepEqual([r.previousVisitEvidence, r.visitEvidence], ['observed', 'observed'])
      assert.deepEqual([r.previousVisits, r.visits, r.previousConversions, r.conversions], counts[r.campaign].map(String))
      assert.deepEqual([r.previousTotalVisits, r.totalVisits, r.previousTotalConversions, r.totalConversions], ['3', '4', '1', '2'])
    }
    assert.deepEqual(fixed.rows.filter(r => r.campaign === 'fir').map(r => [r.previousConversionRate, r.conversionRate]), [['100', '0']])
    return fixed.rows
  }
  const baseline = old && await check(true)
  if (old) await app.switchBuild('dist')
  const fixed = await check()
  if (old) assert.deepEqual(fixed.map(({ visitEvidence, previousVisitEvidence, ...row }) => row), baseline)
  for (const params of [{}, { compare: 'previous' }]) for (const s of await query(params)) {
    assert.deepEqual([s.compare.mode, s.compare.requested, s.previous.visits], ['previous', !!params.compare, 3])
  }
  const outcome = params => call('vane.stats.query', { ...selection, dates: 'site', goal: 'signup', unit: 'visits', ...params })
  const goal = await outcome({})
  assert.deepEqual([goal.comparison, goal.numerator, goal.denominator], [undefined, 2, 4])
  const absent = (await outcome(missing)).comparison
  assert.deepEqual([absent.previous.status, absent.previous.value, absent.difference], ['no_source', null, null])
  const result = (await outcome(corrected)).comparison
  assert.deepEqual([result.previous.numerator, result.previous.denominator, result.verdict], [1, 3, 'inconclusive'])
  const [quiet, silent] = await query({ compare: 'custom', compare_from: '2026-10-03', compare_to: '2026-10-05' })
  assert.equal(quiet.compare.visit_evidence, 'no_visits')
  assert.equal(silent.compare.status, 'partial')
  assert.deepEqual(silent.compare.reasons, ['no_visits'])
  for (const s of await query({ ...missing, filters: ['utm_campaign:is:mist'] })) {
    assert.equal(s.compare.visit_evidence, 'no_visits', 'another site recording visits does not establish a filtered zero here')
  }
  for (const s of await query({ ...corrected, filters: ['utm_campaign:is:mist'] })) {
    assert.deepEqual([s.compare.visit_evidence, s.previous.visits, s.results.visits], ['no_matches', 0, 1])
  }
  for (const s of await query({ ...corrected, filters: ['goal:is:signup'] })) {
    assert.deepEqual([s.previous.visits, s.results.visits, s.compare.untagged.visits, s.untagged.visits], [1, 2, 0, 1])
    assert.deepEqual(s.breakdown.map(r => [r.value, r.previousMetrics.visits, r.visits]), [['mist', 0, 1], ['fir', 1, 0]])
  }
  await query({ site_id: other }, 403)
  // The first Oct 12 visit started at 14:00. A running day compares only
  // through the same time, even when checking outside the campaign filter.
  const today = { from: '2026-10-13', to: '2026-10-14', filters: ['utm_campaign:is:mist'] }
  await at('2026-10-13T13:59')
  const [early, earlyAgent] = await query(today)
  assert.deepEqual([early.compare.visit_evidence, earlyAgent.compare.status], ['no_visits', 'partial'])
  assert.ok(earlyAgent.compare.reasons.includes('no_visits'))
  await at('2026-10-13T14:00')
  for (const s of await query(today)) assert.deepEqual([s.compare.visit_evidence, s.previous.visits], ['no_matches', 0])
  await app.restart()
  assert.deepEqual(await check(), fixed)
  if (old) {
    await app.switchBuild(old)
    assert.deepEqual(await check(true), baseline)
    await app.switchBuild('dist')
    assert.deepEqual(await check(), fixed)
  }
  // Apply the shop's retention window. Only the selected week remains.
  // No cached result from the corrected read should survive erasure.
  await at('2026-11-11T12:00')
  assert.equal((await app.form({ operation: 'history.retention', siteId: site_id }, app.owner)).status, 303)
  const [retained, erased] = await query(corrected)
  assert.deepEqual([retained.compare.visit_evidence, retained.previous.visits, retained.results.visits], ['no_visits', 0, 4])
  assert.deepEqual([erased.compare.status, erased.compare.untagged.visits, erased.previous.visits], ['no_source', null, null])
  assert.ok(erased.compare.reasons.includes('history_erased'))
  const after = await report(corrected)
  assert.doesNotMatch(after.table, /data-change/)
  assert.ok(after.rows.every(r => r.previousVisitEvidence === 'no_visits'))
  assert.deepEqual(app.egress, [])
})
