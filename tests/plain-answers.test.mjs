import test from 'node:test'
import assert from 'node:assert/strict'
import { installation } from './harness.mjs'
import { businessRing, companyAgent } from './agent-door/business.mjs'

const plain = text => String(text).replaceAll('\u200b', '').replace(/[\u202f\u00a0]/g, ' ').replaceAll('&#39;', "'")
const page = async (a, path, cookie = a.owner) => plain(await (await a.request(path, { headers: { cookie } })).text())

test('A maintenance window through midnight holds drops on both sides of it, and settings show times on the site’s own clock', async t => {
  const a = await installation()
  t.after(() => a.close())
  // Tokyo has no daylight saving: 23:30 there is 14:30 UTC.
  await a.clock(Date.parse('2026-03-05T01:00Z'))
  const site = await a.addSite({ paths: [], goals: {}, timeZone: 'Asia/Tokyo' }), act = (operation, fields) => a.form({ operation, siteId: site, ...fields }, a.owner)
  for (const [from, to] of [['23:00', '23:00'], ['24:00', '02:00'], ['23:00', '25:00']]) assert.equal((await act('maintenance.add', { kind: 'once', day: '2026-03-06', from, to })).status, 400)
  assert.equal((await act('maintenance.add', { kind: 'once', day: '2026-03-06', from: '23:00', to: '02:00' })).status, 303)
  assert.equal((await act('maintenance.add', { kind: 'weekly', weekday: '7', from: '22:00', to: '01:30' })).status, 303)
  assert.equal((await act('maintenance.add', { kind: 'weekly', weekday: '2', from: '22:00', to: '00:00' })).status, 303)
  const settings = await page(a, `/app/sites/${site}?section=settings`)
  for (const text of ['2026-03-06 23:00–24:00', '2026-03-07 00:00–02:00', 'Sundays 22:00–24:00', 'Mondays 00:00–01:30', 'Tuesdays 22:00–24:00']) assert.ok(settings.includes(text), text)
  assert.equal((await a.dump()).vane_maintenance.length, 5)

  // An alert below one page load stays quiet from 23:30 to 01:30 and is sent once the night's work is over.
  assert.equal((await act('alert.create', { metric: 'pageviews', direction: 'below', threshold: '1', cooldown: '1' })).status, 303)
  const at = async local => { await a.clock(Date.parse(local + '+09:00')); await a.scheduled() }
  await a.clock(Date.parse('2026-03-06T22:00+09:00'))
  assert.equal((await a.collect(a.event(site))).status, 202)
  await at('2026-03-06T22:05')
  for (const local of ['2026-03-06T23:30', '2026-03-07T00:30', '2026-03-07T01:30', '2026-03-07T02:30']) await at(local)
  const sent = () => a.sentMail.filter(m => /Pageviews in the last/.test(m.subject)).length
  assert.equal(sent(), 0)
  await at('2026-03-07T03:30')
  assert.equal(sent(), 1)
  assert.match(await page(a, `/app/sites/${site}?section=settings`), /Mar 6, 2026, 11:30 PM GMT\+9.*held: scheduled maintenance \(2026-03-06 23:00–24:00\)/s)
})

test('The script check says when consent or another script decides, and never calls a tag it cannot see missing for good', async t => {
  const a = await installation()
  t.after(() => a.close())
  const add = (host, extra) => a.addSite({ name: host, origin: `https://${host}.example`, paths: [], goals: {}, ...extra })
  const [banner, manager, own] = [await add('banner'), await add('manager'), await add('own', { consent: 'required' })]
  const serve = (host, html) => { a.fixtureSites[`https://${host}.example`] = () => new Response(`<!doctype html>${html}`, { headers: { 'content-type': 'text/html' } }) }
  const verify = async siteId => (await a.post('/api/vane/install-check', { siteId }, a.owner)).json()
  serve('manager', '<script src="https://www.googletagmanager.com/gtm.js?id=GTM-TEST"></script>')
  const unseen = await verify(manager)
  assert.equal(unseen.cause, 'script_missing')
  assert.match(unseen.message, /If a tag manager or a consent banner adds it, this check cannot see it\. Open the page yourself in a private window, agree in the banner, .*Vane has not counted a visit to this page yet\./)
  assert.equal((await a.collect(a.event(manager), 'https://manager.example')).status, 202)
  assert.match((await verify(manager)).message, /Vane last counted a visit to this page on \d{4}-\d\d-\d\d\./)

  // A site that asks for consent through a banner in a script of its own: the HTML shows nothing, an agreed visit does.
  serve('own', `<script src="/banner.js"></script><script src="${a.origin}/vane.js" data-site="${own}"></script>`)
  const silent = await verify(own)
  assert.equal(silent.cause, 'consent_missing')
  assert.match(silent.message, /A banner in a script of its own does not show in the HTML/)
  assert.equal((await a.collect(a.event(own, { consent: 'granted' }), 'https://own.example')).status, 202)
  assert.equal((await verify(own)).state, 'verified')

  // The consent tool keeps the script from running. The check waits its minute, then says what it could not do.
  serve('banner', `<script type="text/plain" data-cookieconsent="statistics" src="${a.origin}/vane.js" data-site="${banner}"></script>`)
  const held = await verify(banner)
  assert.equal(held.cause, 'consent_waits')
  assert.match(held.message, /holds it back until a visitor agrees.*cannot agree for a visitor.*Visitors who do not agree are not counted\./)
})

test('Report mails name the money unless the owner chose visitors only, a shared link only when its report is chosen, and both in the site’s currency', async t => {
  const a = await installation()
  t.after(() => a.close())
  await a.clock(Date.parse('2026-03-03T10:00Z'))
  const site = await a.addSite({ paths: [], goals: {}, currency: 'EUR', timeZone: 'UTC', customGoals: { order: { event: 'order', revenue: true, currency: 'EUR' } } })
  for (const revenue of [{ amount: 120, currency: 'EUR' }, { amount: 777, currency: 'SEK' }]) {
    const visit = a.event(site)
    assert.equal((await a.collect(visit)).status, 202)
    assert.equal((await a.post('/api/vane/custom', { id: crypto.randomUUID(), siteId: site, page: visit.id, name: 'order', consent: 'not-required', revenue }, '', { origin: 'https://fern.example' })).status, 202)
  }
  assert.equal((await a.form({ operation: 'report.subscribe', siteId: site, email: 'agency@outside.example', frequency: 'daily', weekday: '1', hour: '8' }, a.owner)).status, 303)
  // A lender may know the visitors and not the sales.
  const lender = { operation: 'report.subscribe', siteId: site, email: 'lender@outside.example', frequency: 'daily', weekday: '1', hour: '8', figures: 'visitors' }
  assert.equal((await a.form(lender, a.owner)).status, 303)
  const share =async fields => (await (await a.form({ operation: 'share.create', siteId: site, label: 'Agency', ...fields }, a.owner)).text()).match(/\/share\/vane_s_[0-9a-f]{64}/)[0]
  const without = await share({ share_totals: 'on', share_goals: 'on', share_sources: 'on', share_pages: 'on' }), withMoney = await share({ share_revenue: 'on' })
  await a.clock(Date.parse('2026-03-04T08:05Z'))
  await a.scheduled()
  const [mail] = a.sentMail.filter(m => JSON.stringify(m.to).includes('agency@outside.example'))
  assert.match(mail.text, /Revenue.*€120|120.*EUR/)
  assert.match(mail.text, /Revenue in SEK, in no total: 777 from 1 event\. This site reports in EUR/)
  const [visitors] = a.sentMail.filter(m => JSON.stringify(m.to).includes('lender@outside.example'))
  assert.match(visitors.text, /visitors only[\s\S]*Visitors: [1-9][\s\S]*Top sources:[\s\S]*What moved: [\s\S]*Unsubscribe with one click/)
  // How often a page was opened tells the orders too, when the page is a thank-you page.
  for (const part of [visitors.text, visitors.html]) assert.doesNotMatch(part, /EUR|€|SEK|Revenue|order|Goal|conversion|Top pages|Page \//i)
  const range = '?from=2026-03-03&to=2026-03-04'
  assert.doesNotMatch(await page(a, without + range, ''), /EUR|€|SEK|Revenue/)
  assert.match(await page(a, withMoney + range, ''), /€120|EUR/)
  // How many sales there were is for readers of the goals report only.
  assert.match(await page(a, without + range, ''), /<h2>Goal conversions<\/h2>[\s\S]*<th scope="col" class="vane-number">Conversions<\/th>/)
  const noGoals = await page(a, await share({ share_totals: 'on', share_sources: 'on', share_pages: 'on', share_devices: 'on', share_locations: 'on' }) + range, '')
  assert.match(noGoals, /<h2>Unique visitors<\/h2>[\s\S]*Top pages/)
  assert.doesNotMatch(noGoals, /conversion/i)
  const settings = await page(a, `/app/sites/${site}?section=settings`)
  assert.match(settings, /A report with all figures names the site’s revenue, also to an address outside your team/)
  assert.match(settings, /lender@outside\.example: Daily at 08:00, visitors only/)
  assert.match(settings, /revenue only when its report is chosen \(a report by email names it unless you choose Visitors only\)/)
  assert.match(settings, /Vane erases nothing by itself/)
})

test('An agent learns that the shop was silent for hours of a normal day, and that a goal at 0 may be a lost tag', async t => {
  const ring = await businessRing(), a = await installation({ vars: ring.vars })
  t.after(() => a.close())
  const shop = 'https://shop.fern.example', at = (day, hour) => Date.parse(`2026-03-${String(day).padStart(2, '0')}T00:00Z`) + hour * 3600000
  await a.clock(at(2, 8))
  const site_id = await a.addSite({ paths: [], goals: { thanks: '/thanks' }, origins: [shop], timeZone: 'UTC' }), call = await companyAgent(a, ring)
  let seen = 0
  const load = async (origin, path = '/') => assert.equal((await a.post('/api/vane/collect', a.event(site_id, { path }), '', { origin, 'cf-connecting-ip': `198.51.${100 + (++seen >> 8)}.${seen & 255}` })).status, 202)
  for (const day of [2, 3, 4, 5, 6, 9, 10, 11, 12]) for (let hour = 9; hour < 18; hour++) {
    await a.clock(at(day, hour + 0.1))
    const lost = day === 12 && hour >= 11 && hour < 15
    await Promise.all([...Array(4)].flatMap(() => [load('https://fern.example'), ...(lost ? [] : [load(shop)])]))
    if (day === 5 && hour === 12) await load(shop, '/thanks')
  }
  await a.clock(at(13, 9))
  const found = (await call('vane.tracking.diagnose', { site_id, from: '2026-03-09', to: '2026-03-13' })).problems.filter(p => p.kind === 'silent-hours')
  assert.deepEqual(found.map(p => p.name), ['shop.fern.example'])
  assert.match(found[0].detail, /shop\.fern\.example on 2026-03-12 from 10:15 to 15:00, when about \d+ visitors usually arrive \(UTC\), though the rest of the site was counted\. It can be a very quiet time or a tag that was missing/)
  const goal = await call('vane.stats.query', { site_id, goal: 'thanks', from: '2026-03-12', to: '2026-03-13' })
  assert.deepEqual([goal.value, goal.status, goal.reasons.map(r => r.code)], [0, 'partial', ['hours_silent']])
  const whole = await call('vane.stats.query', { site_id, goal: 'thanks', from: '2026-03-10', to: '2026-03-12' })
  assert.deepEqual([whole.value, whole.status], [0, 'complete'])

  // A program that reads the figures with a key gets the same word beside them, and none beside whole days.
  const key = (await (await a.form({ operation: 'apikey.create', kind: 'stats', label: 'Accountant', ['site_' + site_id]: 'on' }, a.owner)).text()).match(/data-api-key>(vane_k_[0-9a-f]{64})</)[1]
  const read = async (path, body) => (await a.request(path, { headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' }, ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}) })).json()
  const missing = /No page load arrived from shop\.fern\.example on 2026-03-12 from 10:15 to 15:00/
  assert.match((await read(`/api/v1/stats?site_id=${site_id}&from=2026-03-12&to=2026-03-13`)).notes.join(' '), missing)
  assert.match((await read('/api/v2/query', { site_id, metrics: ['visitors'], date_range: ['2026-03-12', '2026-03-12'] })).meta.notes.join(' '), missing)
  assert.match((await read('/api/v1/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'query_stats', arguments: { site_id, from: '2026-03-12', to: '2026-03-13' } } })).result.structuredContent.notes.join(' '), missing)
  assert.equal((await read(`/api/v1/stats?site_id=${site_id}&from=2026-03-10&to=2026-03-12`)).notes, undefined)
})
