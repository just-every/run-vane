import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { browse, installation, unlinked } from './vane-helpers.mjs'
import { gtmWebContainer, purchaseFixture } from './fixtures/gtm-web-container.mjs'

const templatePath = '/connectors/gtm/template.tpl'
const template = await readFile(new URL('..' + templatePath, import.meta.url), 'utf8')
const sections = Object.fromEntries(template.trim().split(/^___([A-Z_]+)___\r?$/m).slice(1)
  .flatMap((part, index, parts) => index % 2 ? [] : [[part, parts[index + 1].trim()]]))
const code = sections.SANDBOXED_JS_FOR_WEB_TEMPLATE
const runTag = new Function('require', 'data', code)
const scriptPrefix = JSON.parse(sections.WEB_PERMISSIONS)
  .find(permission => permission.instance.key.publicId === 'inject_script')
  .instance.param[0].value.listItem[0].string.replace(/\*$/, '')
const installationOrigin = new URL(scriptPrefix).origin

test('INSTALL-005 template maps only selected scalar values, shares one script and checks consent and destination', async () => {
  const info = JSON.parse(sections.INFO)
  assert.equal(info.type, 'TAG')
  assert.deepEqual(info.containerContexts, ['WEB'])
  const table = JSON.parse(sections.TEMPLATE_PARAMETERS).find(field => field.name === 'properties')
  assert.deepEqual(table.simpleTableColumns.map(column => column.name), ['name', 'value'])
  const scriptLoads = [], calls = []
  const loaded = Promise.withResolvers()
  const globals = { vaneGtm: (...args) => calls.push(args) }
  const container = gtmWebContainer(globals, runTag, url => {
    scriptLoads.push(url)
    return loaded.promise
  }, scriptPrefix, true)
  const settings = { installation: installationOrigin, siteId: 'fern-site' }
  const install = { ...settings, tagMode: 'install' }
  const event = { ...settings, tagMode: 'event', eventName: 'Purchase', properties: [
    { name: 'currency', value: 'USD' }, { name: 'order_value', value: 0 },
    { name: 'missing', value: undefined }, { name: 'items', value: ['mug'] },
    { name: 'empty', value: ' ' }, { name: 'invalid', value: Infinity },
    { name: 'MixedCase', value: 'unexpected' },
  ] }
  assert.equal(await container.fire({ ...install, installation: 'https://wrong.example' }), false)
  assert.equal(await container.fire({ ...install, installation: installationOrigin + '/other' }), false)
  const purchase = container.fire(event), pageview = container.fire(install)
  assert.equal(await container.fire({ ...event, siteId: 'other-site' }), false)
  const url = scriptPrefix + '?gtm=fern-site'
  assert.deepEqual(scriptLoads, [url])
  assert.deepEqual(calls, [])
  loaded.resolve()
  assert.deepEqual(await Promise.all([purchase, pageview]), [true, true])
  assert.deepEqual(calls, [[url, 'Purchase', { currency: 'USD', order_value: 0 }]])
  // An order's amount arrives as text in many shops. Half of a pair is no revenue.
  for (const [revenueAmount, revenueCurrency, sent] of [['42.50', 'eur', [{ revenue: { amount: 42.5, currency: 'EUR' } }]], [42, undefined, []], ['free', 'EUR', []], [' ', 'EUR', []]]) {
    assert.equal(await container.fire({ ...event, revenueAmount, revenueCurrency }), true)
    assert.deepEqual(calls.pop(), [url, 'Purchase', { currency: 'USD', order_value: 0 }, ...sent])
  }
  // The order's number travels with its amount. One Vane would refuse, or an empty one, never costs the purchase.
  for (const [orderId, kept] of [['T-1001', 'T-1001'], [' #1001/2 ', '#1001/2'], [1001, '1001'], [undefined], [''], ['jo@example.com'], ['a b'], ['x'.repeat(129)]]) {
    assert.equal(await container.fire({ ...event, revenueAmount: 9, revenueCurrency: 'USD', orderId }), true)
    assert.deepEqual(calls.pop()[3], { revenue: { amount: 9, currency: 'USD' }, ...(kept ? { orderId: kept } : {}) })
  }
  container.setConsent(false)
  assert.deepEqual(calls.at(-1), [url])
  assert.equal(globals.vaneGtmConfig.analytics, false)
  container.setConsent(true)
  assert.equal(await container.fire(event), true)
  assert.equal(calls.length, 2, 'a grant after revocation waits for a new page load')

  const denied = gtmWebContainer({}, runTag, () => assert.fail('denied event injected a script'), scriptPrefix, false)
  assert.equal(await denied.fire(event), true)

  const pending = Promise.withResolvers(), delayedCalls = []
  const delayed = gtmWebContainer({ vaneGtm: (...args) => delayedCalls.push(args) }, runTag,
    () => pending.promise, scriptPrefix, true)
  const queued = delayed.fire(event)
  delayed.setConsent(false)
  delayed.setConsent(true)
  pending.resolve()
  assert.equal(await queued, true)
  assert.deepEqual(delayedCalls, [[url]], 'revocation clears a purchase queued behind a script load')
})

test('INSTALL-005 a browser dataLayer purchase reaches the site report only with analytics consent', async t => {
  const app = await installation()
  t.after(() => app.close())
  const origin = 'https://fern.example'
  const day = '2026-12-01', nextDay = '2026-12-02'
  await app.clock(Date.parse(day + 'T12:00:00Z'))
  const siteId = await app.addSite({ origin, paths: [], consent: 'required', declinedCounter: true, customGoals: { order: { event: 'Purchase', revenue: true, currency: 'USD' } } })
  const other = await app.addSite({ origin: 'https://oak.example', paths: [] })
  const owner = { headers: { cookie: app.owner } }
  const download = await app.request(templatePath)
  assert.equal(download.status, 200)
  assert.match(download.headers.get('content-disposition'), /attachment; filename="vane-gtm.tpl"/)
  assert.equal(await download.text(), template)
  const settings = await app.request('/app/sites/' + siteId + '?section=settings', owner)
  assert.match(await settings.text(), /href="\/connectors\/gtm\/template\.tpl" download>Download GTM template/)

  const fixture = (analytics, initialPurchase) => `<!doctype html><title>GTM fixture</title><script>
    const runTag = function (require, data) {${code}};
    const container = (${gtmWebContainer.toString()})(window, runTag, url => new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = url;
      script.onload = resolve;
      script.onerror = reject;
      document.head.appendChild(script);
    }), ${JSON.stringify(scriptPrefix)}, ${analytics});
    (${purchaseFixture.toString()})(container, ${JSON.stringify({ installation: installationOrigin, siteId })});
    window.vaneConsent = true;
    ${initialPurchase ? 'purchase(42);' : ''}
  </script>`
  // Model the public HTTPS ingress while the harness keeps auth in local mode.
  const { context } = await browse(t, { ...app, origin: installationOrigin }, {
    [origin + '/granted']: fixture(true, true),
    [origin + '/denied']: fixture(false, false),
  })
  const pageview = Promise.withResolvers()
  t.after(() => pageview.resolve())
  const requests = []
  context.on('request', request => requests.push(request))
  await context.route('**/api/vane/collect', async route => {
    await pageview.promise
    await route.fallback()
  })
  const response = (page, path) => page.waitForResponse(r => new URL(r.url()).pathname === path)
  const granted = await context.newPage()
  const sent = response(granted, '/api/vane/custom')
  try {
    await granted.goto(origin + '/granted')
    assert.equal(await granted.evaluate(() => purchaseResult), true)
    assert.equal(await granted.evaluate(() => installResult), true)
    assert.equal(requests.filter(r => new URL(r.url()).pathname === '/vane.js').length, 1)
    assert.equal(requests.filter(r => new URL(r.url()).pathname === '/api/vane/custom').length, 0)
  } finally {
    pageview.resolve()
  }
  const purchase = await sent
  assert.equal(purchase.status(), 202)
  const payload = purchase.request().postDataJSON()
  assert.deepEqual([payload.siteId, payload.name, payload.consent, payload.props],
    [siteId, 'Purchase', 'granted', { currency: 'USD', order_value: 42 }])
  assert.equal(await granted.evaluate(() => window.purchase(17, 'add_to_cart')), undefined)
  assert.equal(await granted.evaluate(() => {
    setAnalyticsConsent(false)
    return window.purchase(21)
  }), true)

  const denied = await context.newPage()
  const declined = response(denied, '/api/vane/declined/' + siteId)
  await denied.goto(origin + '/denied')
  assert.equal(await denied.evaluate(() => installResult), true)
  assert.equal(await denied.evaluate(() => window.purchase(99)), true)
  assert.equal((await declined).status(), 202)
  assert.equal(await denied.evaluate(() => {
    setAnalyticsConsent(true)
    return window.purchase(101)
  }), true)
  assert.equal(requests.filter(r => new URL(r.url()).pathname === '/api/vane/collect' && r.method() === 'POST').length, 1)
  assert.equal(requests.filter(r => new URL(r.url()).pathname === '/api/vane/custom' && r.method() === 'POST').length, 1)

  const dates = `from=${day}&to=${nextDay}`
  const summary = async id => {
    const result = await app.request(`/api/vane/summary?siteId=${id}&${dates}`, owner)
    assert.equal(result.status, 200)
    return result.json()
  }
  const report = await summary(siteId)
  assert.deepEqual(report.customEvents.map(row => [row.name, row.events]), [['Purchase', 1]])
  assert.deepEqual(report.eventProps.map(row => [row.key, row.value, row.events]).sort(),
    [['currency', 'USD', 1], ['order_value', '42', 1]])
  assert.deepEqual([report.goals, report.revenue.total, report.revenue.currency], [1, 42, 'USD'])
  assert.deepEqual((await summary(other)).customEvents, [])
  const page = await app.request(`/app/sites/${siteId}?section=report&${dates}`, owner)
  assert.equal(page.status, 200)
  const html = unlinked(await page.text())
  assert.match(html, /<th scope="row">Purchase<\/th><td>currency<\/td><td>USD<\/td>/)
  assert.match(html, /<th scope="row">Purchase<\/th><td>order_value<\/td><td>42<\/td>/)

  // A currency code Vane cannot read costs the revenue and never the purchase.
  const unread = await context.newPage()
  await unread.goto(origin + '/granted')
  const counted = unread.waitForResponse(r => new URL(r.url()).pathname === '/api/vane/custom' && r.request().postDataJSON().props.currency === 'RMB')
  await unread.evaluate(() => window.dataLayer.push({ event: 'purchase', ecommerce: { currency: 'RMB', value: 42 } }))
  assert.deepEqual([(await counted).status(), (await counted).request().postDataJSON().revenue], [202, undefined])
})
