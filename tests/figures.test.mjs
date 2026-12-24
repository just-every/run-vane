import test from 'node:test'
import { assert, browse, createHmac, withApp } from './vane-helpers.mjs'

const ORIGIN = 'https://fern.example', DAY = '2026-11-24', NEXT = '2026-11-25', END = '2026-11-26'
const at = (day, time = '12:00') => Date.parse(`${day}T${time}:00Z`)
const summary = async (app, id, from = DAY, to = END, extra = '') =>
 (await app.request(`/api/vane/summary?siteId=${id}&from=${from}&to=${to}${extra}`, {headers: {cookie: app.owner}})).json()
const reportPage = async (app, id, from = DAY, to = END) =>
 (await app.request(`/app/sites/${id}?section=report&from=${from}&to=${to}`, {headers: {cookie: app.owner}})).text()

test('CONV-006 a receipt page that names its order adds its money once, however often and wherever it is opened again', async t => {
 const app = await withApp(t)
 await app.clock(at(DAY))
 const id = await app.addSite({paths: [], customGoals: {paid: {event: 'Purchase', revenue: true, currency: 'USD'}}})
 const other = await app.addSite({name: 'Oak Store', origin: 'https://oak.example', paths: []})
 const receipt = call => `<!doctype html><title>Receipt</title><script>window.vane=window.vane||function(){(vane.q=vane.q||[]).push(arguments)};${call}</script><script src="${app.origin}/vane.js" data-site="${id}"></script>`
 const pages = {
  [ORIGIN + '/receipt/1001']: receipt("vane('Purchase',{orderId:'#1001',revenue:{amount:49,currency:'USD'},props:{plan:'pro'}})"),
  [ORIGIN + '/receipt/1002']: receipt("vane('Purchase',{orderId:1002,revenue:{amount:30,currency:'EUR'}})"),
  [ORIGIN + '/receipt/1003']: receipt("vane('Purchase',{orderId:'1003',items:[{sku:'TEE',name:'Fern tee',price:20}],currency:'USD'})"),
  [ORIGIN + '/donated']: receipt("vane('Donation',{orderId:'gift-1',revenue:{amount:5,currency:'USD'}})"),
 }
 // Two browsers on two networks: without cookies the second one, and the second day, are other visitors to Vane.
 const {context} = await browse(t, app, pages), {context: elsewhere} = await browse(t, app, pages, {extraHTTPHeaders: {'cf-connecting-ip': '198.51.100.7'}})
 const open = async (from, path) => {
  const page = await from.newPage(), sent = page.waitForResponse(r => new URL(r.url()).pathname === '/api/vane/custom')
  await page.goto(ORIGIN + path)
  assert.equal((await sent).status(), 202)
  await page.close()
 }
 const paths = Object.keys(pages).map(url => url.slice(ORIGIN.length))
 for (const path of paths) await open(context, path)
 const figures = async (to = NEXT) => {
  const r = await summary(app, id, DAY, to)
  return {revenue: r.revenue.total, orders: r.revenue.orders, sent: r.revenue.sent, goals: r.goalBreakdown.map(g => [g.label, g.count]), events: r.customEvents.map(e => [e.name, e.events]).sort(),
   products: r.products.map(p => [p.sku, p.purchased, p.revenue]), channels: r.channels.reduce((n, row) => n + row.revenue, 0), days: r.series.reduce((n, b) => n + (b.revenue ?? 0), 0)}
 }
 const once = await figures()
 assert.deepEqual(once, {revenue: 74, orders: 3, sent: [{currency: 'EUR', amount: 30, orders: 1}, {currency: 'USD', amount: 74, orders: 3}],
  goals: [['paid', 2]], events: [['Donation', 1], ['Purchase', 3]], products: [['TEE', 1, 20]], channels: 74, days: once.days})
 for (const from of [context, elsewhere]) for (const path of paths) await open(from, path)
 assert.deepEqual(await figures(), once, 'the same day')
 await app.clock(at(NEXT))
 for (const path of paths) await open(elsewhere, path)
 assert.deepEqual(await figures(END), once, 'and the next')
 assert.equal((await summary(app, id)).pageviews, 16, 'every page load still counts')

 // Simultaneous requests for one order, two currencies among them, are decided by the store.
 const load = async (site, origin) => { const event = app.event(site); assert.equal((await app.collect(event, origin)).status, 202); return event.id }
 const page = await load(id, ORIGIN), buy = (body, site = id, from = page, origin = ORIGIN) =>
  app.post('/api/vane/custom', {id: crypto.randomUUID(), siteId: site, page: from, name: 'Purchase', consent: 'not-required', ...body}, '', {origin})
 const raced = await Promise.all(Array.from({length: 10}, (_, i) => buy({orderId: 'raced', revenue: {amount: 10, currency: i % 2 ? 'USD' : 'EUR'}, props: {attempt: i}})))
 assert.ok(raced.every(r => r.status === 202))
 assert.equal((await Promise.all(raced.map(r => r.json()))).filter(r => !r.duplicate).length, 1)
 const stored = await app.dump()
 const kept = stored.vane_custom_events.filter(e => e.site_id === id)
 assert.equal(kept.length, 5)
 assert.equal(stored.vane_event_props.filter(p => p.key === 'attempt').length, 1, 'a repeat leaves nothing else behind')
 assert.ok(!JSON.stringify([stored, await app.archive()]).match(/#1001|gift-1|"raced"/), 'no order number is stored')

 // The same number on another site is another order. A purchase first reported without its amount can still bring it.
 const oak = await load(other, 'https://oak.example')
 assert.deepEqual(await (await buy({orderId: '#1001', revenue: {amount: 7, currency: 'USD'}}, other, oak, 'https://oak.example')).json(), {accepted: true})
 for (const [body, expected] of [[{orderId: 'late'}, undefined], [{orderId: 'late'}, true], [{orderId: 'late', revenue: {amount: 3, currency: 'USD'}}, undefined], [{orderId: 'late', revenue: {amount: 3, currency: 'USD'}}, true]])
  assert.equal((await (await buy(body)).json()).duplicate, expected)
 // An amount of zero never keeps the order's money out, and does not follow it either.
 for (const [amount, expected] of [[0, undefined], [0, true], [250, undefined], [0, true], [250, true]])
  assert.equal((await (await buy({orderId: 'zero-first', revenue: {amount, currency: 'USD'}}, other, oak, 'https://oak.example')).json()).duplicate, expected)
 assert.equal((await summary(app, other, DAY, END)).revenue.total, 257)
 for (const body of [{name: 'Signup', orderId: 'x'}, {orderId: 'jo@example.com'}, {orderId: ''}, {orderId: 'a b'}, {orderId: 'x'.repeat(129)}])
  assert.equal((await buy(body)).status, 400)

 // The checkout's own word for the order, and its refund, still count once each beside it.
 const key = (await (await app.form({operation: 'checkout.configure', siteId: id, enabled: 'on'}, app.owner)).text()).match(/data-checkout-key>(vane_co_[0-9a-f]{64})</)[1]
 const deliver = event => { const body = JSON.stringify({orderId: '#1001', orderDay: DAY, currency: 'USD', ...event}); return app.request('/api/vane/checkout/' + id, {method: 'POST', headers: {'x-vane-signature': 'sha256=' + createHmac('sha256', key).update(body).digest('hex')}, body}) }
 for (const event of [{type: 'purchase', amountMinor: 4900}, {type: 'purchase', amountMinor: 4900}, {type: 'refund', amountMinor: 900}, {type: 'refund', amountMinor: 900}]) assert.equal((await deliver(event)).status, 202)
 assert.equal((await (await buy({orderId: '#1001', revenue: {amount: 49, currency: 'USD'}})).json()).duplicate, true)
 const settled = await summary(app, id, DAY, NEXT)
 assert.deepEqual(settled.checkoutOrders.revenue, [{currency: 'USD', gross: 49, refunds: 9, net: 40}])
 assert.deepEqual([settled.checkoutOrders.totals.confirmed, settled.checkoutOrders.totals.browserReported, settled.revenue.total], [1, 3, 74], 'the donation is no checkout order')

 // A restored copy still knows its orders.
 const copy = await withApp(t)
 assert.equal((await copy.post('/api/vane/restore', {archive: await app.archive()}, copy.owner)).status, 200)
 await copy.clock(at(NEXT, '13:00'))
 const again = copy.event(id)
 assert.equal((await copy.collect(again)).status, 202)
 assert.equal((await (await copy.post('/api/vane/custom', {id: crypto.randomUUID(), siteId: id, page: again.id, name: 'Purchase', orderId: '#1001', revenue: {amount: 49, currency: 'USD'}, consent: 'not-required'}, '', {origin: ORIGIN})).json()).duplicate, true)
})

test('CONV-006 money without an order ID counts at every load, and the figure says so only then', async t => {
 const app = await withApp(t)
 await app.clock(at(DAY))
 const id = await app.addSite({paths: []}), page = app.event(id)
 assert.equal((await app.collect(page)).status, 202)
 const buy = body => app.post('/api/vane/custom', {id: crypto.randomUUID(), siteId: id, page: page.id, name: 'Purchase', revenue: {amount: 20, currency: 'USD'}, consent: 'not-required', ...body}, '', {origin: ORIGIN})
 assert.equal((await buy({orderId: 'one'})).status, 202)
 assert.equal((await summary(app, id)).revenue.unnamedOrders, 0)
 assert.doesNotMatch(await reportPage(app, id), /data-unnamed-orders/)
 for (let load = 0; load < 2; load++) assert.deepEqual(await (await buy({})).json(), {accepted: true})
 // What was recorded twice before orders were recognised stays as it was.
 await app.inspectDb.prepare("INSERT INTO vane_custom_events(id,site_id,day,page_id,name,at,revenue_micros,currency,order_key) SELECT id||'-again',site_id,day,page_id,name,at,revenue_micros,currency,order_key FROM vane_custom_events WHERE order_key IS NOT NULL").run()
 const {revenue} = await summary(app, id)
 assert.deepEqual([revenue.total, revenue.orders, revenue.unnamedOrders], [80, 4, 2])
 assert.match(await reportPage(app, id), /data-unnamed-orders>2 of these 4 events came without an order ID\. Loading such a page again can count its money again\./)
 assert.match(await (await app.request(`/app/sites/${id}?section=settings`, {headers: {cookie: app.owner}})).text(), /Without an <code>orderId<\/code>, loading the page again counts the money again/)
})
