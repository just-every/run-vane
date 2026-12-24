import test from 'node:test'
import { assert, browse, withApp } from './vane-helpers.mjs'

const ORIGIN = 'https://fern.example'

test('COLLECT-002 a page view keeps counting without the referrer or the properties Vane cannot keep', async t => {
 const app = await withApp(t)
 const id = await app.addSite({paths: []}), consented = await app.addSite({name: 'Oak Store', origin: 'https://oak.example', paths: [], consent: 'required', consentedVisitors: true})
 const long = 'x'.repeat(9000), script = (site, attributes = '') => `<script src="${app.origin}/vane.js" data-site="${site}" ${attributes}></script>`
 const attributes = `data-prop-plan="pro" data-prop-empty="" data-prop-blank="  " data-prop-long="${long}" data-prop-${'n'.repeat(41)}="1" data-prop-contact="jo@example.com"`
 const many = Array.from({length: 45}, (_, i) => `data-prop-p${i}="${i}"`).join(' ')
 const referred = [
  ['android-app://com.google.android.gm/', 'webmail', null], ['android-app://com.example.Reader/https/fern.example', 'android-app://com.example.reader', null],
  ['android-app://', 'direct', null], ['about:client', 'direct', null], ['content://com.example.files/1', 'direct', null], ['not an address', 'direct', null], ['https://', 'direct', null],
  ['https://news.example/today?x=1', 'news.example', 'news.example/today'], ['', 'direct', null],
 ]
 const pages = {[ORIGIN + '/props']: `<!doctype html><title>Page</title>${script(id, attributes)}`, [ORIGIN + '/many']: `<!doctype html><title>Page</title>${script(id, many)}`,
  [ORIGIN + '/manual?utm_source=%E0%A4%A&utm_medium=%&ref=']: `<!doctype html><title>Page</title><script>window.vane=window.vane||function(){(vane.q=vane.q||[]).push(arguments)};vane('pageview',{props:{author:'jo',draft:true,Section:'news',reviewer:null}})</script>${script(id, 'data-manual')}`,
  ['https://oak.example/props']: `<!doctype html><title>Page</title><script>window.vaneConsent=true;Object.defineProperty(document,'referrer',{value:'android-app://com.slack.android/'})</script>${script(consented, attributes)}`}
 for (const [n, [referrer]] of referred.entries()) pages[`${ORIGIN}/from/${n}`] = `<!doctype html><title>Page</title><script>Object.defineProperty(document,'referrer',{value:${JSON.stringify(referrer)}})</script>${script(id)}`
 const {context} = await browse(t, app, pages), page = await context.newPage()
 for (const url of Object.keys(pages)) {
  const sent = page.waitForResponse(r => new URL(r.url()).pathname === '/api/vane/collect')
  await page.goto(url)
  const response = await sent
  assert.equal(response.status(), 202, url)
  assert.ok(!response.request().postData().includes('jo@example.com'), 'an address in a property stays in the browser')
 }
 let stored = await app.dump()
 const viewed = path => stored.vane_events.find(e => e.kind === 'pageview' && e.path === path), props = view => stored.vane_event_props.filter(p => p.event_id === view.id).map(p => [p.key, p.value])
 for (const [n, [referrer, source, kept]] of referred.entries()) assert.deepEqual([viewed('/from/' + n).source, viewed('/from/' + n).referrer], [source, kept], referrer)
 assert.deepEqual(props(viewed('/props')), [['plan', 'pro']])
 assert.equal(props(viewed('/many')).length, 30)
 assert.deepEqual(props(viewed('/manual')), [['author', 'jo']])
 const linked = stored.vane_events.find(e => e.site_id === consented)
 assert.deepEqual([linked.source, Boolean(linked.consented_visitor), props(linked)], ['android-app://com.slack.android', true, [['plan', 'pro']]])
 const dropped = site => stored.vane_exclusions.filter(e => e.site_id === site).map(e => [e.reason, e.count])
 assert.deepEqual([dropped(id), dropped(consented)], [[['dropped-property', 18]], [['dropped-property', 5]]], 'and coverage says how many were dropped')

 // Older copies of the script and servers send the same page views as they are.
 const token = (await (await app.form({operation: 'apikey.create', kind: 'events', label: 'Backend', [`site_${id}`]: 'on'}, app.owner)).text()).match(/data-api-key>(vane_e_[0-9a-f]{64})</)[1]
 const server = event => app.request('/api/v1/events', {method: 'POST', headers: {'content-type': 'application/json', authorization: 'Bearer ' + token}, body: JSON.stringify({client_ip: '203.0.113.9', user_agent: 'Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/141.0.0.0 Safari/537.36', ...event})})
 const sent = [['/a', {referrer: 'null/', source: 'direct'}, 'direct'], ['/b', {referrer: 'android-app://com.google.android.gm/'}, 'webmail'], ['/c', {referrer: 'about:client'}, 'direct'], ['/d', {referrer: null}, 'direct'],
  ['/e', {referrer: 'https://news.example/' + 'y'.repeat(2000)}, 'news.example'], ['/f', {props: {plan: 'pro', empty: '', long: 'x'.repeat(101), Bad: 1, flag: true}}, 'direct', [['plan', 'pro']]],
  ['/g', {props: Object.fromEntries(Array.from({length: 31}, (_, i) => ['k' + i, 'v']))}, 'direct', 30], ['/h', {props: 'pro'}, 'direct', []]]
 for (const [path, extra] of sent) for (const door of [event => app.collect(event), async event => { const {results} = await (await server({...event, path: '/server' + path})).json(); return results[0] }]) {
  const answer = await door(app.event(id, {path, source: undefined, campaign: undefined, ...extra}))
  assert.equal(answer.status, 202, path + JSON.stringify(answer))
 }
 stored = await app.dump()
 for (const [path, , source, kept = []] of sent) for (const view of [viewed(path), viewed('/server' + path)]) {
  assert.equal(view.source, source, path)
  if (typeof kept === 'number') assert.equal(props(view).length, kept)
  else assert.deepEqual(props(view), kept)
 }
 assert.equal((await server(app.event(id, {props: {contact: 'jo@example.com'}}))).status, 200)
 assert.ok(!JSON.stringify(await app.dump()).includes('jo@example.com'))
})
