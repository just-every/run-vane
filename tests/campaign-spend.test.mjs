import test from 'node:test'
import { assert, createHash, withApp } from './vane-helpers.mjs'

test('ADS-001 owners can record, replace and remove daily USD spend for one site in Settings', async t => {
 const app = await withApp(t)
 const siteId = await app.addSite()
 const other = await app.addSite({origin:'https://oak.example'})
 const viewer = await app.invite('viewer@example.test', 'member')
 const getSettings = (id, cookie) => app.request(`/app/sites/${id}?section=settings`, {headers:{cookie}})
 const input = {operation:'campaign-spend.save', siteId, day:'2026-03-09', campaign:'Juniper Spring', usd:'12.34'}

 const settings = await getSettings(siteId, app.owner)
 assert.equal(settings.status, 200)
 assert.match(await settings.text(), /name="operation" value="campaign-spend.save"/)
 assert.doesNotMatch(await (await getSettings(siteId, viewer)).text(), /name="operation" value="campaign-spend.save"/)
 assert.equal((await app.form(input, viewer)).status, 403)
 assert.equal((await app.form(input, '')).status, 401)

 for (const invalid of [{day:'2026-02-30'}, {campaign:'private@example.test'}, {campaign:'none'}, {usd:'-1'}, {usd:'12.345'}]) {
  assert.equal((await app.form({...input, ...invalid}, app.owner)).status, 400, JSON.stringify(invalid))
 }
 assert.equal((await app.form(input, app.owner)).status, 303)
 assert.equal((await app.form({...input, usd:'24.5'}, app.owner)).status, 303)
 assert.equal((await app.form({...input, siteId:other, usd:'5'}, app.owner)).status, 303)
 const saved = await (await getSettings(siteId, app.owner)).text()
 assert.match(saved, /2026-03-09 · Juniper Spring · \$24\.50/)
 assert.doesNotMatch(saved, /\$12\.34|\$5\.00/)
 const archive = await (await app.request(`/api/vane/export?siteId=${siteId}`, {headers:{cookie:app.owner}})).json()
 assert.deepEqual(archive.payload.tables.vane_campaign_spend, [{site_id:siteId, day:'2026-03-09', campaign:'Juniper Spring', usd_cents:2450}])
 assert.equal((await app.archive()).payload.tables.vane_campaign_spend.length, 2)

 assert.equal((await app.form({...input, operation:'campaign-spend.remove', usd:''}, app.owner)).status, 303)
 assert.doesNotMatch(await (await getSettings(siteId, app.owner)).text(), /2026-03-09 · Juniper Spring/)
 assert.match(await (await getSettings(other, app.owner)).text(), /2026-03-09 · Juniper Spring · \$5\.00/)
})

test('ADS-001 Sources reports exact spend and costs by entry campaign and marks zero-denominator costs unavailable', async t => {
 const app = await withApp(t)
 const siteId = await app.addSite({timeZone:'America/Los_Angeles', currency:'EUR', paths:[], goals:{signup:'/thanks', download:'/download'}})
 const other = await app.addSite({origin:'https://oak.example'})
 const viewer = await app.invite('viewer@example.test', 'member')
 const dates = 'from=2026-03-09&to=2026-03-11'
 for (const [id, day, campaign, usd] of [
  [siteId, '2026-03-09', 'Juniper Spring', '30.10'],
  [siteId, '2026-03-10', 'Juniper Spring', '30.20'],
  [siteId, '2026-03-11', 'Juniper Spring', '300'],
  [siteId, '2026-03-10', 'No sales', '15.60'],
  [siteId, '2026-03-10', 'No traffic', '9.99'],
  [siteId, '2026-03-10', 'Free campaign', '0'],
  [other, '2026-03-10', 'Juniper Spring', '123.45'],
 ]) {
  const saved = await app.form({operation:'campaign-spend.save', siteId:id, day, campaign, usd}, app.owner)
  assert.equal(saved.status, 303, await saved.text())
 }
 const visit = async (number, start, pages) => {
  for (const [i, [path, campaign]] of pages.entries()) {
   await app.clock(Date.parse(start) + i * 15_000)
   const response = await app.post('/api/vane/collect', app.event(siteId, {path, campaign}), '', {
    origin:'https://fern.example', 'cf-connecting-ip':`192.0.2.${number}`, 'user-agent':'Fixture browser',
   })
   assert.equal(response.status, 202, await response.text())
  }
 }
 await visit(1, '2026-03-09T17:00:00Z', [['/', 'Juniper Spring'], ['/thanks'], ['/thanks', 'No sales'], ['/download']])
 await visit(2, '2026-03-09T18:00:00Z', [['/', 'Juniper Spring']])
 await visit(3, '2026-03-10T18:00:00Z', [['/', 'Juniper Spring']])
 await visit(4, '2026-03-11T00:10:00Z', [['/', 'Juniper Spring']])
 await visit(5, '2026-03-11T00:11:00Z', [['/', 'No sales']])
 await visit(6, '2026-03-11T00:12:00Z', [['/thanks', 'Free campaign']])
 await visit(7, '2026-03-11T00:13:00Z', [['/thanks', 'Unfunded campaign']])
 await visit(8, '2026-03-11T18:00:00Z', [['/thanks', 'Juniper Spring']])

 const summary = (id, cookie, extra = '') => app.request(`/api/vane/summary?siteId=${id}&${dates}${extra}`, {headers:{cookie}})
 const owner = {headers:{cookie:app.owner}}
 const costs = (await (await summary(siteId, app.owner)).json()).campaignCosts
 assert.deepEqual(costs, [
  {campaign:'Juniper Spring', spend:60.3, visits:4, goalConversions:3, costPerVisit:15.08, costPerConversion:20.1},
  {campaign:'No sales', spend:15.6, visits:1, goalConversions:0, costPerVisit:15.6, costPerConversion:null},
  {campaign:'No traffic', spend:9.99, visits:0, goalConversions:0, costPerVisit:null, costPerConversion:null},
  {campaign:'Free campaign', spend:0, visits:1, goalConversions:1, costPerVisit:0, costPerConversion:0},
 ])
 const selectedGoal = (await (await summary(siteId, app.owner, '&goal=signup')).json()).campaignCosts
 assert.deepEqual(selectedGoal[0], {...costs[0], goalConversions:2, costPerConversion:30.15})
 assert.equal((await (await summary(other, app.owner)).json()).campaignCosts[0].spend, 123.45)
 assert.equal(Object.hasOwn(await (await summary(siteId, viewer)).json(), 'campaignCosts'), false)
 assert.equal((await summary(siteId, '')).status, 401)
 assert.equal((await (await summary(siteId, app.owner, '&filter=utm_campaign:is:No%20sales')).json()).campaignCosts, null)

 const url = `/app/sites/${siteId}?section=report&${dates}`
 const page = await (await app.request(url, owner)).text()
 const table = page.match(/<table data-campaign-costs>[\s\S]*?<\/table>/)?.[0]
 assert.ok(table, 'the signed-in Sources report has the acquisition-cost table')
 assert.ok(page.indexOf('id="sources"') < page.indexOf(table))
 assert.match(table, /Juniper Spring<\/th>.*?\$60\.30.*?\$15\.08.*?\$20\.10/)
 assert.match(table, /No sales<\/th>.*?\$15\.60.*?Unavailable/)
 assert.match(table, /No traffic<\/th>.*?\$9\.99.*?Unavailable.*?Unavailable/)
 assert.doesNotMatch(table, /Unfunded campaign|123\.45/)
 assert.doesNotMatch(await (await app.request(url, {headers:{cookie:viewer}})).text(), /data-campaign-costs/)

 const csvUrl = `/api/vane/csv?siteId=${siteId}&table=campaignCosts&${dates}`
 assert.match(await (await app.request(csvUrl, owner)).text(), /Juniper Spring,60\.3,4,3,15\.08,20\.1/)
 assert.equal((await app.request(csvUrl, {headers:{cookie:viewer}})).status, 404)
})

test('ADS-001 All time includes campaign spend before collection starts and on sites without visits', async t => {
 const app = await withApp(t)
 const siteId = await app.addSite()
 const other = await app.addSite({origin:'https://oak.example'})
 const viewer = await app.invite('viewer@example.test', 'member')
 const spendDate = '2026-02-01'
 await app.clock(Date.parse('2026-03-11T18:00:00Z'))
 for (const id of [siteId, other]) {
  const result = await app.form({operation:'campaign-spend.save', siteId:id, day:spendDate, campaign:'Early spend', usd:'12.34'}, app.owner)
  assert.equal(result.status, 303, await result.text())
 }
 assert.equal((await app.collect(app.event(siteId))).status, 202)
 const cost = {campaign:'Early spend', spend:12.34, visits:0, goalConversions:0, costPerVisit:null, costPerConversion:null}
 for (const [id, pageviews] of [[siteId, 1], [other, 0]]) {
  const params = `siteId=${id}&period=all`
  const headers = {cookie:app.owner}
  const summary = await (await app.request(`/api/vane/summary?${params}`, {headers})).json()
  assert.equal(summary.from, spendDate)
  assert.equal(summary.pageviews, pageviews)
  assert.deepEqual(summary.campaignCosts, [cost])
  const csv = await app.request(`/api/vane/csv?${params}&table=campaignCosts`, {headers})
  assert.equal(csv.status, 200, await csv.clone().text())
  assert.match(await csv.text(), /Early spend,12\.34,0,0,,/)
 }
 const summary = await (await app.request(`/api/vane/summary?siteId=${siteId}&period=all`, {headers:{cookie:viewer}})).json()
 assert.equal(summary.from, '2026-03-11')
 assert.equal(Object.hasOwn(summary, 'campaignCosts'), false)
})

test('ADS-001 site transfer and installation history restore preserve every campaign spend field', async t => {
 const source = await withApp(t)
 const siteId = await source.addSite()
 const other = await source.addSite({origin:'https://oak.example'})
 const day = '2026-03-09'
 const campaign = 'Juniper, Spring'
 for (const [id, usd] of [[siteId, '12.34'], [other, '0']]) {
  const saved = await source.form({operation:'campaign-spend.save', siteId:id, day, campaign, usd}, source.owner)
  assert.equal(saved.status, 303, await saved.text())
 }
 const singleSite = await (await source.request(`/api/vane/export?siteId=${siteId}`, {headers:{cookie:source.owner}})).json()
 const history = await source.archive()
 const siteEntry = {site_id:siteId, day, campaign, usd_cents:1234}
 const otherEntry = {site_id:other, day, campaign, usd_cents:0}
 assert.deepEqual(singleSite.payload.tables.vane_campaign_spend, [siteEntry])
 assert.deepEqual(history.payload.tables.vane_campaign_spend.find(row => row.site_id === other), otherEntry)

 const destination = await withApp(t)
 const newer = structuredClone(singleSite)
 newer.payload.tables.vane_future_spend = [siteEntry]
 newer.sha256 = createHash('sha256').update(JSON.stringify(newer.payload)).digest('hex')
 const refused = await destination.post('/api/vane/site-import', {archive:newer}, destination.owner)
 assert.equal(refused.status, 400)
 assert.match(await refused.text(), /unsupported tables: vane_future_spend/)
 const transferred = await destination.post('/api/vane/site-import', {archive:singleSite}, destination.owner)
 assert.equal(transferred.status, 201, await transferred.text())
 assert.deepEqual((await destination.archive()).payload.tables.vane_campaign_spend, [siteEntry])

 const restored = await withApp(t)
 const result = await restored.post('/api/vane/restore', {archive:history}, restored.owner)
 assert.equal(result.status, 200, await result.text())
 assert.deepEqual((await restored.archive()).payload.tables.vane_campaign_spend, history.payload.tables.vane_campaign_spend)
 const page = await restored.request(`/app/sites/${other}?section=settings`, {headers:{cookie:restored.owner}})
 assert.match(await page.text(), /2026-03-09 · Juniper, Spring · \$0\.00/)
})
