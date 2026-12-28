import test from 'node:test'
import { excludedTable } from '@runeditrun/rer/modules/portability/catalogue'
import { installationPolicy } from '../scripts/installer/portability-policy.mjs'
import { businessRing, companyAgent } from './agent-door/business.mjs'
import { assert, browse, createHash, createHmac, installation, withApp } from './vane-helpers.mjs'

const DAY = '2026-11-24'
const RANGE = `from=${DAY}&to=2026-11-25`
const at = (day, time = '12:00') => Date.parse(`${day}T${time}:00Z`)

const configure = (app, siteId, enabled = 'on', cookie = app.owner) =>
 app.form({operation: 'checkout.configure', siteId, enabled}, cookie)

async function enable(app, siteId) {
 const response = await configure(app, siteId)
 assert.equal(response.status, 200)
 assert.match(response.headers.get('cache-control'), /no-store/)
 const page = await response.text()
 const key = page.match(/data-checkout-key>(vane_co_[0-9a-f]{64})</)?.[1]
 assert.ok(Boolean(key), 'only the setup response exposes the signing key')
 assert.ok(page.includes(`data-checkout-endpoint>${app.origin}/api/vane/checkout/${siteId}`))
 return key
}

const path = siteId => `/api/vane/checkout/${siteId}`
function send(app, siteId, key, payload, transmitted = JSON.stringify(payload)) {
 const signed = JSON.stringify(payload)
 const signature = key && 'sha256=' + createHmac('sha256', key).update(signed).digest('hex')
 return app.request(path(siteId), {
  method: 'POST',
  headers: {'content-type': 'application/json', ...(signature ? {'x-vane-signature': signature} : {})},
  body: transmitted,
 })
}

const purchase = (orderId, amountMinor, extra) => ({
 type: 'purchase', orderId, orderDay: DAY, currency: 'USD', amountMinor, ...extra,
})
async function expectStatus(response, status) {
 assert.equal(response.status, status, await response.clone().text())
}

test('CONV-008 a self-hosted checkout reconciles matched, browser-blocked and browser-only orders with refunds and no customer details', async t => {
 const app = await withApp(t)
 const owner = {headers: {cookie: app.owner}}
 const id = await app.addSite({publicReports: ['totals', 'revenue']})
 const other = await app.addSite({name: 'Other shop', origin: 'https://other.example'})
 const settings = `/app/sites/${id}?section=settings`
 await app.clock(at('2026-10-27'))
 await expectStatus(await app.collect(app.event(id)), 202)
 await app.clock(at(DAY, '23:00'))
 const key = await enable(app, id)
 const otherKey = await enable(app, other)
 assert.ok(!(await (await app.request(settings, owner)).text()).includes(key), 'a later settings visit hides the key')
 await expectStatus(await app.form({operation: 'alert.create', siteId: id, metric: 'checkout-divergence'}, app.owner), 303)
 const inventory = async () => (await app.request(`/api/vane/inventory?siteId=${id}`, owner)).json()
 const activeInventory = await inventory()
 assert.ok(activeInventory.policyText.some(text => text.startsWith('Our checkout sends order dates')))
 assert.deepEqual(activeInventory.fields.find(field => field.table === 'vane_checkout_keys').columns, ['site_id', 'sealed_key'])
 assert.ok(!JSON.stringify(activeInventory).includes(key))

 const matched = purchase(crypto.randomUUID(), 7500)
 const blocked = purchase(crypto.randomUUID(), 4500)
 const unconfirmed = purchase(crypto.randomUUID(), 9900)
 const previous = purchase(crypto.randomUUID(), 2000, {orderDay: '2026-11-23'})
 await expectStatus(await send(app, id, key, previous), 202)
 await expectStatus(await send(app, id, key, matched), 202)
 await expectStatus(await send(app, id, null, blocked), 401)
 await expectStatus(await send(app, id, otherKey, blocked), 401)
 await expectStatus(await send(app, id, key, blocked, JSON.stringify(blocked) + ' '), 401)
 await expectStatus(await send(app, id, key, blocked), 202)
 await expectStatus(await send(app, id, key, {...matched, type: 'refund', amountMinor: 2000}), 202)
 await expectStatus(await send(app, id, key, {...matched, type: 'refund', amountMinor: 2000}), 202)
 await expectStatus(await send(app, id, key, matched), 202)
 // Same opaque ID on another site has no access to the first site's browser purchase.
 await expectStatus(await send(app, other, otherKey, matched), 202)

 const receipt = orderId => `<!doctype html><title>Checkout receipt</title>
  <button type="button" onclick='vane("Purchase", {orderId:"${orderId}", revenue:{amount:99,currency:"USD"}})'>Send receipt</button>
  <script src="${app.origin}/vane.js" data-site="${id}"></script>`
 const fixture = {
  'https://fern.example/thanks?utm_source=checkout-email': receipt(matched.orderId),
  'https://fern.example/thanks?utm_source=blocked-email': receipt(blocked.orderId),
  'https://fern.example/thanks?utm_source=browser-email': receipt(unconfirmed.orderId),
 }
 const {context} = await browse(t, app, fixture)
 const checkout = await context.newPage()
 const visit = async (source, block = false) => {
  const pageview = checkout.waitForResponse(r => new URL(r.url()).pathname === '/api/vane/collect' && r.status() === 202)
  await checkout.goto(`https://fern.example/thanks?utm_source=${source}-email`)
  await (await pageview).finished()
  if (block) {
   // The browser executes the receipt code, but the custom event never reaches Vane.
   await checkout.route('**/api/vane/custom', route => route.abort(), {times: 1})
   const dropped = checkout.waitForEvent('requestfailed', r => r.url().endsWith('/api/vane/custom'))
   await checkout.getByRole('button', {name: 'Send receipt'}).click()
   await dropped
   return
  }
  const sent = checkout.waitForResponse(r => new URL(r.url()).pathname === '/api/vane/custom')
  await checkout.getByRole('button', {name: 'Send receipt'}).click()
  assert.equal((await sent).status(), 202)
 }
 await visit('blocked', true)
 await app.clock(at(DAY, '23:40'))
 await visit('browser')
 // Duplicate browser sends with fresh event IDs still represent one order.
 const repeat = checkout.waitForResponse(r => new URL(r.url()).pathname === '/api/vane/custom')
 await checkout.getByRole('button', {name: 'Send receipt'}).click()
 assert.equal((await repeat).status(), 202)
 await app.clock(at('2026-11-25', '00:01'))
 await visit('checkout')

 async function summary(siteId = id, query = '') {
  const response = await app.request(`/api/vane/summary?siteId=${siteId}&${RANGE}${query}`, owner)
  await expectStatus(response, 200)
  return (await response.json()).checkoutOrders
 }
 const report = await summary()
 assert.deepEqual(report.totals, {browserReported: 2, confirmed: 1, unconfirmed: 1, serverOnly: 1})
 assert.deepEqual(report.revenue, [{currency: 'USD', gross: 120, refunds: 20, net: 100}])
 assert.deepEqual(report.sources, [{source: 'checkout-email', currency: 'USD', orders: 1, net: 55}])
 assert.deepEqual(report.previous.revenue, [{currency: 'USD', gross: 20, refunds: 0, net: 20}])
 assert.deepEqual((await summary(other)).totals, {browserReported: 0, confirmed: 0, unconfirmed: 0, serverOnly: 1})
 assert.deepEqual((await summary(id, '&filter=source:is:blocked-email')).totals, {
  browserReported: 0, confirmed: 0, unconfirmed: 0, serverOnly: 0,
 })

 await context.addCookies(app.owner.split('; ').map(pair => {
  const [name, ...value] = pair.split('=')
  return {name, value: value.join('='), url: app.origin}
 }))
 const dashboard = await context.newPage()
 await dashboard.goto(`${app.origin}/app/sites/${id}?section=report&${RANGE}`)
 assert.ok(await dashboard.getByRole('heading', {name: 'Confirmed orders and refunds'}).isVisible())
 assert.deepEqual(await dashboard.locator('[data-checkout-counts] thead th').allTextContents(),
  ['Period', 'Browser-reported', 'Confirmed', 'Unconfirmed', 'Server-only'])
 assert.deepEqual(await dashboard.locator('[data-checkout-counts] tbody tr').first().locator('td').allTextContents(), ['2', '1', '1', '1'])
 assert.deepEqual(await dashboard.locator('[data-checkout-counts] tbody tr').nth(1).locator('td').allTextContents(), ['0', '0', '0', '1'])
 assert.deepEqual(await dashboard.locator('[data-checkout-revenue] td').allTextContents(), ['$120.00', '$20.00', '$100.00', '$20.00', '+$80.00 (+400.0%)'])
 const csvLink = await dashboard.locator('[data-csv="checkoutRevenue"]').getAttribute('href')
 const csv = await app.request(csvLink, owner)
 await expectStatus(csv, 200)
 assert.equal(await csv.text(), 'currency,gross,refunds,net,previousGross,previousRefunds,previousNet\r\nUSD,120,20,100,20,0,20\r\n')
 await dashboard.setViewportSize({width: 390, height: 844})
 assert.equal(await dashboard.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)
 const publicPage = await app.request(`/stats/${id}?${RANGE}`)
 await expectStatus(publicPage, 200)
 assert.ok(!(await publicPage.text()).includes('data-checkout-counts'), 'public revenue reports do not expose checkout reconciliation')

 await app.clock(at('2026-11-25', '08:55'))
 await app.scheduled()
 const alerts = () => app.sentMail.filter(mail => /browser and checkout orders diverge/.test(mail.subject))
 assert.equal(alerts().length, 0)
 await app.clock(at('2026-11-25', '09:00'))
 await app.scheduled()
 await app.scheduled()
 assert.equal(alerts().length, 1)
 assert.match(alerts()[0].text, /2 unmatched checkout orders.*2 browser-reported, 1 matched, 1 unconfirmed and 1 server-only/)
 assert.match(alerts()[0].text, /What moved against the same window a week before/)

 const customer = 'checkout-privacy-marker@example.test'
 const privatePayload = purchase(crypto.randomUUID(), 5000, {customer: {email: customer}})
 await expectStatus(await send(app, id, key, privatePayload), 400)
 await expectStatus(await send(app, id, key, purchase(customer, 5000)), 400)
 await expectStatus(await send(app, id, key, {...matched, orderDay: [DAY]}), 400)
 await expectStatus(await send(app, id, key, {...matched, amountMinor: 7.5}), 400)
 const dump = await app.dump()
 assert.equal(dump.vane_checkout_orders.length, 4)
 for (const value of [customer, key, otherKey, matched.orderId, blocked.orderId, unconfirmed.orderId, previous.orderId])
  assert.equal(JSON.stringify(dump).includes(value), false, 'only allowlisted order fields and digests are stored')
 assert.equal(new Set(dump.vane_checkout_orders.filter(o => o.gross_minor === 7500).map(o => o.order_key)).size, 2)
})

test('CONV-008 authorizes checkout settings and keeps cumulative refunds idempotent through retries, rotation and erasure', async t => {
 const app = await withApp(t)
 const owner = {headers: {cookie: app.owner}}
 const id = await app.addSite()
 await app.clock(at(DAY))
 const edit = {operation: 'checkout.configure', siteId: id, enabled: 'on'}
 await expectStatus(await app.form(edit, ''), 401)
 const admin = await app.invite('checkout-admin@example.test', 'admin')
 await expectStatus(await app.form(edit, admin), 403)
 const order = purchase(crypto.randomUUID(), 1050, {currency: 'JPY'})
 await expectStatus(await send(app, id, 'unregistered', order), 401)
 const key = await enable(app, id)
 const refund = amountMinor => ({...order, type: 'refund', amountMinor})
 await expectStatus(await send(app, id, key, refund(150)), 202)
 await expectStatus(await send(app, id, key, refund(50)), 202)
 const summary = async () => (await (await app.request(`/api/vane/summary?siteId=${id}&${RANGE}`, owner)).json()).checkoutOrders
 assert.deepEqual((await summary()).revenue, [], 'a refund alone does not confirm a purchase')
 await expectStatus(await send(app, id, key, order), 202)
 await expectStatus(await send(app, id, key, refund(250)), 202)
 await expectStatus(await send(app, id, key, refund(150)), 202)
 await expectStatus(await send(app, id, key, refund(1100)), 409)
 await expectStatus(await send(app, id, key, {...order, amountMinor: 2000}), 409)
 await expectStatus(await send(app, id, key, {...order, currency: 'USD'}), 409)
 await expectStatus(await send(app, id, key, {...order, orderDay: '2026-11-23'}), 409)
 assert.deepEqual((await summary()).revenue, [{currency: 'JPY', gross: 1050, refunds: 250, net: 800}])

 const archive = await app.archive()
 assert.equal(archive.payload.tables.vane_checkout_orders.length, 1)
 assert.equal(Object.hasOwn(archive.payload.tables, 'vane_checkout_keys'), false)

 const rotated = await enable(app, id)
 await expectStatus(await send(app, id, key, order), 401)
 await expectStatus(await send(app, id, rotated, order), 202)
 await expectStatus(await configure(app, id, 'off'), 200)
 await expectStatus(await send(app, id, rotated, order), 401)
 assert.equal((await summary()).totals.serverOnly, 1, 'disabling the door retains recorded orders')

 const active = await enable(app, id)
 await app.clock(at('2027-03-01'))
 await expectStatus(await app.form({operation: 'history.retention', siteId: id}, app.owner), 303)
 assert.deepEqual((await summary()).revenue, [])
 await expectStatus(await send(app, id, active, order), 409)
 assert.equal((await app.dump()).vane_checkout_orders.length, 0)
})

test('CONV-008 archives and site transfers preserve matches and refunds, and site-local erasure blocks replays', async t => {
 assert.equal(excludedTable('vane_checkout_keys', installationPolicy), true, 'RER installation archives omit signing credentials')
 assert.equal(excludedTable('vane_checkout_orders', installationPolicy), false, 'RER installation archives retain orders')
 const app = await withApp(t), restored = await withApp(t), transferred = await withApp(t)
 const id = await app.addSite({timeZone: 'Pacific/Kiritimati'})
 // At 13:00 UTC the site's calendar is already one day ahead.
 const time = at(DAY, '13:00'), orderDay = '2026-11-25'
 await app.clock(time)
 const key = await enable(app, id)
 const order = purchase(crypto.randomUUID(), 7500, {orderDay})
 await expectStatus(await send(app, id, key, order), 202)
 await expectStatus(await send(app, id, key, {...order, type: 'refund', amountMinor: 2000}), 202)
 const page = app.event(id)
 await expectStatus(await app.collect(page), 202)
 await expectStatus(await app.post('/api/vane/custom', {
  id: crypto.randomUUID(), siteId: id, page: page.id, name: 'Purchase', orderId: order.orderId, consent: 'not-required',
 }, '', {origin: 'https://fern.example'}), 202)

 const archive = await app.archive(), headers = {cookie: app.owner}
 const siteExport = await app.request(`/api/vane/export?siteId=${id}`, {headers})
 await expectStatus(siteExport, 200)
 const siteArchive = await siteExport.json()
 const unsupported = structuredClone(siteArchive)
 unsupported.payload.tables.vane_future_outcomes = [{site_id: id}]
 unsupported.sha256 = createHash('sha256').update(JSON.stringify(unsupported.payload)).digest('hex')
 await expectStatus(await transferred.post('/api/vane/site-import', {archive: unsupported}, transferred.owner), 400)
 await expectStatus(await restored.post('/api/vane/restore', {archive}, restored.owner), 200)
 await expectStatus(await transferred.post('/api/vane/site-import', {archive: siteArchive}, transferred.owner), 201)
 for (const destination of [restored, transferred]) {
  await destination.clock(time)
  const copied = await destination.archive()
  for (const table of ['vane_checkout_orders', 'vane_custom_events'])
   assert.deepEqual(copied.payload.tables[table], archive.payload.tables[table])
  await expectStatus(await send(destination, id, key, order), 401)
  const report = await destination.request(`/api/vane/summary?siteId=${id}&from=${orderDay}&to=2026-11-26`, {headers: {cookie: destination.owner}})
  await expectStatus(report, 200)
  const {checkoutOrders} = await report.json()
  assert.deepEqual(checkoutOrders.totals, {browserReported: 1, confirmed: 1, unconfirmed: 0, serverOnly: 0})
  assert.deepEqual(checkoutOrders.revenue, [{currency: 'USD', gross: 75, refunds: 20, net: 55}])
 }

 const proposal = await app.post('/api/vane/commands', {command: 'history.erase', input: {siteId: id}}, app.owner)
 await expectStatus(proposal, 201)
 await expectStatus(await app.form({operation: 'proposal.approve', id: (await proposal.json()).id}, app.owner), 303)
 await expectStatus(await send(app, id, key, order), 409)
 await expectStatus(await send(app, id, key, {...order, type: 'refund', amountMinor: 2000}), 409)
 const erased = await app.archive()
 assert.deepEqual(erased.payload.tables.vane_checkout_orders, [])
 assert.deepEqual(erased.payload.tables.vane_custom_events, [])
 await app.clock(time + 86400000)
 await expectStatus(await send(app, id, key, purchase(crypto.randomUUID(), 2500, {orderDay: '2026-11-26'})), 202)
})

test('vane.stats.query compares original-currency checkout amounts and visits at entry, independent of browser estimates', async t => {
 const ring = await businessRing(), app = await installation({vars: ring.vars})
 t.after(() => app.close())
 await app.clock(at(DAY, '07:50'))
 const id = await app.addSite({paths: [], goals: {}, timeZone: 'America/Los_Angeles', consent: 'required', signalCounter:true, rates: ['JPY 0.01 from 2026-11-01']})
 const other = await app.addSite({name: 'Other shop', origin: 'https://other.example'})
 const viewer = 'viewer@example.test'
 assert.equal((await app.form({operation:'team.invite', email:viewer, role:'viewer', scope:'selected', ['site_'+id]:'on'}, app.owner)).status, 303)
 await app.accept(viewer)
 const owner = await companyAgent(app, ring, {team:[viewer]}), call = owner.as(viewer)
 const args = {site_id:id, from:DAY, to:'2026-11-25', metrics:['visits','purchase_value']}
 const query = extra => call('vane.stats.query', {...args, ...extra})
 const empty = await query()
 assert.deepEqual([empty.status, empty.results.visits, empty.results.purchase_value], ['no_source', null, null])
 const key = await enable(app, id), otherKey = await enable(app, other)
 const load = async (day, time, path, campaign) => {
  await app.clock(at(day, time))
  const event = app.event(id, {path, campaign, consent:'granted'})
  await expectStatus(await app.collect(event), 202)
  return event.id
 }
 const receipt = async (page, data, status = 202) => expectStatus(await app.post('/api/vane/custom',
  {siteId:id, page, id:crypto.randomUUID(), name:'Purchase', consent:'granted', ...data}, '', {origin:'https://fern.example'}), status)
 const paid = purchase(crypto.randomUUID(), 7501)
 const yen = purchase(crypto.randomUUID(), 600, {currency:'JPY'})
 const free = purchase(crypto.randomUUID(), 0)
 const late = purchase(crypto.randomUUID(), 500, {currency:'CAD'})
 const blocked = purchase(crypto.randomUUID(), 1200)
 const refund = {...paid, type:'refund', amountMinor:2000}
 const usd = amount => ({revenue:{currency:'USD', amount}})
 const before = await load(DAY, '07:59', '/before', 'early')
 await receipt(before, usd(111))
 await load(DAY, '08:00', '/offer', 'winter')
 const page = await load(DAY, '08:04', '/receipt', 'internal')
 const origin = 'https://fern.example'
 for (const header of ['sec-gpc','dnt']) {
  await expectStatus(await app.post('/api/vane/collect', app.event(id,{consent:'granted'}), '', {origin,[header]:'1'}), 403)
  await expectStatus(await app.request('/api/vane/signal/'+id, {method:'POST',headers:{origin},body:''}), 202)
 }
 await receipt(page, {...usd(123), consent:'not-required'}, 403)
 await receipt(page, {name:'Signup', ...usd(456)})
 const duplicate = {id:crypto.randomUUID(), orderId:paid.orderId, ...usd(99), props:{plan:'hidden'}}
 await receipt(page, duplicate)
 await receipt(page, duplicate, 200)
 await receipt(page, {orderId:yen.orderId})
 const unknown = await load(DAY, '10:00', '/guide', 'winter')
 await receipt(unknown, {orderId:paid.orderId, ...usd(99)})
 await receipt(unknown, {})
 await receipt(unknown, {items:[{sku:'hidden',name:'hidden',price:321}], currency:'USD'})
 const browser = {orderId:crypto.randomUUID(), revenue:{currency:'EUR',amount:1.23}}
 await receipt(unknown, browser)
 await receipt(unknown, browser)
 await load(DAY, '12:00', '/order/123456789', crypto.randomUUID())
 const zero = await load('2026-11-25', '07:59', '/offer', 'spring')
 await receipt(zero, {orderId:free.orderId})
 const after = await load('2026-11-25', '08:00', '/after', 'return')
 await receipt(after, {orderId:late.orderId})
 await receipt(after, usd(222))
 const pending = purchase(crypto.randomUUID(), 500, {type:'refund'})
 for (const event of [paid, paid, refund, refund, yen, free, late, blocked, pending])
  await expectStatus(await send(app, id, key, event), 202)
 await expectStatus(await send(app, other, otherKey, {...paid, amountMinor:88888}), 202)
 assert.equal((await app.form({operation:'tracking-outage.record',siteId:id,start:DAY+'T11:00',end:DAY+'T11:10'},app.owner)).status,303)

 const report = await query({dimension:'utm_campaign'})
 assert.equal(report.time_zone, 'America/Los_Angeles')
 assert.equal(report.status, 'partial')
 for (const code of ['unconfirmed','consent_required','privacy_signals','tracking_outage','visit_unlinked','receipt_outside_window','refund_without_payment'])
  assert.ok(report.reasons.includes(code), code)
 assert.deepEqual(report.results.purchase_value, [
  {currency:'CAD',orders:1,gross:5,refunds:0,net:5},
  {currency:'JPY',orders:1,gross:600,refunds:0,net:600},
  {currency:'USD',orders:3,gross:87.01,refunds:20,net:67.01},
 ])
 assert.deepEqual(report.unattributed.purchase_value, [{currency:'USD',orders:1,gross:12,refunds:0,net:12}])
 assert.deepEqual([report.results.visits,report.results.confirmed,report.results.server_only], [4,4,1])
 const byCampaign = Object.fromEntries(report.breakdown.map(row => [row.value,row]))
 assert.deepEqual(Object.keys(byCampaign).sort(), ['null','return','spring','winter'])
 assert.deepEqual([byCampaign.null.visits,byCampaign.null.purchase_value], [1,null])
 const redacted = await query({dimension:'entry_page', filters:['entry:is:/order/:number']})
 assert.deepEqual([redacted.status,redacted.results.visits,redacted.breakdown[0].value], ['no_source',1,'/order/:number'])
 assert.deepEqual(byCampaign.winter.purchase_value, [
  {currency:'JPY',orders:1,gross:600,refunds:0,net:600},
  {currency:'USD',orders:1,gross:75.01,refunds:20,net:55.01},
 ])
 assert.deepEqual([byCampaign.winter.visits,byCampaign.spring.visits,byCampaign.spring.purchase_value[0].net], [2,1,0])
 assert.deepEqual([byCampaign.return.visits,byCampaign.return.outside_window,byCampaign.return.purchase_value[0].net], [0,1,5])
 const pages = await query({dimension:'entry_page', filters:['utm_campaign:is:winter']})
 assert.equal(pages.results.visits, 2)
 assert.deepEqual(pages.results.purchase_value, byCampaign.winter.purchase_value)
 assert.equal(pages.unattributed, undefined)
 const guide = pages.breakdown.find(row => row.value === '/guide')
 assert.deepEqual([guide.visits,guide.purchase_value,guide.unconfirmed,guide.missing_value,guide.with_items], [1,null,3,1,1])
 assert.deepEqual(guide.unconfirmed_value, [{currency:'EUR',orders:1,amount:1.23}])
 assert.deepEqual(pages.breakdown.find(row => row.value === '/offer').purchase_value, byCampaign.winter.purchase_value)
 const text = JSON.stringify([report,pages,redacted])
 for (const privateValue of [key, paid.orderId, duplicate.id, page, other, '123456789', 'hidden', 'order_key', 'visitor', 'page_id', 'revenue_micros'])
  assert.ok(!text.includes(privateValue), 'only aggregate evidence leaves the door')
 const denied = await query({site_id:other})
 assert.equal((await query({site_id:other, dimension:'utm_content', filters:['utm_content:is:hero']})).error, 'forbidden')
 assert.deepEqual([denied.isError,denied.error], [true,'forbidden'])
 assert.doesNotMatch(JSON.stringify(denied), /purchase_value|88888/)
 for (const extra of [{goal:'signup'}, {dimension:'page'}, {compare:'previous'}, {metrics:['purchase_value','visitors']},
  {from:'2026-02-30'}, {filters:['entry:is:/offer?secret']}, {filters:['prop.plan:is:hidden']}])
  assert.ok((await query(extra)).isError)
})

test('checkout and vane.stats.query keep the first browser campaign across midnight and refund retries', async t => {
 const ring = await businessRing(), app = await installation({vars: ring.vars})
 t.after(() => app.close())
 const next = '2026-11-25', end = '2026-11-26'
 await app.clock(at(next, '07:59'))
 const id = await app.addSite({timeZone:'America/Los_Angeles'})
 const call = await companyAgent(app, ring), key = await enable(app, id)
 const paid = purchase(crypto.randomUUID(), 10001), browserOnly = crypto.randomUUID()
 const deliver = event => send(app, id, key, event).then(response => expectStatus(response, 202))
 const refund = amountMinor => deliver({...paid, type:'refund', amountMinor})
 const url = campaign => `https://fern.example/thanks?utm_source=search&utm_medium=cpc&utm_campaign=${campaign}&utm_content=link-${campaign}`
 const html = `<script src="${app.origin}/vane.js" data-site="${id}"></script>`
 const {context} = await browse(t, app, {[url('early')]:html, [url('paid')]:html, [url('later')]:html})
 const page = await context.newPage()
 async function visit(campaign, orders) {
  const load = page.waitForResponse(r => r.url().endsWith('/api/vane/collect'))
  await page.goto(url(campaign))
  assert.equal((await load).status(), 202)
  for (const order of orders) {
   const sent = page.waitForResponse(r => r.url().endsWith('/api/vane/custom'))
   await page.evaluate(orderId => vane('Purchase', {orderId, revenue:{amount:88, currency:'USD'}}), order)
   assert.equal((await sent).status(), 202)
  }
 }
 await visit('early', [browserOnly])
 await refund(2000)
 await app.clock(at(next, '08:00'))
 await visit('paid', [paid.orderId, browserOnly])
 await deliver(paid)
 await deliver(purchase(crypto.randomUUID(), 2300))
 await app.clock(at(next, '10:00'))
 await visit('later', [paid.orderId, browserOnly])
 for (const amount of [3500, 3500, 2500]) await refund(amount)
 await app.clock(at(end, '09:00'))

 async function reconcile(from, to, tag, dimension = 'utm_campaign') {
  const filters = tag ? [dimension + ':is:' + tag] : []
  const stats = await call('vane.stats.query', {site_id:id, from, to, filters, metrics:['visits','purchase_value'], dimension})
  const params = new URLSearchParams({siteId:id, from, to})
  for (const filter of filters) params.append('filter', filter)
  const response = await app.request('/api/vane/summary?' + params, {headers:{cookie:app.owner}})
  await expectStatus(response, 200)
  const {checkoutOrders, visits} = await response.json()
  assert.equal(visits, stats.results.visits)
  const {confirmed, unconfirmed, server_only, purchase_value} = stats.results
  assert.deepEqual(checkoutOrders.totals, {browserReported:confirmed + unconfirmed, confirmed, unconfirmed, serverOnly:server_only})
  assert.deepEqual(checkoutOrders.revenue, (purchase_value ?? []).map(({currency,gross,refunds,net}) => ({currency,gross,refunds,net})))
  return stats
 }
 const day = await reconcile(DAY, next)
 assert.deepEqual(day.results.purchase_value, [{currency:'USD', orders:2, gross:123.01, refunds:35, net:88.01}])
 assert.equal(day.unattributed.purchase_value[0].net, 23)
 assert.deepEqual(day.results.unconfirmed_value, [{currency:'USD', orders:1, amount:88}])
 assert.ok(day.reasons.includes('receipt_outside_window'))
 assert.equal((await reconcile(next, end)).results.unconfirmed, 0)
 const first = await reconcile(DAY, next, 'paid')
 assert.deepEqual([first.results.visits, first.results.outside_window, first.results.purchase_value[0].net], [0, 1, 65.01])
 const byContent = await reconcile(DAY, next, 'link-paid', 'utm_content')
 assert.deepEqual(byContent.results, first.results)
 assert.deepEqual(byContent.breakdown, [{value:'link-paid', ...first.results}])
 const later = await reconcile(DAY, end, 'later')
 assert.deepEqual([later.results.visits, later.results.purchase_value, later.results.unconfirmed], [1, null, 0])
 assert.deepEqual((await reconcile(DAY, end, 'link-later', 'utm_content')).results, later.results)
})

test('vane.stats.query reconciles two entry creatives with later refunds, missing labels and unlinked payments', async t => {
 const ring = await businessRing(), app = await installation({vars: ring.vars})
 t.after(() => app.close())
 const next = '2026-11-25', end = '2026-11-26'
 await app.clock(at(DAY, '08:00'))
 const site_id = await app.addSite({paths:[], timeZone:'America/Los_Angeles', consent:'required'})
 const call = await companyAgent(app, ring), key = await enable(app, site_id)
 const range = {site_id, from:DAY, to:next, metrics:['visits','purchase_value']}
 const query = extra => call('vane.stats.query', {...range, dimension:'utm_content', ...extra})
 const winter = 'utm_campaign:is:winter'
 const creative = content => query({filters:[winter, 'utm_content:is:' + content]})
 const empty = await creative('hero')
 assert.deepEqual([empty.status, empty.results.visits, empty.results.purchase_value, empty.breakdown], ['no_source', null, null, []])

 const load = async (day, time, content, campaign = 'winter', path = '/offer') => {
  await app.clock(at(day, time))
  const event = app.event(site_id, {path, campaign, utm:{content}, consent:'granted'})
  await expectStatus(await app.collect(event), 202)
  return event.id
 }
 const receipt = (page, order) => app.post('/api/vane/custom', {siteId:site_id, page, id:crypto.randomUUID(),
  name:'Purchase', consent:'granted', orderId:order.orderId, revenue:{amount:99, currency:'USD'}},
  '', {origin:'https://fern.example'}).then(response => expectStatus(response, 202))
 const deliver = order => send(app, site_id, key, order).then(response => expectStatus(response, 202))
 const hero = purchase(crypto.randomUUID(), 8000), tile = purchase(crypto.randomUUID(), 4500)
 const missing = purchase(crypto.randomUUID(), 700), blocked = purchase(crypto.randomUUID(), 1200)
 const yen = purchase(crypto.randomUUID(), 600, {currency:'JPY'})
 await load(DAY, '09:00', 'hero')
 const thanks = await load(DAY, '09:02', 'internal', 'checkout', '/thanks')
 await receipt(thanks, hero)
 await receipt(thanks, yen)
 const second = await load(DAY, '11:00', 'tile')
 await receipt(second, tile)
 await receipt(second, hero)
 await receipt(second, {orderId:crypto.randomUUID()})
 await receipt(await load(DAY, '14:00'), missing)
 const privateTag = 'order/abcdef12-aaaa-bbbb-cccc-abcdefabcdef'
 await load(DAY, '15:00', privateTag)
 for (const order of [hero, tile, missing, blocked, yen]) await deliver(order)
 await receipt(await load(next, '08:01', 'tile', 'spring'), hero)
 await app.clock(at(end))
 await deliver({...hero, type:'refund', amountMinor:2000})

 const all = await query(), campaign = await query({filters:[winter]})
 assert.equal(all.dimension, 'utm_content')
 assert.equal(all.status, 'partial')
 assert.ok(all.reasons.includes('consent_required'))
 assert.deepEqual(all.results, (await query({dimension:'utm_campaign'})).results)
 assert.deepEqual(all.breakdown, campaign.breakdown)
 assert.deepEqual(new Set(all.breakdown.map(row => row.value)), new Set(['hero', 'tile', null]))
 assert.ok(!JSON.stringify(all).includes(privateTag))
 const a = await creative('hero'), b = await creative('tile')
 const exact = await query({dimension:'entry_page', filters:['utm_content:is:hero']})
 assert.deepEqual(exact.breakdown, [{value:'/offer', ...a.results}])
 assert.equal((await creative('Hero')).results.visits, 0)
 for (const [value, filtered] of [['hero',a], ['tile',b]]) {
  assert.deepEqual(filtered.filters, [winter, 'utm_content:is:' + value])
  assert.equal(filtered.unattributed, undefined)
  assert.deepEqual(filtered.breakdown, [{value, ...filtered.results}])
  assert.deepEqual(filtered.breakdown[0], all.breakdown.find(row => row.value === value))
 }
 assert.deepEqual([a.results.visits, a.results.confirmed, a.results.unconfirmed], [1,2,0])
 assert.deepEqual(a.results.purchase_value, [
  {currency:'JPY',orders:1,gross:600,refunds:0,net:600},
  {currency:'USD',orders:1,gross:80,refunds:20,net:60},
 ])
 assert.deepEqual([b.results.visits, b.results.confirmed, b.results.unconfirmed], [1,1,1])
 assert.deepEqual(b.results.purchase_value, [{currency:'USD',orders:1,gross:45,refunds:0,net:45}])
 assert.deepEqual(b.results.unconfirmed_value, [{currency:'USD',orders:1,amount:99}])
 const unlabeled = all.breakdown.find(row => row.value === null)
 assert.deepEqual([unlabeled.visits, unlabeled.confirmed, unlabeled.purchase_value[0].net], [2,1,7])
 assert.deepEqual([all.unattributed.server_only, all.unattributed.purchase_value[0].net], [1,12])
 const parts = [a.results, b.results, unlabeled, all.unattributed]
 for (const count of ['visits','confirmed','server_only','unconfirmed'])
  assert.equal(parts.reduce((n, part) => n + part[count], 0), all.results[count])
 for (const total of all.results.purchase_value) {
  const rows = parts.flatMap(part => part.purchase_value).filter(row => row.currency === total.currency)
  for (const field of ['orders','gross','refunds','net'])
   assert.equal(rows.reduce((sum, row) => sum + row[field], 0), total[field])
 }
 const rest = await query({filters:['utm_content:is_not:hero','utm_content:is_not:tile']})
 assert.deepEqual(rest.breakdown, [unlabeled])
 assert.equal(rest.unattributed, undefined)
 const replay = await query({from:next, to:end, filters:['utm_content:is:tile']})
 assert.deepEqual([replay.results.visits, replay.results.purchase_value, replay.results.unconfirmed], [1,null,0])
 for (const filter of ['utm_content:is:'+privateTag, 'utm_content:is:user@example.test', 'utm_content:contains:her', 'utm_content:is:'])
  assert.equal((await query({filters:[filter]})).error, 'filter')

 const proposal = await app.post('/api/vane/commands', {command:'history.erase', input:{siteId:site_id}}, app.owner)
 await expectStatus(proposal, 201)
 await expectStatus(await app.form({operation:'proposal.approve', id:(await proposal.json()).id}, app.owner), 303)
 const erased = await query()
 assert.ok(erased.reasons.includes('history_erased'))
 assert.deepEqual([erased.results.visits, erased.results.purchase_value, erased.breakdown, erased.unattributed], [null,null,[],undefined])
})

test('subscription renewals are credited to the first order campaign with their refunds, or say why not', async t => {
 const ring = await businessRing(), app = await installation({vars: ring.vars})
 t.after(() => app.close())
 await app.clock(at('2026-09-01'))
 const id = await app.addSite({paths:[], timeZone:'UTC', retentionDays:90})
 const call = await companyAgent(app, ring), key = await enable(app, id)
 const deliver = async (order, status = 202) => {
  const response = await send(app, id, key, order)
  await expectStatus(response, status)
  return response.json()
 }
 const subscribe = async (day, campaign, seen = true) => {
  await app.clock(at(day))
  const page = app.event(id, {campaign, path:'/offer'}), order = purchase(crypto.randomUUID(), 2000, {orderDay:day})
  await expectStatus(await app.collect(page), 202)
  if (seen) await expectStatus(await app.post('/api/vane/custom', {siteId:id, page:page.id, id:crypto.randomUUID(), name:'Purchase', orderId:order.orderId, consent:'not-required'}, '', {origin:'https://fern.example'}), 202)
  await deliver(order)
  return order.orderId
 }
 const renew = (day, renewalOf, extra) => purchase(crypto.randomUUID(), 2000, {orderDay:day, ...(renewalOf && {renewalOf}), ...extra})
 const early = await subscribe('2026-09-02', 'early')
 const stays = await subscribe('2026-10-20', 'stays'), blocked = await subscribe('2026-10-21', 'blocked', false)
 await subscribe('2026-10-22', 'leaves')
 await app.clock(at('2026-11-20'))
 const first = renew('2026-11-20', stays)
 // A refund can arrive before its renewal, and neither needs a browser event.
 await deliver({...first, type:'refund', amountMinor:500, renewalOf:undefined})
 assert.deepEqual(await deliver(first), {accepted:true, renewal:{matched:true}})
 await deliver(first)
 await deliver({...first, renewalOf:undefined})
 await deliver({...first, renewalOf:blocked}, 409)
 await deliver({...first, renewalOf:first.orderId}, 400)
 await deliver({...first, customerId:'cus_synthetic'}, 400)
 assert.equal((await deliver(renew('2026-11-20', blocked))).renewal.reason, 'original_without_receipt')
 const unknown = crypto.randomUUID()
 assert.equal((await deliver(renew('2026-11-20', unknown))).renewal.reason, 'original_unknown')
 assert.equal((await deliver(renew('2026-11-20', early))).renewal.matched, true)
 // An older sender recorded this one without a link. Naming the previous renewal still finds the first order.
 const second = renew('2026-11-24')
 await app.clock(at(DAY))
 assert.deepEqual(await deliver(second), {accepted:true})
 assert.equal((await deliver({...second, renewalOf:first.orderId})).renewal.matched, true)

 const read = (extra, from = '2026-11-01') => call('vane.stats.query', {site_id:id, from, to:'2026-11-25', metrics:['visits','purchase_value'], ...extra})
 const usd = (orders, refunds = 0) => [{currency:'USD', orders, gross:orders * 20, refunds, net:orders * 20 - refunds}]
 const report = await read({dimension:'utm_campaign'})
 const row = campaign => report.breakdown.find(r => r.value === campaign)
 assert.deepEqual([row('stays').renewals, row('stays').renewed_orders, row('stays').first_value, row('stays').renewal_value], [2, 1, null, usd(2, 5)])
 assert.equal(row('leaves'), undefined)
 assert.deepEqual([report.results.renewals, report.results.confirmed, report.results.server_only, report.results.outside_window], [5, 0, 0, 0])
 assert.deepEqual(report.renewals_unattributed.map(r => [r.reason, r.renewals]).sort(), [['original_unknown',1], ['original_without_receipt',1]])
 assert.ok(report.reasons.includes('renewal_unattributed'))
 const all = await read({dimension:'utm_campaign'}, '2026-10-01'), both = all.breakdown.find(r => r.value === 'stays')
 assert.deepEqual([both.first_value, both.renewal_value, both.purchase_value, both.confirmed], [usd(1), usd(2, 5), usd(3, 5), 1])
 assert.equal([...all.breakdown, all.unattributed].reduce((n, part) => n + (part.purchase_value?.[0].net ?? 0), 0), all.results.purchase_value[0].net)
 const only = await read({filters:['utm_campaign:is:stays']})
 assert.deepEqual([only.results.renewal_value, only.renewals_unattributed], [usd(2, 5), undefined])

 const summary = async (filter = '') => (await (await app.request(`/api/vane/summary?siteId=${id}&from=2026-11-01&to=2026-11-25${filter}`, {headers:{cookie:app.owner}})).json()).checkoutOrders
 const dashboard = await summary()
 assert.deepEqual(dashboard.totals, {browserReported:0, confirmed:0, unconfirmed:0, serverOnly:0}, 'a renewal is no divergence')
 assert.deepEqual([dashboard.revenue, dashboard.renewals.orders, dashboard.renewals.uncredited], [[{currency:'USD', gross:100, refunds:5, net:95}], 5, 2])
 assert.deepEqual((await summary('&filter=utm_campaign:is:stays')).renewals.sources, [{source:'search.example', currency:'USD', renewals:2, net:35}])
 const view = await (await app.request(`/app/sites/${id}?section=report&from=2026-11-01&to=2026-11-25`, {headers:{cookie:app.owner}})).text()
 assert.match(view, /data-checkout-renewals.*Not credited/s)

 // Past the limit the first order earns no credit, whether or not retention has been applied yet.
 await app.clock(at('2026-12-10'))
 const late = async () => (await read({dimension:'utm_campaign'})).renewals_unattributed.map(r => [r.reason, r.renewals]).sort()
 assert.deepEqual(await late(), [['original_outside_retention',1], ['original_unknown',1], ['original_without_receipt',1]])
 await expectStatus(await app.form({operation:'history.retention', siteId:id}, app.owner), 303)
 assert.deepEqual(await late(), [['original_unknown_or_erased',2], ['original_without_receipt',1]])
 const stored = JSON.stringify(await app.dump())
 for (const value of [stays, blocked, unknown, first.orderId, 'cus_synthetic']) assert.ok(!stored.includes(value), 'only digests are stored')
})

async function receiptFor(app, siteId, origin, order, campaign, extra = {}) {
 const page = app.event(siteId, {campaign, ...extra})
 await expectStatus(await app.collect(page, origin), 202)
 await expectStatus(await app.post('/api/vane/custom', {
  id:crypto.randomUUID(), siteId, page:page.id, name:'Purchase', orderId:order.orderId, consent:page.consent,
 }, '', {origin}), 202)
}

async function proposeRetention(app, siteId, retention, timeZone) {
 const {name, origin, config} = (await (await app.request('/api/vane/sites', {headers:{cookie:app.owner}})).json()).find(s => s.id === siteId)
 const input = {siteId, name, origin, config:{...config, retention, timeZone:timeZone ?? config.timeZone}}
 const response = await app.post('/api/vane/commands', {command:'site.configure', input}, app.owner)
 await expectStatus(response, 201)
 return (await response.json()).id
}

async function decideRetention(app, id, operation = 'proposal.approve') {
 await expectStatus(await app.form({operation, id}, app.owner), 303)
}

async function setRetention(app, siteId, retention, timeZone) {
 await decideRetention(app, await proposeRetention(app, siteId, retention, timeZone))
}

test('purchase_value remembers a refund limit after approval extends history before the first read', async t => {
 const ring = await businessRing(), app = await installation({vars:ring.vars})
 t.after(() => app.close())
 const previous = process.env.VANE_67_DIST
 if (previous) await app.switchBuild(previous)
 const from = '2026-12-10', to = '2027-04-01'
 await app.clock(at(from, '00:00'))
 const shop = async (origin, retentionDays) => {
  const id = await app.addSite({origin, retentionDays, timeZone:'UTC'})
  return {id, origin, key:await enable(app, id)}
 }
 const short = await shop('https://short.example', 90), unlimited = await shop('https://extended.example', 90)
 const long = await shop('https://long.example', 365)
 const call = await companyAgent(app, ring)
 const read = (shop, extra) => call('vane.stats.query', {
  site_id:shop.id, from, to, dimension:'utm_campaign', metrics:['visits','purchase_value'], ...extra,
 })
 const orders = Array.from({length:18}, () => purchase(crypto.randomUUID(), 12000, {orderDay:from}))
 for (const [i, order] of orders.entries()) {
  await app.clock(at(from, '01:00') + i * 3600000)
  for (const {id, origin, key} of [short, unlimited, long]) {
   await receiptFor(app, id, origin, order, i < 10 ? 'search' : 'video')
   await expectStatus(await send(app, id, key, order), 202)
  }
 }
 // Preparation before day 91 does not change the policy. Only approval does.
 await app.clock(at('2027-03-10'))
 const extend = await proposeRetention(app, short.id, '365')
 const reject = await proposeRetention(app, long.id, '30')
 await app.clock(at('2027-03-15'))
 for (const order of orders.slice(0, 4)) {
  const refund = {...order, type:'refund'}
  for (const {id, key} of [short, unlimited]) {
   const refused = await send(app, id, key, refund)
   await expectStatus(refused, 409)
   assert.equal((await refused.json()).error, 'retention')
  }
  await expectStatus(await send(app, long.id, long.key, refund), 202)
 }
 await app.clock(at('2027-03-20'))
 await decideRetention(app, extend)
 await setRetention(app, unlimited.id, 'forever')
 await decideRetention(app, reject, 'proposal.reject')
 await app.restart()
 const check = async candidate => {
  await app.clock(at(to))
  const a = await read(short), b = await read(unlimited), control = await read(long)
  for (const [answer, refunds] of [[a, 0], [b, 0], [control, 480]]) {
   assert.deepEqual(answer.breakdown.map(r => [r.value, r.visits, r.purchase_value[0].net]),
    [['search', 10, 1200 - refunds], ['video', 8, 960]])
   assert.deepEqual(answer.results.purchase_value, [{currency:'USD', orders:18, gross:2160, refunds, net:2160 - refunds}])
  }
  assert.deepEqual([control.status, control.reasons, control.coverage.refund_retention], ['recorded', [], undefined])
  const limited = orders => [{currency:'USD', orders}]
  for (const [answer, cutoff] of [[a, '2026-04-01'], [b, null]]) {
   const evidence = answer.coverage.refund_retention
   if (!candidate) {
    assert.deepEqual([answer.status, answer.reasons, evidence], ['recorded', [], undefined])
    continue
   }
   assert.deepEqual([answer.status, answer.reasons], ['partial', ['refund_retention_limit']])
   assert.deepEqual([evidence.cutoff_day, evidence.prior_cutoff_day], [cutoff, '2026-12-20'])
   assert.match(evidence.detail, /earlier.*may be missing.*cannot tell.*checkout and billing/i)
   assert.deepEqual(answer.results.refund_limited_orders, limited(18))
   assert.deepEqual(answer.breakdown.map(r => r.refund_limited_orders), [limited(10), limited(8)])
  }
  if (!candidate) return
  const video = await read(short, {filters:['utm_campaign:is:video']})
  assert.deepEqual([video.status, video.results.refund_limited_orders], ['partial', limited(8)], 'no refund was attempted for video')
 }
 if (previous) {
  await check(false)
  await app.switchBuild('dist')
 }
 await check(true)
 if (previous) {
  await app.switchBuild(previous)
  await check(false)
  await app.switchBuild('dist')
  await check(true)
 }

 const headers = {cookie:app.owner}, range = `siteId=${short.id}&from=${from}&to=${to}&filter=utm_campaign:is:video`
 const {context} = await browse(t, app)
 await context.addCookies(app.owner.split('; ').map(pair => {
  const [name, ...value] = pair.split('=')
  return {name, value:value.join('='), url:app.origin}
 }))
 const page = await context.newPage()
 await page.goto(`${app.origin}/app/sites/${short.id}?section=report&${range}`)
 const panel = page.locator('section.vane-panel').filter({has:page.locator('[data-checkout-revenue]')})
 assert.equal(await panel.locator('[data-refund-retention="Compared"]').count(), 0)
 const warning = await panel.getByRole('note').innerText()
 assert.match(warning, /Selected.*8 USD orders.*Dec 20, 2026.*checkout and billing/s)
 assert.match(warning, /Dec 10, 2026 – Mar 31, 2027 \(UTC\), as of Apr 1, 2027, 12:00 PM UTC/)
 for (const width of [1440, 390]) {
  await page.setViewportSize({width, height:844})
  assert.ok(await panel.locator('[data-refund-retention="Selected"]').isVisible())
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
 }
 for (const table of ['checkoutRevenue','checkoutSources']) {
  const csv = await app.request(await page.locator(`[data-csv="${table}"]`).getAttribute('href'), {headers})
  await expectStatus(csv, 200)
  const text = await csv.text()
  assert.match(text, /refundLimitedOrders,refundHistoryUnknownOrders,refundCoverage/)
  assert.match(text, /,960,.*8,0,"Order dates from 2026-12-10 to 2027-04-01 \(exclusive\) in UTC, as of .*2026-12-20.*checkout and billing/)
  for (const order of orders) assert.ok(!text.includes(order.orderId))
 }
})

test('purchase_value uses the outgoing local day, keeps renewal credit separate and drops erased exposure', async t => {
 const ring = await businessRing(), app = await installation({vars:ring.vars})
 t.after(() => app.close())
 const from = '2026-12-19', edge = '2026-12-20', fresh = '2027-03-30', to = '2027-04-01'
 await app.clock(at(from, '01:00'))
 const id = await app.addSite({timeZone:'Pacific/Kiritimati', retentionDays:90})
 const key = await enable(app, id), call = await companyAgent(app, ring)
 const deliver = async order => expectStatus(await send(app, id, key, order), 202)
 const pay = async (orderDay, amount, currency, campaign) => {
  const order = purchase(crypto.randomUUID(), amount, {orderDay, currency})
  await receiptFor(app, id, 'https://fern.example', order, campaign)
  await deliver(order)
  return order
 }
 const first = await pay(from, 2500, 'USD', 'early')
 const renew = orderDay => deliver(purchase(crypto.randomUUID(), 1000, {orderDay, renewalOf:first.orderId}))
 await renew(from)
 await app.clock(at(edge, '01:00'))
 await pay(edge, 900, 'JPY', 'edge')
 await renew(edge)
 // Already March 20 under the outgoing rule. Still March 19 in the new zone.
 await app.clock(at('2027-03-19', '10:01'))
 await setRetention(app, id, 'forever', 'America/Los_Angeles')
 await app.clock(at(fresh))
 await pay(fresh, 4950, 'CAD', 'fresh')
 await app.restart()
 await app.clock(at(to))
 const read = extra => call('vane.stats.query', {site_id:id, from, to, metrics:['purchase_value'], dimension:'utm_campaign', ...extra})
 const all = await read()
 assert.deepEqual([all.status, all.reasons], ['partial', ['refund_retention_limit']])
 assert.deepEqual([all.coverage.refund_retention.cutoff_day, all.coverage.refund_retention.prior_cutoff_day], [null, edge])
 assert.deepEqual(all.results.refund_limited_orders, [{currency:'USD', orders:2}], 'no refund was sent')
 assert.deepEqual(all.breakdown.find(r => r.value === 'early').renewal_value, [{currency:'USD', orders:2, gross:20, refunds:0, net:20}])
 const inside = await read({from:edge})
 assert.deepEqual([inside.status, inside.reasons, inside.coverage.refund_retention], ['recorded', [], undefined])
 assert.deepEqual(inside.results.renewal_value, [{currency:'USD', orders:1, gross:10, refunds:0, net:10}])

 // A second policy change cannot erase the earlier gap. A newly issued refund
 // can still lower recorded net. A fully refunded order has no more at risk.
 await setRetention(app, id, '365')
 await deliver({...first, type:'refund', amountMinor:500})
 const partial = await read({filters:['utm_campaign:is:early']})
 assert.deepEqual(partial.results.purchase_value, [{currency:'USD', orders:3, gross:45, refunds:5, net:40}])
 assert.equal(partial.results.refund_limited_orders[0].orders, 2)
 await deliver({...first, type:'refund'})
 const after = await read()
 assert.deepEqual(after.reasons, ['refund_retention_limit'])
 assert.equal(after.coverage.refund_retention.prior_cutoff_day, edge)
 assert.deepEqual(after.results.refund_limited_orders, [{currency:'USD', orders:1}])
 const headers = {cookie:app.owner}, range = `siteId=${id}&from=${fresh}&to=${to}&compare=custom&compareFrom=${from}&compareTo=${edge}`
 const html = await (await app.request(`/app/sites/${id}?section=report&${range}`, {headers})).text()
 assert.doesNotMatch(html, /data-refund-retention="Selected"/)
 assert.match(html, /data-refund-retention="Compared".*1 USD order crossed a refund cutoff/s)
 const csv = await (await app.request(`/api/vane/csv?${range}&table=checkoutRenewals`, {headers})).text()
 assert.match(csv, /previousRefundLimitedOrders,previousRefundHistoryUnknownOrders,previousRefundCoverage/)
 assert.match(csv, /,1,10,1,0,"Order dates from 2026-12-19 to 2026-12-20 .*checkout and billing/)

 await setRetention(app, id, '90')
 await expectStatus(await app.form({operation:'history.retention', siteId:id}, app.owner), 303)
 await setRetention(app, id, 'forever')
 await app.restart()
 await app.clock(at('2027-04-02'))
 const kept = await read()
 assert.deepEqual((await app.dump()).vane_checkout_orders.map(row => row.day), [fresh])
 assert.deepEqual(kept.results.purchase_value, [{currency:'CAD', orders:1, gross:49.5, refunds:0, net:49.5}])
 assert.ok(kept.reasons.includes('history_erased'))
 assert.equal(kept.coverage.refund_retention, undefined)
 assert.equal((await read({from:fresh})).status, 'recorded')
})

test('purchase_value distinguishes a site transfer without approval history from a known refund limit', async t => {
 const ring = await businessRing(), source = await withApp(t), moved = await installation({vars:ring.vars})
 t.after(() => moved.close())
 const from = '2026-12-10', fresh = '2027-03-30', to = '2027-04-01'
 await source.clock(at(from))
 const id = await source.addSite({retentionDays:365, timeZone:'UTC'}), key = await enable(source, id)
 for (const [day, campaign] of [[from,'old'], ['2027-02-20','middle'], [fresh,'new']]) {
  await source.clock(at(day))
  const order = purchase(crypto.randomUUID(), 3750, {orderDay:day})
  await receiptFor(source, id, 'https://fern.example', order, campaign)
  await expectStatus(await send(source, id, key, order), 202)
 }
 const archive = await (await source.request('/api/vane/export?siteId='+id, {headers:{cookie:source.owner}})).json()
 assert.ok(!archive.payload.tables.vane_proposals)
 await moved.clock(at(to))
 await expectStatus(await moved.post('/api/vane/site-import', {archive}, moved.owner), 201)
 const call = await companyAgent(moved, ring)
 const read = extra => call('vane.stats.query', {site_id:id, from, to, metrics:['purchase_value'], dimension:'utm_campaign', ...extra})
 const initial = await read()
 assert.equal(initial.status, 'partial')
 assert.ok(initial.reasons.includes('refund_retention_unknown'))
 assert.ok(!initial.reasons.includes('refund_retention_limit'))
 assert.equal(initial.results.refund_limited_orders, undefined)
 assert.deepEqual(initial.results.refund_history_unknown_orders, [{currency:'USD', orders:2}])
 assert.match(initial.coverage.refund_retention.detail, /settings are missing.*cannot tell.*checkout and billing/)
 assert.equal(initial.breakdown.find(r => r.value === 'new').refund_history_unknown_orders, undefined)
 const csv = await moved.request(`/api/vane/csv?siteId=${id}&from=${from}&to=${to}&table=checkoutRevenue`, {headers:{cookie:moved.owner}})
 await expectStatus(csv, 200)
 assert.match(await csv.text(), /USD,112\.5,0,112\.5,0,0,0,0,2,"Order dates.*settings are missing/)
 // The missing interval ends at the first approval here. Later age alone
 // cannot put the recent order inside that interval's possible cutoff.
 await setRetention(moved, id, '90')
 await moved.clock(at('2027-04-02'))
 await setRetention(moved, id, 'forever')
 await moved.restart()
 await moved.clock(at('2027-07-01'))
 const mixed = await read(), one = [{currency:'USD', orders:1}]
 assert.deepEqual(mixed.results.purchase_value, initial.results.purchase_value)
 assert.deepEqual(mixed.reasons.filter(r => r.startsWith('refund_')), ['refund_retention_limit', 'refund_retention_unknown'])
 assert.deepEqual([mixed.coverage.refund_retention.prior_cutoff_day, mixed.coverage.refund_retention.unknown_before_day],
  ['2027-01-02', '2027-03-03'])
 assert.deepEqual([mixed.results.refund_limited_orders, mixed.results.refund_history_unknown_orders], [one, one])
 const old = mixed.breakdown.find(r => r.value === 'old')
 assert.deepEqual([old.refund_limited_orders, old.refund_history_unknown_orders], [one, undefined])
 assert.deepEqual(mixed.breakdown.find(r => r.value === 'middle').refund_history_unknown_orders, one)
 const recent = await read({from:fresh})
 assert.ok(!recent.reasons.some(r => r.startsWith('refund_')))
 assert.equal(recent.coverage.refund_retention, undefined)
 assert.deepEqual(recent.results.purchase_value, [{currency:'USD', orders:1, gross:37.5, refunds:0, net:37.5}])
})

test('purchase_value qualifies the Lab campaign ranking when retention can hide refunds, through erasure and restart', async t => {
 const ring = await businessRing(), app = await installation({vars: ring.vars})
 t.after(() => app.close())
 // Optional rehearsal with an untouched 0.1.66 build. Both builds use the same migrations and store.
 const previous = process.env.VANE_66_DIST
 if (previous) await app.switchBuild(previous)
 const from = '2026-12-10', to = '2027-04-01'
 await app.clock(at(from, '00:00'))
 const shop = async (name, origin, retentionDays) => {
  const id = await app.addSite({name, origin, retentionDays, timeZone:'UTC'})
  return {id, origin, key:await enable(app, id)}
 }
 const short = await shop('Lab', 'https://lab.example', 90)
 const long = await shop('Lab control', 'https://control.example', 365)
 const viewer = 'lab-viewer@example.test'
 await expectStatus(await app.form({operation:'team.invite', email:viewer, role:'viewer', scope:'selected', ['site_'+short.id]:'on'}, app.owner), 303)
 await app.accept(viewer)
 const owner = await companyAgent(app, ring, {team:[viewer]})
 const read = await owner.as(viewer).connect({scope:'vane:read'})
 const args = {site_id:short.id, from, to, dimension:'utm_campaign', metrics:['visits','purchase_value']}
 const query = extra => read.call('vane.stats.query', {...args, ...extra})
 const control = () => owner('vane.stats.query', {...args, site_id:long.id})
 const orders = Array.from({length:18}, () => purchase(crypto.randomUUID(), 12000, {orderDay:from}))
 for (const [i, order] of orders.entries()) {
  await app.clock(at(from, '01:00') + i * 3600000)
  // Same opaque IDs on both sites. Each order has its own visit.
  for (const {id, origin, key} of [short, long]) {
   await receiptFor(app, id, origin, order, i < 10 ? 'search' : 'video')
   await expectStatus(await send(app, id, key, order), 202)
  }
 }
 for (const day of ['2026-12-11', '2027-03-09', '2027-03-10']) {
  await app.clock(at(day))
  const current = await query({to:'2026-12-11'})
  assert.deepEqual([current.status, current.reasons, current.results.refund_limited_orders], ['recorded', [], undefined])
 }
 await app.clock(at('2027-03-11'))
 const day91 = await query({to:'2026-12-11'})
 assert.deepEqual(day91.reasons, previous ? [] : ['refund_retention_limit'])
 await app.clock(at('2027-03-15'))
 const refunds = orders.slice(0, 4).map(order => ({...order, type:'refund'}))
 const store = async () => createHash('sha256').update(JSON.stringify(await app.dump())).digest('hex')
 const before = await store()
 for (const refund of refunds) {
  const refused = await send(app, short.id, short.key, refund)
  await expectStatus(refused, 409)
  assert.equal((await refused.json()).error, 'retention')
 }
 assert.equal(await store(), before, 'refused deliveries left no rows or updates')
 for (const refund of refunds) await expectStatus(await send(app, long.id, long.key, refund), 202)

 const usd = (orders, refunds = 0) => [{currency:'USD', orders, gross:120 * orders, refunds, net:120 * orders - refunds}]
 const check = async candidate => {
  await app.clock(at(to))
  const a = await query(), b = await control()
  for (const [answer, refunds] of [[a, 0], [b, 480]]) {
   assert.deepEqual([answer.results.visits, answer.results.confirmed, answer.results.purchase_value], [18, 18, usd(18, refunds)])
   assert.deepEqual(answer.breakdown.map(r => [r.value, r.visits, r.purchase_value]), [
    ['search', 10, usd(10, refunds)], ['video', 8, usd(8)],
   ])
  }
  assert.deepEqual([b.status, b.reasons, b.coverage.refund_retention], ['recorded', [], undefined])
  const denied = await query({site_id:long.id})
  assert.equal(denied.error, 'forbidden')
  assert.doesNotMatch(JSON.stringify(denied), /purchase_value|refund_retention/)
  if (!candidate) {
   assert.deepEqual([a.status, a.reasons, a.coverage.refund_retention], ['recorded', [], undefined])
   return
  }
  assert.deepEqual([a.status, a.reasons], ['partial', ['refund_retention_limit']])
  assert.equal(a.coverage.refund_retention.cutoff_day, '2027-01-01')
  assert.match(a.coverage.refund_retention.detail, /may be missing.*cannot tell.*refused.*checkout and billing/i)
  // No delivery was attempted for video. The read knows which orders are exposed, never which were refused.
  const limited = orders => [{currency:'USD', orders}]
  assert.deepEqual(a.results.refund_limited_orders, limited(18))
  assert.deepEqual(a.breakdown.map(r => r.refund_limited_orders), [limited(10), limited(8)])
  const video = await query({filters:['utm_campaign:is:video']})
  assert.deepEqual([video.status, video.results.refund_limited_orders, video.results.purchase_value], ['partial', limited(8), usd(8)])
  const text = JSON.stringify(a)
  for (const value of [long.id, ...orders.map(o => o.orderId), 'order_key', 'page_id', 'visitor'])
   assert.ok(!text.includes(value), 'only aggregate evidence leaves the site')
 }
 if (previous) {
  await check(false)
  await app.switchBuild('dist')
 }
 await check(true)
 const listing = await read.rpc('tools/list')
 assert.match(listing.tools.find(tool => tool.name === 'vane.stats.query').description, /refund_retention_limit/)
 const wire = await read.rpc('tools/call', {name:'vane.stats.query', arguments:args})
 assert.deepEqual(JSON.parse(wire.content[0].text), wire.structuredContent)
 assert.equal(wire._meta['com.runeditrun/untrusted'], true)
 assert.equal((await owner.as(viewer)('vane.stats.query', args, {scope:'vane:repair'})).error, 'insufficient_scope')
 const unrelated = await query({from:'2027-03-15', to:'2027-03-16'})
 assert.deepEqual([unrelated.status, unrelated.results.purchase_value, unrelated.coverage.refund_retention], ['no_source', null, undefined])
 const visits = await query({metrics:['visits']})
 assert.equal(visits.results.visits, 18)
 assert.equal(visits.coverage.refund_retention, undefined)
 if (previous) {
  await app.switchBuild(previous)
  await check(false)
  await app.switchBuild('dist')
  await check(true)
 }
 // Include the whole of April 1 as well. The read date sets the cutoff independently of the order window.
 await app.clock(at('2027-04-02'))
 const throughAprilFirst = await query({to:'2027-04-02'})
 assert.equal(throughAprilFirst.coverage.refund_retention.cutoff_day, '2027-01-02')
 assert.deepEqual(throughAprilFirst.breakdown, wire.structuredContent.breakdown)
 await expectStatus(await app.form({operation:'history.retention', siteId:short.id}, app.owner), 303)
 await app.restart()
 await app.clock(at('2027-04-02'))
 const erased = await query()
 assert.ok(erased.reasons.includes('history_erased'))
 assert.ok(!erased.reasons.includes('refund_retention_limit'))
 assert.deepEqual([erased.status, erased.results.purchase_value, erased.breakdown, erased.coverage.refund_retention],
  ['no_source', null, [], undefined])
 assert.equal((await app.dump()).vane_checkout_orders.filter(row => row.site_id === short.id).length, 0)
 assert.deepEqual((await control()).results.purchase_value, usd(18, 480))
})

test('purchase_value follows the site-local refund cutoff by payment day, currency and entry filter', async t => {
 const ring = await businessRing(), app = await installation({vars:ring.vars})
 t.after(() => app.close())
 const before = '2027-03-01', cutoff = '2027-03-02', after = '2027-03-03'
 await app.clock(at(before, '00:00'))
 const site_id = await app.addSite({retentionDays:30, timeZone:'Pacific/Kiritimati', consent:'required'})
 const key = await enable(app, site_id), call = await companyAgent(app, ring)
 const query = extra => call('vane.stats.query', {
  site_id, from:before, to:'2027-03-04', metrics:['visits','purchase_value'], dimension:'utm_campaign', ...extra,
 })
 const order = (orderDay, amount, currency = 'USD') => purchase(crypto.randomUUID(), amount, {orderDay, currency})
 const deliver = async (event, status = 202) => {
  const response = await send(app, site_id, key, event)
  await expectStatus(response, status)
  return response.json()
 }
 const receipt = (event, campaign) => receiptFor(app, site_id, 'https://fern.example', event, campaign,
  {consent:'granted', utm:{content:campaign + '-link'}})
 const early = order(before, 1200, 'JPY'), edge = order(cutoff, 800, 'JPY'), later = order(after, 3034)
 const full = order(before, 700), free = order(before, 0)
 const firstRenewal = {...order(before, 1500), renewalOf:full.orderId}
 for (const event of [early, full, free, order(before, 1775, 'CAD')]) await deliver(event)
 await deliver({...full, type:'refund'})
 await deliver({...order(before, 55, 'EUR'), type:'refund'})
 await receipt(full, 'closed')
 await receipt(free, 'closed')
 await app.clock(at(before, '02:00'))
 await receipt(order(before, 1200), 'browser')
 await app.clock(at(cutoff, '00:00'))
 await deliver(edge)
 // Two orders in one visit, one receipt a day late. Only the earlier payment will cross the limit.
 await receipt(early, 'pair')
 await receipt(edge, 'pair')
 await app.clock(at(after, '00:00'))
 await deliver(later)
 await receipt(later, 'recent')
 // A renewal arrives before the earlier renewal it names. Each has its own refund window.
 await deliver({...order(after, 1500), renewalOf:firstRenewal.orderId})
 await deliver(firstRenewal)

 // In Kiritimati the local date advances to April 1 at 10:00 UTC on March 31.
 await app.clock(at('2027-03-31', '09:59'))
 await deliver({...early, type:'refund', amountMinor:150})
 const pair = () => query({filters:['utm_content:is:pair-link']})
 const atLimit = await pair()
 assert.deepEqual([atLimit.reasons, atLimit.coverage.refund_retention], [['consent_required'], undefined])
 await app.clock(at('2027-03-31', '10:00'))
 assert.equal((await deliver({...early, type:'refund', amountMinor:350}, 409)).error, 'retention')
 await deliver({...edge, type:'refund', amountMinor:200})
 await deliver({...later, type:'refund', amountMinor:104})

 const all = await query(), mixed = await pair()
 assert.deepEqual([mixed.status, mixed.reasons, mixed.coverage.refund_retention.cutoff_day],
  ['partial', ['consent_required', 'refund_retention_limit'], cutoff])
 assert.deepEqual([mixed.results.visits, mixed.results.purchase_value], [1, [{currency:'JPY', orders:2, gross:2000, refunds:350, net:1650}]])
 const one = currency => ({currency, orders:1})
 assert.deepEqual(mixed.results.refund_limited_orders, [one('JPY')])
 assert.deepEqual(mixed.breakdown[0], all.breakdown.find(r => r.value === 'pair'))
 assert.deepEqual((await query({dimension:undefined})).results, all.results)
 assert.deepEqual(all.results.refund_limited_orders, [one('CAD'), one('JPY'), one('USD')])
 assert.deepEqual(all.unattributed.refund_limited_orders, [one('CAD'), one('USD')])
 assert.deepEqual(all.unattributed.renewal_value, [{currency:'USD', orders:2, gross:30, refunds:0, net:30}])
 assert.match(all.renewals_unattributed.find(g => g.reason === 'original_is_renewal').detail, /first order ID in billing/)
 for (const reason of ['refund_without_payment', 'visit_unlinked', 'unconfirmed', 'renewal_unattributed', 'refund_retention_limit'])
  assert.ok(all.reasons.includes(reason), reason)
 for (const extra of [{from:cutoff}, {filters:['utm_campaign:is_not:pair']}, {filters:['utm_campaign:is:browser']}]) {
  const unaffected = await query(extra)
  assert.ok(!unaffected.reasons.includes('refund_retention_limit'))
  assert.equal(unaffected.coverage.refund_retention, undefined)
  assert.equal(unaffected.results.refund_limited_orders, undefined)
 }
 const recent = await query({filters:['utm_campaign:is:recent']})
 assert.deepEqual(recent.results.purchase_value, [{currency:'USD', orders:1, gross:30.34, refunds:1.04, net:29.3}])
 const closed = await query({filters:['utm_campaign:is:closed']})
 assert.deepEqual(closed.results.purchase_value, [{currency:'USD', orders:2, gross:7, refunds:7, net:0}])
 assert.deepEqual(closed.reasons, ['consent_required'])

 await expectStatus(await app.form({operation:'history.retention', siteId:site_id}, app.owner), 303)
 const kept = await pair()
 assert.ok(kept.reasons.includes('history_erased'))
 assert.equal(kept.coverage.refund_retention, undefined)
 assert.deepEqual(kept.results.purchase_value, [{currency:'JPY', orders:1, gross:800, refunds:200, net:600}])
})

test('purchase_value warns without any refund attempt at a calendar-month limit and forgets erased orders', async t => {
 const ring = await businessRing(), app = await installation({vars:ring.vars})
 t.after(() => app.close())
 const from = '2027-02-27', to = '2027-03-01'
 await app.clock(at(from))
 const shops = []
 for (const [origin, retention] of [['https://calendar.example','13m'], ['https://unlimited.example','forever']]) {
  const id = await app.addSite({origin, retention, timeZone:'UTC'})
  shops.push({id, origin, key:await enable(app, id)})
 }
 const call = await companyAgent(app, ring)
 for (const day of [from, '2027-02-28']) {
  await app.clock(at(day))
  for (const {id, origin, key} of shops) {
   const order = purchase(crypto.randomUUID(), 3950, {orderDay:day, currency:'EUR'})
   await receiptFor(app, id, origin, order, 'spring')
   await expectStatus(await send(app, id, key, order), 202)
  }
 }
 const query = shop => call('vane.stats.query', {site_id:shop.id, from, to, metrics:['purchase_value']})
 const [months, forever] = shops
 await app.restart()
 await app.clock(at('2028-03-31'))
 const a = await query(months), b = await query(forever)
 assert.deepEqual([a.status, a.coverage.refund_retention.cutoff_day], ['partial', '2027-02-28'])
 assert.deepEqual(a.results.refund_limited_orders, [{currency:'EUR', orders:1}])
 assert.deepEqual([b.status, b.reasons, b.coverage.refund_retention], ['recorded', [], undefined])
 assert.deepEqual(a.results.purchase_value, [{currency:'EUR', orders:2, gross:79, refunds:0, net:79}])
 assert.deepEqual(b.results.purchase_value, a.results.purchase_value)

 const proposal = await app.post('/api/vane/commands', {command:'history.erase', input:{siteId:months.id}}, app.owner)
 await expectStatus(proposal, 201)
 await expectStatus(await app.form({operation:'proposal.approve', id:(await proposal.json()).id}, app.owner), 303)
 await app.restart()
 await app.clock(at('2028-03-31'))
 const gone = await query(months)
 assert.deepEqual([gone.status, gone.results.purchase_value, gone.results.refund_limited_orders], ['no_source', null, undefined])
 assert.ok(gone.reasons.includes('history_erased'))
 assert.equal(gone.coverage.refund_retention, undefined)
 assert.deepEqual((await query(forever)).results, b.results)
})
