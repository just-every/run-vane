import test from 'node:test'
import { assert, browse, withApp } from './vane-helpers.mjs'

const at = (day, time) => Date.parse(`${day}T${time}:00Z`)
const page = (app, id) => `<!doctype html><title>Fern</title>
 <a data-vane-join href="https://billing.example/pay-links/team?language=en">Join</a>
 <a data-vane-join href="https://billing.example/pay-links/team?utm_source=partner">Partner join</a>
 <a href="https://billing.example/pay-links/team">Plain</a>
 <a id="next" href="/thanks">Pricing</a>
 <script src="${app.origin}/vane.js" data-site="${id}"></script>`

test('a counted visit writes its own source onto join links, per visit and per day, never without consent', async t => {
 const app = await withApp(t)
 const id = await app.addSite()
 const html = page(app, id)
 const {context} = await browse(t, app, {
  'https://fern.example/?utm_source=newsletter&utm_medium=email&utm_campaign=spring': html,
  'https://fern.example/thanks': html,
 })
 const tab = await context.newPage()
 const links = () => tab.$$eval('a', anchors => anchors.map(a => a.getAttribute('href')))
 const open = async url => {
  const joined = tab.waitForResponse(r => new URL(r.url()).pathname === '/api/vane/join')
  await tab.goto(url)
  const response = await joined
  assert.equal(response.status(), 200, await response.text())
  await tab.waitForFunction(() => !document.querySelector('a[data-vane-join]').getAttribute('href').endsWith('language=en'))
  return links()
 }

 await app.clock(at('2026-03-03', '10:00'))
 const landing = await open('https://fern.example/?utm_source=newsletter&utm_medium=email&utm_campaign=spring')
 assert.equal(landing[0], 'https://billing.example/pay-links/team?language=en&utm_source=newsletter&utm_medium=email&utm_campaign=spring')
 assert.equal(landing[1], 'https://billing.example/pay-links/team?utm_source=partner', 'a link that names its own source keeps it')
 assert.equal(landing[2], 'https://billing.example/pay-links/team', 'only marked join links change')

 // The next page of the same visit has the site itself as referrer; the visit's first page load names the source.
 await app.clock(at('2026-03-03', '10:05'))
 const joined = tab.waitForResponse(r => new URL(r.url()).pathname === '/api/vane/join')
 await tab.click('#next')
 assert.equal((await joined).status(), 200)
 await tab.waitForFunction(() => document.querySelector('a[data-vane-join]').getAttribute('href').includes('utm_source='))
 assert.equal((await links())[0], 'https://billing.example/pay-links/team?language=en&utm_source=newsletter&utm_medium=email&utm_campaign=spring')

 // A later visit, and the next day, start again: nothing carries across.
 await app.clock(at('2026-03-04', '09:00'))
 assert.equal((await open('https://fern.example/thanks'))[0], 'https://billing.example/pay-links/team?language=en&utm_source=direct')

 // Under Global Privacy Control nothing is counted and nothing is written onto the link.
 const private_ = await context.newPage()
 await private_.addInitScript(() => Object.defineProperty(navigator, 'globalPrivacyControl', {get: () => true}))
 const asked = []
 private_.on('request', request => { if (/\/api\/vane\/(collect|join)$/.test(new URL(request.url()).pathname)) asked.push(request.url()) })
 await private_.goto('https://fern.example/?utm_source=newsletter&utm_medium=email&utm_campaign=spring')
 await private_.waitForTimeout(500)
 assert.deepEqual(asked, [])
 assert.equal(await private_.getAttribute('a[data-vane-join]', 'href'), 'https://billing.example/pay-links/team?language=en')

 // The door answers only for a page load it counted, within 30 minutes, and takes only the two IDs.
 const ask = body => app.post('/api/vane/join', body, '', {origin: 'https://fern.example'})
 assert.equal((await ask({siteId: id, id: crypto.randomUUID()})).status, 404)
 assert.equal((await ask({siteId: id, id: crypto.randomUUID(), visitor: 'x'})).status, 400)
 const load = app.event(id, {source: 'direct', campaign: 'none'})
 await app.clock(at('2026-03-05', '09:00'))
 assert.equal((await app.collect(load)).status, 202)
 assert.deepEqual(await (await ask({siteId: id, id: load.id})).json(), {source: 'direct', medium: null, campaign: null})
 await app.clock(at('2026-03-05', '09:31'))
 assert.equal((await ask({siteId: id, id: load.id})).status, 409)
 // A referrer is named as the source breakdown names it.
 const searched = app.event(id, {source: 'www.google.com', campaign: 'none'})
 assert.equal((await app.collect(searched)).status, 202)
 assert.equal((await (await ask({siteId: id, id: searched.id})).json()).source, 'Google')
})
