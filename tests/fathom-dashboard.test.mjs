import test from 'node:test'
import { assert, browse, withApp } from './vane-helpers.mjs'

const from = '2026-10-01'
const to = '2026-10-04'
const traffic = '\uFEFFDate,Pageviews,Site Visitors\r\n2026-10-01,40,28\r\n2026-10-02,20,14\r\n'
const breakdown = [
  'Date,Page,Referrer,UTM Source,UTM Campaign,Country,Region,City,Device Type,Operating System,Browser,Pageviews',
  '2026-10-01,/pricing,https://news.example/private-path?private-query=x,newsletter,autumn,CA,Ontario,"Toronto, ON",Mobile,iOS,Safari,14',
  '2026-10-01,/pricing,https://news.example/another-path,newsletter,autumn,CA,Ontario,"Toronto, ON",Mobile,iOS,Safari,3',
].join('\n')
const events = [
  'Date,Event Name,Completions,Unique Completions,_value,Currency',
  '2026-10-01,"Signup, newsletter",8,7,,',
  '2026-10-01,Purchase,2,2,4999,EUR',
  '2026-10-02,Purchase,3,2,2501,EUR',
  '2026-10-03,Purchase,1,1,,',
].join('\n')
const document = { format: 'vane-fathom-csv/1', traffic, breakdown, events, currency: 'USD' }

test('IMPORT-004 Fathom CSV previews source totals, prepares named goals for approval, applies once and undoes through History', async t => {
  const app = await withApp(t)
  const owner = { headers: { cookie: app.owner } }
  const siteId = await app.addSite({ paths: [], goals: {}, retainForever: true })
  const otherSite = await app.addSite({ origin: 'https://oak.example', paths: [], goals: {}, retainForever: true })
  const history = `${app.origin}/app/sites/${siteId}?section=history&from=${from}&to=${to}`
  const summary = async (id = siteId, query = '') => {
    const response = await app.request(`/api/vane/summary?siteId=${id}&from=${from}&to=${to}${query}`, owner)
    assert.equal(response.status, 200, await response.clone().text())
    return response.json()
  }
  const preview = (doc, cookie = app.owner) => app.post('/api/vane/import-preview', { siteId, document: doc }, cookie)
  const admin = await app.invite('admin@example.test', 'admin')
  assert.equal((await preview(document, admin)).status, 403)
  assert.equal((await preview(document, '')).status, 401)
  for (const bad of [
    { ...document, traffic: traffic.replace('Site Visitors', 'Visitor ID') },
    { ...document, traffic: traffic.replace('2026-10-01', '2026-02-30') },
    { ...document, breakdown: breakdown.replace('/pricing', '/checkout/private%40example.test') },
    { ...document, breakdown: breakdown.replace('news.example', '192.0.2.101') },
    { ...document, events: events.replace('4999', '49.99') },
    { ...document, events: events + '\n2026-10-01,Purchase,2,2,4999,USD' },
    { ...document, events: 'Date,Completions,Event Name\n2026-10-01,2,"Unclosed' },
    { ...document, breakdown: breakdown + '\n' + breakdown.split('\n')[1] },
    { ...document, breakdown: breakdown.split('\n').map((line, i) => line + (i ? ',2' : ',Site Visitors')).join('\n') },
  ]) assert.equal((await preview(bad)).status, 400)

  const response = await preview(document)
  assert.equal(response.status, 200, await response.clone().text())
  const reviewed = await response.json()
  assert.deepEqual(reviewed.normalized, [])
  assert.equal(reviewed.aggregates.length, 7)
  const details = reviewed.aggregates.find(row => row.report === 'Fathom.breakdown')
  assert.deepEqual(details.dimensions, {
    page: '/pricing', referrer: 'news.example', utm_source: 'newsletter', utm_campaign: 'autumn',
    country: 'CA', region: 'Ontario', city: 'Toronto, ON', device_type: 'Mobile', operating_system: 'iOS', browser: 'Safari',
  })
  assert.equal(details.metrics.pageviews, 17)
  assert.doesNotMatch(JSON.stringify(reviewed), /private-path|private-query|another-path/)
  assert.deepEqual((await summary()).importedReports, [], 'preview leaves the report untouched')
  const forged = structuredClone(reviewed.carry)
  forged.document.records.find(row => row.report === 'Fathom.events').dimensions.visitor_id = 'private'
  assert.equal((await preview(forged)).status, 400)
  const dashboard = { format: document.format, events: 'Event Name,Completions,Value\nPurchase,2,4999', currency: 'CAD', valueUnit: 'cents' }
  assert.equal((await preview(dashboard)).status, 400, 'a dashboard CSV needs its source date')
  assert.equal((await preview({ ...dashboard, day: from, currency: '' })).status, 400, 'a value needs its source currency')
  const singleDay = await preview({
    ...dashboard, day: from,
    traffic: 'Site Visitors,Pageviews,Bounce Rate,Avg Time on Site\n12,18,27.5%,34.25',
    breakdown: 'Entry Page,Domain,Referrer URL,Device Type,Pageviews\n/pricing,www.fern.example,https://news.example/article,Mobile,17',
    events: dashboard.events + '\nNewsletter,12,0',
  })
  assert.equal(singleDay.status, 200, await singleDay.clone().text())
  const dashboardRows = (await singleDay.json()).aggregates
  const dashboardRow = dashboardRows.find(row => row.dimensions.event_name === 'Purchase')
  assert.deepEqual([dashboardRow.day, dashboardRow.metrics.revenue, dashboardRow.dimensions.currency], [from, 49.99, 'CAD'])
  const zero = dashboardRows.find(row => row.dimensions.event_name === 'Newsletter')
  assert.equal(zero.metrics.revenue, 0)
  assert.equal(zero.definitions[0].kind, 'event')
  assert.deepEqual(dashboardRows.find(row => row.report === 'Fathom.traffic').metrics,
    { visitors: 12, pageviews: 18, bounce_rate: 27.5, avg_time_on_site: 34.25 })
  assert.deepEqual(dashboardRows.find(row => row.report === 'Fathom.breakdown').dimensions,
    { entry_page: '/pricing', domain: 'www.fern.example', referrer: 'news.example', device_type: 'Mobile' })
  const explicitZero = await preview({ format: document.format, events: 'Date,Event Name,Completions,_value,Currency\n2026-10-01,Free order,1,0,CAD' })
  assert.equal(explicitZero.status, 200, await explicitZero.clone().text())
  assert.equal((await explicitZero.json()).aggregates[0].definitions[0].kind, 'revenue')
  const upload = { siteId, document: reviewed.carry, fingerprint: reviewed.fingerprint }
  const apply = (input = upload) => app.post('/api/vane/import-apply', input, app.owner)
  assert.equal((await apply({ ...upload, siteId: otherSite })).status, 409, 'review is bound to the selected site')

  const { context } = await browse(t, app, {}, { viewport: { width: 390, height: 900 } })
  await context.addCookies(app.owner.split('; ').map(pair => {
    const [name, ...value] = pair.split('=')
    return { name, value: value.join('='), url: app.origin }
  }))
  const page = await context.newPage()
  await page.goto(history)
  assert.equal(await page.getByLabel('Source currency for event values without a currency column').inputValue(), '')
  for (const [label, csv] of [['traffic', traffic], ['traffic breakdown', breakdown], ['events', events]]) {
    await page.getByLabel(`Fathom ${label} CSV`, { exact: true }).setInputFiles({
      name: `${label}.csv`, mimeType: 'text/csv', buffer: Buffer.from(csv),
    })
  }
  await page.getByRole('button', { name: 'Preview Fathom CSV' }).click()
  await page.getByRole('heading', { name: 'Review import', exact: true }).waitFor({ timeout: 10_000 })
  const panel = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Imported Fathom reports' }) })
  const numbers = await panel.locator('dl').innerText()
  assert.equal(numbers, 'Pageviews\n60\nSum of daily visitors\n42\nEvent completions\n14\nEvent value in EUR\n75.00')
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `preview at ${width}px`)
  }
  const publication = page.waitForResponse(r => new URL(r.url()).pathname === '/app/action' && r.request().method() === 'POST')
  await page.getByRole('button', { name: 'Apply import', exact: true }).click()
  assert.equal((await publication).status(), 303)
  const replay = await apply()
  assert.equal(replay.status, 200, await replay.clone().text())
  const { job, complete } = await replay.json()
  assert.equal(complete, true)
  const stored = await summary()
  assert.equal(stored.pageviews, 0, 'the import does not create individual visits')
  assert.equal(stored.importedReports.length, 7)
  assert.equal(stored.importedReports.filter(r => r.report === 'Fathom.traffic').reduce((n, r) => n + r.metrics.pageviews, 0), 60)
  const alternateUpload = await preview(traffic)
  assert.equal(alternateUpload.status, 409, 'the generic form cannot count the same traffic group twice')
  assert.equal((await alternateUpload.json()).error, 'FATHOM_CHANGED_GROUP_REQUIRES_UNDO')
  assert.equal(stored.importedReports.filter(r => r.report === 'Fathom.events').reduce((n, r) => n + Math.round((r.metrics.revenue ?? 0) * 100), 0), 7500)
  assert.deepEqual((await summary(otherSite)).importedReports, [])
  assert.deepEqual((await summary(siteId, '&imported=off')).importedReports, [])
  const email = 'other-site-analyst@example.test'
  assert.equal((await app.form({ operation: 'team.invite', email, role: 'analyst', scope: 'chosen', [`site_${otherSite}`]: 'on' }, app.owner)).status, 303)
  const scoped = { headers: { cookie: await app.accept(email) } }
  for (const path of [`/api/vane/summary?siteId=${siteId}&from=${from}&to=${to}`, `/api/vane/import-definitions?siteId=${siteId}`]) {
    assert.equal((await app.request(path, scoped)).status, 403)
  }
  const csv = await app.request(`/api/vane/csv?siteId=${siteId}&from=${from}&to=${to}&table=importedSourceRows`, owner)
  assert.equal(csv.status, 200)
  const exported = await csv.text()
  assert.ok(exported.split('\r\n').some(line =>
    ['Fathom.events', ',Purchase,', ',EUR,', ',49.99,'].every(value => line.includes(value))))
  assert.doesNotMatch(exported, /private-path|private-query|another-path/)
  const journal = await (await app.request(`/api/vane/import-journal?siteId=${siteId}&jobId=${job.id}`, owner)).json()
  assert.equal(journal.job.state, 'completed')
  assert.equal(journal.provenance.length, 7)
  assert.equal(journal.approval.fingerprint, reviewed.fingerprint)
  assert.equal((await app.request(`/api/vane/import-journal?siteId=${otherSite}&jobId=${job.id}`, owner)).status, 404)

  const recovered = async () => (await app.request(`/api/vane/import-definitions?siteId=${siteId}`, owner)).json()
  const definitions = await recovered()
  assert.deepEqual(definitions.map(d => [d.name, d.kind, d.currency, d.importedConversions]).sort(), [
    ['Purchase', 'revenue', 'EUR', 6], ['Signup, newsletter', 'event', 'USD', 8],
  ])
  const { recordId, name } = definitions.find(d => d.name === 'Purchase')
  assert.equal((await app.form({ operation: 'import.goal.prepare', siteId, recordId, name }, app.owner)).status, 404)
  assert.equal((await app.form({ operation: 'import.definition.prepare', siteId, recordId, name }, scoped.headers.cookie)).status, 403)
  for (const name of ['Signup, newsletter', 'Purchase']) {
    await page.goto(history)
    await page.getByRole('button', { name: `Prepare ${name} goal`, exact: true }).click()
    const proposals = await (await app.request('/api/vane/proposals', owner)).json()
    const pending = proposals.find(p => p.state === 'pending')
    assert.ok(pending, `${name} has a pending proposal`)
    const goal = JSON.parse(pending.payload_json).config.customGoals[name]
    assert.equal(goal.event, name)
    assert.equal(goal.revenue, name === 'Purchase')
    assert.equal(goal.currency, name === 'Purchase' ? 'EUR' : 'USD')
    assert.equal(goal.source, 'Fathom Events CSV')
    assert.ok(!(await recovered()).find(d => d.name === name).approved)
    assert.equal((await app.form({ operation: 'proposal.approve', id: pending.id }, app.owner)).status, 303)
    assert.equal((await recovered()).find(d => d.name === name).approved, true)
  }
  await app.clock(Date.parse('2026-10-05T12:00:00Z'))
  const load = app.event(siteId)
  assert.equal((await app.collect(load)).status, 202)
  for (const name of ['Signup, newsletter', 'Purchase']) {
    const values = name === 'Purchase' ? { revenue: { amount: 49.99, currency: 'EUR' } } : {}
    const collected = await app.post('/api/vane/custom', {
      id: crypto.randomUUID(), siteId, page: load.id, name, consent: 'not-required', ...values,
    }, '', { origin: 'https://fern.example' })
    assert.equal(collected.status, 202, await collected.clone().text())
  }
  await page.goto(history)
  const reversal = page.waitForResponse(r => new URL(r.url()).pathname === '/app/action' && r.request().method() === 'POST')
  await page.getByRole('button', { name: 'Undo import ' + job.id, exact: true }).click()
  assert.equal((await reversal).status(), 303)
  assert.deepEqual((await summary()).importedReports, [])
  assert.deepEqual(await recovered(), [])
  const undone = await (await app.request(`/api/vane/import-journal?siteId=${siteId}&jobId=${job.id}`, owner)).json()
  assert.equal(undone.job.state, 'undone')
  assert.match(await (await app.request(`/app/sites/${siteId}?section=settings`, owner)).text(), /Purchase: Purchase \(revenue in EUR\)/)
  const live = await (await app.request(`/api/vane/summary?siteId=${siteId}&from=2026-10-05&to=2026-10-06`, owner)).json()
  assert.deepEqual(live.goalBreakdown.map(g => [g.label, g.count]).sort(), [['Purchase', 1], ['Signup, newsletter', 1]])
})
