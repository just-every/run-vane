import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { installation } from './harness.mjs'

const [pageviews, events] = await Promise.all(['pageviews', 'events'].map(name =>
  readFile(new URL(`./fixtures/fathom/${name}.csv`, import.meta.url), 'utf8')))

async function json(responsePromise) {
  const response = await responsePromise
  assert.equal(response.status, 200, await response.clone().text())
  return response.json()
}

function hidden(html, name) {
  const match = html.match(new RegExp(`name="${name}" value="([^"]*)"`))
  assert.ok(match, `review field ${name}`)
  const entities = { quot: '"', amp: '&', lt: '<', gt: '>', '#39': "'" }
  return match[1].replace(/&(quot|amp|lt|gt|#39);/g, (_, entity) => entities[entity])
}

const summaryPath = siteId => `/api/vane/summary?siteId=${siteId}&from=2026-10-01&to=2026-10-04`

test('Fathom History upload maps the daily CSV, reuses the import job and isolates client sites', async t => {
  const a = await installation()
  t.after(() => a.close())
  const siteId = await a.addSite({ paths: [], goals: {}, retainForever: true })
  const other = await a.addSite({ name: 'Oak Books', origin: 'https://oak.example', paths: [], goals: {}, retainForever: true })
  for (const name of ['Fern Studio', 'Oak Books']) {
    assert.equal((await a.form({ operation: 'agency.client.create', name }, a.owner)).status, 303)
  }
  const agency = await json(a.request('/api/vane/agency', { headers: { cookie: a.owner } }))
  for (const [id, name] of [[siteId, 'Fern Studio'], [other, 'Oak Books']]) {
    const clientId = agency.clients.find(client => client.name === name).id
    assert.equal((await a.form({ operation: 'agency.site.assign', siteId: id, clientId }, a.owner)).status, 303)
    assert.equal((await a.form({ operation: 'agency.invite', email: `${id}@client.example`, clientId }, a.owner)).status, 303)
  }
  const oak = await a.accept(`${other}@client.example`)
  const fern = await a.accept(`${siteId}@client.example`)
  const summary = (id, cookie = a.owner) => json(a.request(summaryPath(id), { headers: { cookie } }))
  const history = await a.request(`/app/sites/${siteId}?section=history`, { headers: { cookie: a.owner } })
  assert.match(await history.text(), /daily Fathom Custom Export CSVs/)

  const form = new FormData()
  form.set('operation', 'import.preview')
  form.set('siteId', siteId)
  form.set('document', new File(['\uFEFF' + pageviews.replaceAll('\n', '\r\n')], 'Fathom pageviews.csv', { type: 'text/csv' }))
  const wire = new Response(form)
  const review = await a.request('/app/action', {
    method: 'POST',
    headers: { origin: a.origin, cookie: a.owner, 'content-type': wire.headers.get('content-type') },
    body: await wire.arrayBuffer(),
  })
  assert.equal(review.status, 200, await review.clone().text())
  const html = await review.text()
  assert.match(html, /Imported Fathom reports/)
  assert.match(html, /discards page origins, query strings, fragments, referrer URL details and legacy goal codes/)
  assert.match(html, /Crème brûlée, édition d’automne/)
  assert.doesNotMatch(html, /internal-search|person%40|private-label|news\.example\/posts/)
  const document = JSON.parse(hidden(html, 'document'))
  const fingerprint = hidden(html, 'fingerprint')
  const records = document.document.records
  assert.equal(document.cutover, '2026-10-04')
  assert.equal(records.length, 13)
  assert.ok(records.every(row => row.report === 'Fathom.byPageAndReferrerAndUtmCampaignAndUtmSource'))
  const pricing = records.find(row => row.day === '2026-10-01' && row.dimensions.page === '/pricing')
  assert.deepEqual(pricing.dimensions, { page: '/pricing', referrer: 'news.example', utm_source: 'newsletter', utm_campaign: 'October, "early access"' })
  assert.deepEqual(pricing.metrics, { pageviews: 41, visitors: 35, bounce_rate: 20, avg_time_on_site: 108.5 })
  const cafe = records.find(row => row.dimensions.page === '/café')
  assert.equal(cafe.dimensions.referrer, '')
  assert.deepEqual(cafe.metrics, { pageviews: 27, visitors: 22 })
  assert.ok(records.some(row => row.dimensions.page === '/account/:email'))
  assert.ok(records.some(row => row.dimensions.page === '/store/cups,plates'))
  assert.ok(records.some(row => row.dimensions.page === '/ja/製品'))
  assert.ok(records.some(row => row.dimensions.referrer === 'Direct/unknown'))
  assert.equal((await summary(siteId)).importedReports.length, 0)

  const applyBody = { siteId, document, fingerprint }
  assert.equal((await a.post('/api/vane/import-preview', { siteId, document: pageviews })).status, 401)
  assert.equal((await a.post('/api/vane/import-preview', { siteId, document: pageviews }, oak)).status, 403)
  assert.equal((await a.post('/api/vane/import-apply', applyBody, fern)).status, 403)
  assert.equal((await a.post('/api/vane/import-apply', { ...applyBody, siteId: other }, a.owner)).status, 409)
  const applied = await a.form({ operation: 'import.apply', siteId, document: JSON.stringify(document), fingerprint }, a.owner)
  assert.equal(applied.status, 303, await applied.clone().text())
  const first = await json(a.post('/api/vane/import-apply', applyBody, a.owner))
  assert.equal(first.complete, true)
  const fresh = await json(a.post('/api/vane/import-preview', { siteId, document: pageviews }, a.owner))
  assert.equal(fresh.fingerprint, fingerprint)
  const again = await json(a.post('/api/vane/import-apply', { ...applyBody, document: fresh.carry }, a.owner))
  assert.equal(again.job.id, first.job.id)
  const narrower = 'Date,Page,Referrer,UTM Source,UTM Campaign,Pageviews\n2026-10-01,/pricing,news.example,newsletter,"October, ""early access""",41'
  const conflict = await a.post('/api/vane/import-preview', { siteId, document: narrower, cutover: document.cutover }, a.owner)
  assert.equal(conflict.status, 409)
  assert.equal((await conflict.json()).error, 'FATHOM_CHANGED_GROUP_REQUIRES_UNDO')
  const report = await summary(siteId, fern)
  assert.equal(report.pageviews, 0)
  assert.equal(report.importedReports.length, 13)
  assert.equal(report.importedReports.reduce((sum, row) => sum + row.metrics.pageviews, 0), 748)
  assert.equal((await summary(other, oak)).importedReports.length, 0)
  assert.equal((await a.request(summaryPath(siteId), { headers: { cookie: oak } })).status, 403)
  assert.deepEqual((await json(a.request(summaryPath(siteId) + '&imported=off', { headers: { cookie: fern } }))).importedReports, [])
  const csvPath = summaryPath(siteId).replace('/summary?', '/csv?') + '&table=importedSourceRows'
  const csv = await a.request(csvPath, { headers: { cookie: fern } })
  assert.equal(csv.status, 200)
  assert.match(await csv.text(), /2026-10-01,fathom,Fathom\./)
  assert.equal((await a.request(csvPath + '&imported=off', { headers: { cookie: fern } })).status, 404)
  const nextSource = { format: 'vane-plausible-history-normalized/1', records: ['2026-10-01', '2026-10-04'].map(day => ({
    day, provider: 'plausible', report: 'Plausible.visitors', dimensions: { date: day },
    metrics: { visitors: 25, pageviews: 40 }, definitions: [],
  })) }
  const next = await json(a.post('/api/vane/import-preview', { siteId, document: nextSource }, a.owner))
  assert.deepEqual(next.skipped, [{ day: '2026-10-01', provider: 'fathom' }])
  assert.deepEqual(next.aggregates.map(row => row.day), ['2026-10-04'])
  const journal = `/api/vane/import-journal?siteId=${siteId}&jobId=${first.job.id}`
  assert.equal((await json(a.request(journal, { headers: { cookie: a.owner } }))).provenance.length, 13)
  assert.equal((await a.request(journal, { headers: { cookie: oak } })).status, 403)
  assert.equal((await a.request(journal.replace(siteId, other), { headers: { cookie: a.owner } })).status, 404)
  assert.doesNotMatch(JSON.stringify(await a.archive()), /internal-search|person%40|private-label|news\.example\/posts/)
  assert.equal((await json(a.post('/api/vane/import-undo', { siteId, jobId: first.job.id }, a.owner))).complete, true)
  assert.equal((await summary(siteId)).importedReports.length, 0)
})

test('Fathom imports historical event completions and dated legacy exports, and reports malformed or conflicting CSV', async t => {
  const a = await installation()
  t.after(() => a.close())
  const siteId = await a.addSite({ paths: [], goals: {}, retainForever: true })
  const post = (path, document) => a.post('/api/vane/import-' + path, { siteId, ...document }, a.owner)
  const preview = document => json(post('preview', { document }))
  const reviewed = await preview(events)
  const last = reviewed.aggregates.find(row => row.dimensions.event_name === 'Demande de démo')
  assert.equal(last.day, '2026-10-02')
  assert.deepEqual(last.metrics, { completions: 12, unique_completions: 10 })
  assert.equal(reviewed.aggregates.find(row => row.day === '2026-10-01' && row.dimensions.utm_campaign === '').dimensions.event_name, 'Download "Autumn, 2026"')
  assert.equal((await json(post('apply', { document: reviewed.carry, fingerprint: reviewed.fingerprint }))).complete, true)
  const totals = await preview('Date,Pageviews,Visitors\n2026-10-02,256,212')
  assert.equal(totals.aggregates[0].report, 'Fathom.totals')
  assert.deepEqual(totals.aggregates[0].metrics, { pageviews: 256, visitors: 212 })
  const eventTotals = await preview('Date,Completions,Unique Completions\n2026-10-02,25,22')
  assert.equal(eventTotals.aggregates[0].report, 'Fathom.eventTotals')
  assert.deepEqual(eventTotals.aggregates[0].metrics, { completions: 25, unique_completions: 22 })
  assert.equal((await json(post('apply', { document: eventTotals.carry, fingerprint: eventTotals.fingerprint }))).complete, true)
  assert.equal((await json(post('apply', { document: totals.carry, fingerprint: totals.fingerprint }))).complete, true)
  const legacy = await preview('Timestamp,Hostname,Pathname,Views,Uniques\n2026-10-01T00:00:00+02:00,fern.example,/pricing,24,18')
  assert.deepEqual(legacy.aggregates.map(row => [row.day, row.dimensions, row.metrics]), [
    ['2026-10-01', { hostname: 'fern.example', page: '/pricing' }, { pageviews: 24, uniques: 18 }],
  ])
  const fullPage = await preview('Date,Page,Pageviews\n2026-10-02,https://fern.example/store?q=private#section,10')
  assert.deepEqual(fullPage.aggregates[0].dimensions, { page: '/store' })
  const breakdown = await preview([
    'Date,Page,Country,Region,City,Browser,Operating System,Device Type,AI Source,UTM Medium,UTM Term,UTM Content,Pageviews,Site Visitors,Page Visitors,Bounce Rate,Avg Time on Site',
    '2026-10-02,/pricing,Canada,Québec,Montréal,Safari,macOS,Desktop,ChatGPT,email,bikes,hero,12,9,4,22.5%,56.5',
  ].join('\n'))
  assert.deepEqual(breakdown.aggregates[0].dimensions, {
    page: '/pricing', country: 'Canada', region: 'Québec', city: 'Montréal', browser: 'Safari',
    operating_system: 'macOS', device_type: 'Desktop', ai_source: 'ChatGPT', utm_medium: 'email',
    utm_term: 'bikes', utm_content: 'hero',
  })
  assert.deepEqual(breakdown.aggregates[0].metrics, {
    pageviews: 12, visitors: 9, uniques: 4, bounce_rate: 22.5, avg_time_on_site: 56.5,
  })

  const header = 'Date,Event Name,Completions\n'
  for (const [document, code] of [
    [header + '2026-02-30,Signup,2', 'FATHOM_ROW_2_INVALID_DAILY_DATE'],
    [header + '2026-10-02 01:00:00,Signup,2', 'FATHOM_ROW_2_INVALID_DAILY_DATE'],
    [header + '2026-10-02,"Signup,2', 'FATHOM_ROW_2_INVALID_CSV_QUOTES'],
    ['Date,Page,Pageviews\n2026-10-02,/account/person%40fern.example%XX,3', 'FATHOM_ROW_2_INVALID_OR_EXCLUDED_PAGE'],
    [header + '2026-10-02,Signup,2,junk', 'FATHOM_ROW_2_WRONG_COLUMN_COUNT'],
    [header + '2026-10-02,Signup,1.5', 'FATHOM_ROW_2_INVALID_METRIC'],
    [header + '2026-10-02,Signup,', 'FATHOM_ROW_2_MISSING_METRICS'],
    [header + '2026-10-02,,2', 'FATHOM_ROW_2_MISSING_DIMENSION'],
    [header + '2026-10-02,person%40example.test,2', 'FATHOM_ROW_2_UNSUPPORTED_OR_PRIVATE_DIMENSION'],
    [header + '2026-10-02,Signup,2\n2026-10-02,Signup,3', 'FATHOM_ROW_3_CONFLICTING_GROUP'],
    ['Date,Event Name,Completions,Visitor ID\n2026-10-02,Signup,3,private', 'FATHOM_UNSUPPORTED_OR_DUPLICATE_CSV_COLUMNS'],
  ]) {
    const response = await post('preview', { document })
    assert.equal(response.status, 400)
    assert.equal((await response.json()).error, code)
  }

  const forged = structuredClone(reviewed.carry)
  forged.document.records[0].metrics.visitor_id = 22
  const refused = await post('apply', { document: forged, fingerprint: reviewed.fingerprint })
  assert.equal(refused.status, 400)
  assert.equal((await refused.json()).error, 'INVALID_FATHOM_REPORT')
  const summary = await json(a.request(summaryPath(siteId), { headers: { cookie: a.owner } }))
  assert.equal(summary.importedReports.length, 6)
  assert.equal(summary.importedReports.filter(row => row.dimensions.event_name).reduce((sum, row) => sum + row.metrics.completions, 0), 80)
})

test('Fathom named exports recover approved live goals and preserve event values in source units', async t => {
  const a = await installation()
  t.after(() => a.close())
  const siteId = await a.addSite({ paths: [], goals: {}, retainForever: true, incumbentCompatibility: true })
  const document = 'Date,Event Name,Completions,Total Value,Currency\n2026-10-02,Purchase,2,2499,EUR'
  const reviewed = await json(a.post('/api/vane/import-preview', { siteId, document }, a.owner))
  assert.deepEqual(reviewed.aggregates[0].metrics, { completions: 2, event_value: 2499 })
  assert.deepEqual(reviewed.aggregates[0].dimensions, { event_name: 'Purchase', currency: 'EUR' })
  const getDefinitions = () => json(a.request('/api/vane/import-definitions?siteId=' + siteId, { headers: { cookie: a.owner } }))
  assert.deepEqual(await getDefinitions(), [])
  const applied = await json(a.post('/api/vane/import-apply', { siteId, document: reviewed.carry, fingerprint: reviewed.fingerprint }, a.owner))
  const [definition] = await getDefinitions()
  assert.equal(definition.source, 'Fathom Events CSV')
  assert.equal(definition.name, 'Purchase')
  assert.equal(definition.event, 'Purchase')
  assert.equal(definition.kind, 'revenue')
  assert.equal(definition.currency, 'EUR')
  assert.equal(definition.importedConversions, 2)
  assert.ok(definition.currencyConfirmation)
  const data = { operation: 'import.definition.prepare', siteId, name: 'Purchase', recordId: definition.recordId }
  assert.equal((await a.form(data, a.owner)).status, 400)
  assert.equal((await a.form({ ...data, confirmCurrency: 'on', currency: 'EUR' }, a.owner)).status, 303)
  const [pending] = (await json(a.request('/api/vane/proposals', { headers: { cookie: a.owner } }))).filter(p => p.state === 'pending')
  assert.equal((await a.form({ operation: 'proposal.approve', id: pending.id }, a.owner)).status, 303)
  assert.equal((await getDefinitions())[0].approved, true)
  await a.clock(Date.parse('2026-10-03T12:00:00Z'))
  const page = a.event(siteId)
  assert.equal((await a.collect(page)).status, 202)
  assert.equal((await a.post('/api/vane/custom', {
    id: crypto.randomUUID(), siteId, page: page.id, name: 'Purchase',
    revenue: { amount: 24.99, currency: 'EUR' }, consent: 'not-required',
  }, '', { origin: 'https://fern.example' })).status, 202)
  const report = await json(a.request(summaryPath(siteId), { headers: { cookie: a.owner } }))
  assert.equal(report.goalBreakdown.find(goal => goal.label === 'Purchase').count, 1)
  assert.equal((await json(a.post('/api/vane/import-undo', { siteId, jobId: applied.job.id }, a.owner))).complete, true)
  assert.deepEqual(await getDefinitions(), [])
  const [site] = (await a.dump()).vane_sites
  assert.equal(JSON.parse(site.config_json).customGoals.Purchase.event, 'Purchase')

  const split = 'Date,Event Name,Completions,Total Value,Currency\n2026-10-02,Donation,1,500,EUR\n2026-10-02,Donation,2,700,CAD'
  const importPath = '/api/vane/import-'
  const reviewedSplit = await json(a.post(importPath + 'preview', { siteId, document: split }, a.owner))
  assert.deepEqual(reviewedSplit.aggregates.map(row => row.dimensions.currency).sort(), ['CAD', 'EUR'])
  await json(a.post(importPath + 'apply', { siteId, document: reviewedSplit.carry, fingerprint: reviewedSplit.fingerprint }, a.owner))
  const dedicated = { format: 'vane-fathom-csv/1', events: 'Date,Event Name,Completions\n2026-10-02,Donation,3' }
  const overlap = await a.post(importPath + 'preview', { siteId, document: dedicated }, a.owner)
  assert.equal(overlap.status, 409)
  assert.equal((await overlap.json()).error, 'FATHOM_CHANGED_GROUP_REQUIRES_UNDO')
  const grouped = 'Date,Event Name,Country,Completions\n2026-10-02,Donation,CA,2'
  const reviewedGroup = await json(a.post(importPath + 'preview', { siteId, document: grouped }, a.owner))
  await json(a.post(importPath + 'apply', { siteId, document: reviewedGroup.carry, fingerprint: reviewedGroup.fingerprint }, a.owner))
  assert.equal((await getDefinitions())[0].importedConversions, 3)

})
