import test from 'node:test'
import assert from 'node:assert/strict'
import { installation, browse } from './vane-helpers.mjs'
import { businessRing, companyAgent } from './agent-door/business.mjs'

const today = () => new Date().toISOString().slice(0, 10), tomorrow = () => new Date(Date.now() + 86400000).toISOString().slice(0, 10)

// A company's agent gets a new website counted: it learns what is missing, the people do their own parts, and only a visit
// that arrived ends the job.
test('A new site without a sitemap is counted once its editor and its owner have done what the agent handed them', async t => {
  const ring = await businessRing(), a = await installation({ vars: ring.vars })
  t.after(() => a.close())
  const call = await companyAgent(a, ring), state = { head: '', home: 200 }
  // Only a person adds a website, so an empty list says everything that person has to enter.
  const none = await call('vane.sites.list', {}, { scope: 'vane:read' })
  assert.deepEqual(none.sites, [])
  assert.match(none.next, /Add a site.*Website: .*Goals: .*Consent: .*legal choice.*Time zone.*Approve change/s)
  const origin = 'https://fern.example', site_id = await a.addSite({ consent: 'required', paths: [], goals: {} })
  assert.equal((await call('vane.sites.list', {}, { scope: 'vane:read' })).next, undefined)
  const page = () => `<!doctype html><html><head><title>Fern</title>${state.head}</head><body>Fern</body></html>`
  a.fixtureSites[origin] = async request => state.home === 301
    ? new Response(null, { status: 301, headers: { location: 'https://www.fern.example/invite/x7Kp9Q' } })
    : new URL(request.url).pathname === '/' && state.home === 200 ? new Response(page()) : new Response('No', { status: new URL(request.url).pathname === '/' ? state.home : 404 })
  const diagnose = () => call('vane.tracking.diagnose', { site_id, from: today(), to: tomorrow() }, { scope: 'vane:read' })
  const settings = async () => (await (await a.request('/api/vane/sites', { headers: { cookie: a.owner } })).json()).find(s => s.id === site_id)
  const tag = `<script defer src="${a.origin}/vane.js" data-site="${site_id}"></script>`

  // No page can be read: the tag still comes, with the address that failed and why.
  state.home = 503
  const unread = await diagnose()
  assert.equal(unread.inspectedPages, 0)
  assert.match(unread.unknown.join(' '), /https:\/\/fern\.example\/ answered HTTP 503/)
  assert.ok(unread.handover.request.includes(tag))
  assert.match(unread.handover.request, /did not read a page of the site \(https:\/\/fern\.example\/ answered HTTP 503\)/)

  // The site moved to an address Vane was not told about. Its owner has to allow it, and a private code in it is never repeated.
  const missing = answer => answer.handover?.missing.map(m => m.missing)
  state.home = 301
  const moved = await diagnose()
  assert.deepEqual(missing(moved), ['public address', 'allowed origin', 'tag', 'consent'])
  assert.match(moved.handover.request, /add https:\/\/www\.fern\.example to Extra allowed origins/)
  assert.equal(JSON.stringify(moved).includes('x7Kp9Q'), false)

  state.home = 200
  const first = await diagnose()
  assert.equal(first.inspectedPages, 1)
  assert.deepEqual(first.problems.map(p => p.kind), ['missing-script', 'consent-missing'])
  assert.equal(first.pageviews.count, null)
  // The harness serves Vane on this computer, which a live website cannot reach either.
  assert.deepEqual(missing(first), ['public address', 'tag', 'consent'])
  assert.ok(first.handover.request.includes(tag))
  // The legal choice stays the owner's: both answers are explained and neither is made.
  assert.match(first.handover.request, /legal choice.*must be asked, keep the setting.*need not be asked, change Consent/s)
  assert.equal((await settings()).config.consent, 'required')

  // Where Google Tag Manager runs, the same request names that way too, as an alternative.
  assert.doesNotMatch(first.handover.request, /Google Tag Manager/)
  state.head = "<script>j.src='https://www.googletagmanager.com/gtm.js?id='+i</script>"
  assert.match((await diagnose()).handover.request, /add Vane there instead, never both ways: import \S+\/connectors\/gtm\/template\.tpl/)

  // The website's editor adds the tag. It sends nothing, and the agent still says what is missing.
  state.head = tag
  const { context } = await browse(t, a, { get [origin + '/']() { return page() } }), visitor = await context.newPage()
  const configured = visitor.waitForResponse(r => r.url().includes('/api/vane/config/'))
  await visitor.goto(origin + '/')
  await configured
  const tagged = await diagnose()
  assert.equal(tagged.pageviews.count, null)
  assert.deepEqual(missing(tagged), ['public address', 'consent'])

  // The owner decides that visitors need not be asked, through Vane's own proposal and approval.
  const { config, name } = await settings()
  const proposed = await a.post('/api/vane/commands', { command: 'site.configure', input: { siteId: site_id, name, origin, config: { ...config, consent: 'not-required' } } }, a.owner)
  assert.equal(proposed.status, 201)
  assert.equal((await a.form({ operation: 'proposal.approve', id: (await proposed.json()).id }, a.owner)).status, 303)
  const collected = visitor.waitForResponse(r => r.url().endsWith('/api/vane/collect'))
  await visitor.goto(origin + '/')
  assert.equal((await collected).status(), 202)
  const counted = await diagnose()
  assert.equal(counted.pageviews.count, 1)
  // The agent recognises its own test visit: its page, to the minute and no finer.
  assert.equal(tagged.pageviews.newest, null)
  assert.equal(counted.pageviews.newest.page, '/')
  assert.match(counted.pageviews.newest.at, /^\d{4}-\d\d-\d\dT\d\d:\d\dZ$/)
  assert.ok(Math.abs(Date.now() - Date.parse(counted.pageviews.newest.at)) < 180000)
  assert.equal(counted.handover, undefined)
  assert.deepEqual(counted.problems, [])

  // A tag manager adds the tag, so the page's HTML has none while its visits arrive. Nobody is asked to add a second one.
  state.head = '<script src="/tags.js"></script>'
  const managed = await diagnose()
  assert.equal(managed.handover, undefined)
  assert.match(managed.problems[0].detail, /another script, such as a tag manager, may add the tag.*two tags count every page load twice/)
  assert.deepEqual(managed.draft.changes, [])

  // Without any other script the tag is simply gone, although a visit arrived an hour ago.
  state.head = '<script type="application/ld+json">{}</script>'
  assert.deepEqual(missing(await diagnose()), ['public address', 'tag'])
})

// No goal is not no sales, and a goal on an address the website never made would count anybody who opened it.
test('An agent sees what nobody measures as unknown, and learns that its goal address is no page of its own', async t => {
  const ring = await businessRing(), a = await installation({ vars: ring.vars })
  t.after(() => a.close())
  const origin = 'https://fern.example', site_id = await a.addSite({ paths: [], goals: {} }), state = { own: false, robots: null }
  const call = await companyAgent(a, ring), scope = 'vane:read vane:goals', html = text => `<html><head><title>${text}</title></head><body>${text}</body></html>`
  a.fixtureSites[origin] = async request => {
    const { pathname } = new URL(request.url)
    // The shared page uses the goal's own word, which must not make the goal's address look like a page of its own.
    return pathname === '/robots.txt' ? state.robots ? new Response(state.robots) : new Response('No', { status: 404 }) : new Response(html(state.own && pathname === '/thanks' ? 'We got it' : 'Fern says thanks'))
  }
  assert.equal((await a.collect(a.event(site_id))).status, 202)
  const query = (dimension, metrics) => call('vane.stats.query', { site_id, from: today(), to: tomorrow(), dimension, metrics }, { scope })
  const figures = ({ conversions, conversionRate, revenue, revenuePerVisitor }) => ({ conversions, conversionRate, revenue, revenuePerVisitor })
  for (const dimension of ['page', 'source', 'device']) {
    const read = await query(dimension, ['visits', 'conversion_rate'])
    assert.deepEqual(figures(read.breakdown[0]), { conversions: null, conversionRate: null, revenue: null, revenuePerVisitor: null }, dimension)
    assert.equal(read.results.conversion_rate, null)
    assert.match(read.not_measured.conversions, /No goal is set/)
    assert.match(read.not_measured.revenue, /No event sent an amount/)
  }
  const dashboard = await (await a.request(`/app/sites/${site_id}`, { headers: { cookie: a.owner } })).text()
  assert.match(dashboard, /No goal is set for this site, so nothing counts conversions\./)

  // One page load without an engagement signal has no known end: unknown at every door, never 0 seconds.
  const timed = await query('page', ['visits', 'bounce_rate', 'visit_duration'])
  assert.deepEqual(timed.results, { visits: 1, bounce_rate: 100, visit_duration: null })
  assert.match(timed.not_measured.visit_duration, /how long they lasted is unknown/)
  const [row] = timed.breakdown
  assert.deepEqual([row.averageDuration, row.medianDuration, row.averageTimeOnPage, row.medianTimeOnPage], [null, null, null, null])
  assert.match(dashboard, /No timed visits in this period\./)

  // A breakdown without visits says so.
  const browsers = await query('browser', ['visits', 'pageviews'])
  assert.equal(browsers.breakdown[0].visits, null)
  assert.equal(browsers.breakdown[0].pageviews, 1)
  assert.deepEqual(browsers.unavailable.map(u => u.metric), ['visits'])

  const save = async (mode, path) => {
    const { origin, site_version } = await call('vane.goals.list', { site_id }, { scope })
    return call('vane.goals.save', { site_id, origin, site_version, mode, goal: 'signup', rule: { kind: 'page', path }, idempotency_key: crypto.randomUUID() }, { scope })
  }
  const address = async () => (await call('vane.tracking.diagnose', { site_id, from: today(), to: tomorrow() }, { scope })).goals[0].address
  assert.match((await save('create', '/thanks')).address.detail, /Call vane\.tracking\.diagnose/)
  assert.deepEqual((await address()).looks_like, ['home page', 'invented address'])
  state.own = true
  assert.deepEqual((await address()).looks_like, [])
  await save('replace', '/docs/*')
  assert.equal((await address()).looks_like, null)

  // With a goal, nobody converting is a real zero.
  const now = await query('page', ['visits', 'conversion_rate'])
  assert.deepEqual(figures(now.breakdown[0]), { conversions: 0, conversionRate: 0, revenue: null, revenuePerVisitor: null })
  assert.equal(now.not_measured.conversions, undefined)

  // A thank-you page is often closed to crawlers. Until a visit to it is counted, the check says that nobody saw its tag.
  state.robots = 'User-agent: *\nDisallow: /welcome\n'
  await save('replace', '/welcome')
  const check = () => call('vane.tracking.diagnose', { site_id, from: today(), to: tomorrow() }, { scope }), unseen = /Goal page\(s\) neither read here nor counted.*\/welcome/
  const before = await check()
  assert.match(before.unknown.join(' '), unseen)
  assert.doesNotMatch(before.unknown.join(' '), /[A-Z]+-\d{3}/, 'no internal codes in an answer to a stranger')
  // One visit opens the page twice: two page loads, one sign-up, in every read.
  for (const path of ['/', '/welcome', '/welcome']) assert.equal((await a.collect(a.event(site_id, { path }))).status, 202)
  const after = await check(), { count, visits } = after.goals[0]
  assert.doesNotMatch(after.unknown.join(' '), unseen)
  assert.deepEqual([count, visits], [2, 1])
  const goal = await call('vane.stats.query', { site_id, goal: 'signup', from: today(), to: tomorrow() }, { scope })
  assert.equal(goal.value, 1)
  // Every page of the visit has a row, and no status claims to know who was never counted.
  const pages = await query('page', ['visits', 'conversion_rate'])
  assert.ok(pages.breakdown.reduce((sum, row) => sum + row.conversions, 0) > 1)
  assert.match(pages.rows_overlap, /entry_page/)
  assert.equal((await query('source', ['visits'])).rows_overlap, undefined)
  // A crawler left out is no gap in what people did, so a funnel does not call itself partial for it.
  assert.equal((await a.request('/api/vane/collect', { method: 'POST', headers: { origin, 'content-type': 'application/json', 'user-agent': 'Googlebot/2.1' }, body: JSON.stringify(a.event(site_id)) })).status, 403)
  const steps = await call('vane.stats.query', { site_id, dimension: 'funnel', steps: ['/', 'goal:signup'], from: today(), to: tomorrow() }, { scope })
  assert.deepEqual([steps.reasons.includes('exclusions'), steps.funnels[0].steps.map(s => s.count)], [false, [1, 1]])
  for (const read of [pages, goal]) assert.match(read.coverage.never_counted, /Do Not Track.*blocks the script.*own records/)
})

test('Diagnose and the statistics count the same visits with a goal when people come back during the day', async t => {
  const ring = await businessRing(), a = await installation({ vars: ring.vars })
  t.after(() => a.close())
  await a.clock(Date.parse('2026-03-10T09:00Z'))
  const site_id = await a.addSite({ paths: [], goals: { inquiry: '/thanks' }, timeZone: 'UTC' }), call = await companyAgent(a, ring)
  for (const at of ['10:00', '14:00', '14:01', '18:00']) for (const person of [1, 2]) {
    await a.clock(Date.parse(`2026-03-10T${at}Z`))
    assert.equal((await a.post('/api/vane/collect', a.event(site_id, { path: '/thanks' }), '', { origin: 'https://fern.example', 'cf-connecting-ip': '203.0.113.' + person })).status, 202)
  }
  await a.clock(Date.parse('2026-03-12T09:00Z'))
  const day = { site_id, from: '2026-03-10', to: '2026-03-11' }, [goal] = (await call('vane.tracking.diagnose', day)).goals, read = await call('vane.stats.query', { ...day, goal: 'inquiry' })
  assert.deepEqual([goal.count, goal.visits, read.value], [8, 6, 6], 'two people, three visits each')
})

test('A goal on a hostname whose tag went missing is not a real zero, and diagnose names the hostname', async t => {
  const ring = await businessRing(), a = await installation({ vars: ring.vars })
  t.after(() => a.close())
  const shop = 'https://shop.fern.example'
  await a.clock(Date.parse('2026-03-01T09:00Z'))
  const site_id = await a.addSite({ paths: [], goals: {}, origins: [shop], timeZone: 'UTC', currency: 'EUR', customGoals: { order: { event: 'purchase', revenue: true, currency: 'EUR' } } }), call = await companyAgent(a, ring)
  const load = async (origin, extra = {}) => { const event = a.event(site_id, extra); assert.equal((await a.collect(event, origin)).status, 202); return event.id }
  // Six page loads a day on each hostname and one order in the shop. The shop's tag is gone on 6 and 7 March.
  for (let day = 1; day <= 8; day++) {
    await a.clock(Date.parse(`2026-03-0${day}T12:00Z`))
    for (let n = 0; n < 6; n++) await load('https://fern.example')
    if (day === 5) assert.equal((await a.form({ operation: 'report.subscribe', siteId: site_id, frequency: 'weekly', weekday: '1', hour: '8' }, a.owner)).status, 303)
    if (day === 6 || day === 7) continue
    // Five visitors in the shop, and one more who orders.
    for (let n = 1; n <= 5; n++) assert.equal((await a.post('/api/vane/collect', a.event(site_id), '', { origin: shop, 'cf-connecting-ip': `203.0.113.${n}` })).status, 202)
    const page = await load(shop, { path: '/thanks' })
    assert.equal((await a.post('/api/vane/custom', { id: crypto.randomUUID(), siteId: site_id, page, name: 'purchase', consent: 'not-required', revenue: { amount: 20, currency: 'EUR' } }, '', { origin: shop })).status, 202)
  }
  await a.clock(Date.parse('2026-03-09T09:00Z'))
  const read = (from, to, extra = { goal: 'order' }) => call('vane.stats.query', { site_id, from, to, ...extra })
  const gap = await read('2026-03-06', '2026-03-08'), whole = await read('2026-03-04', '2026-03-06')
  assert.deepEqual([gap.value, gap.status, gap.reasons.map(r => r.code)], [0, 'partial', ['hostname_silent']])
  assert.match(gap.reasons[0].detail, /shop\.fern\.example on 2026-03-06, 2026-03-07, though others were counted/)
  assert.deepEqual([whole.value, whole.status], [2, 'complete'])
  // A count above 0 is no whole one when days are missing from it.
  const partly = await read('2026-03-04', '2026-03-09')
  assert.deepEqual([partly.value, partly.status, partly.reasons.map(r => r.code)], [3, 'partial', ['hostname_silent']])
  assert.match(partly.reasons[0].detail, /shop\.fern\.example on 2026-03-06, 2026-03-07, .* what was done then is not in this count/)
  // Such a gap lowers a goal by itself, so it is no verdict on the goal.
  const { comparison } = await read('2026-03-06', '2026-03-08', { goal: 'order', compare: 'previous' })
  assert.equal(comparison.verdict, 'inconclusive')
  assert.ok(comparison.reasons.includes('hostname_silent'))
  const silent = async (from, to) => (await call('vane.tracking.diagnose', { site_id, from, to })).problems.filter(p => p.kind === 'silent-hostname')
  const [problem, ...more] = await silent('2026-03-02', '2026-03-09')
  assert.deepEqual([problem.name, more, await silent('2026-03-02', '2026-03-06')], ['shop.fern.example', [], []])
  assert.match(problem.detail, /2026-03-06, 2026-03-07.*Write a note on the chart for that time\. A recorded tracking outage would take those days of the other addresses out/)
  assert.match((await call('vane.tracking.diagnose', { site_id, from: '2026-03-02', to: '2026-03-09' })).unknown.join(' '), /Only pages of fern\.example were opened, not those of shop\.fern\.example/)
  assert.match(JSON.stringify(await call('vane.stats.query', { site_id, from: '2026-03-02', to: '2026-03-09', metrics: ['visits'], filters: ['entry_page:is:/'] })), /could not read a filter.*entry:is:/)
  // The people who read the report by mail learn it too: their totals look whole.
  await a.scheduled()
  assert.match(a.sentMail.at(-1).text, /No page load arrived from shop\.fern\.example on 2026-03-06, 2026-03-07, though the rest of the site was counted\./)
  // Rows of hostnames overlap, and money sent under the old product's own spelling is named, not called missing.
  assert.match((await read('2026-03-04', '2026-03-06', { dimension: 'hostname', metrics: ['visits'] })).rows_overlap, /every hostname it opened/)
  const money = await read('2026-03-04', '2026-03-06', { metrics: ['visits', 'purchase_value'] })
  assert.deepEqual([money.status, money.reasons.includes('purchase_named_otherwise')], ['no_source', true])
  assert.match(money.next, /2 event\(s\) named purchase arrived/)
})

test('A page whose tag went missing is named to the agent and in the report mail, a page empty for one day is not', async t => {
  const ring = await businessRing(), a = await installation({ vars: ring.vars })
  t.after(() => a.close())
  await a.clock(Date.parse('2026-03-01T09:00Z'))
  const site_id = await a.addSite({ paths: [], goals: { booked: '/booked' }, timeZone: 'UTC' }), call = await companyAgent(a, ring)
  // Two pages with five loads a day each. /winter sends nothing on 9 and 10 March, /summer nothing on 8 March.
  for (let day = 1; day <= 11; day++) {
    await a.clock(Date.parse(`2026-03-${String(day).padStart(2, '0')}T12:00Z`))
    if (day === 9) assert.equal((await a.form({ operation: 'report.subscribe', siteId: site_id, frequency: 'daily', weekday: '1', hour: '8' }, a.owner)).status, 303)
    const paths = ['/', ...(day === 9 || day === 10 ? [] : ['/winter']), ...(day === 8 ? [] : ['/summer'])]
    for (const path of paths) for (let n = 0; n < 5; n++) assert.equal((await a.collect(a.event(site_id, { path }), 'https://fern.example')).status, 202)
    await a.clock(Date.parse(`2026-03-${String(day + 1).padStart(2, '0')}T08:30Z`))
    await a.scheduled()
  }
  const silent = async (from, to) => (await call('vane.tracking.diagnose', { site_id, from, to })).problems.filter(p => p.kind === 'silent-page')
  const [problem, ...more] = await silent('2026-03-05', '2026-03-12')
  assert.deepEqual([problem.name, more, await silent('2026-03-05', '2026-03-10')], ['fern.example/winter', [], []])
  assert.match(problem.detail, /on 2026-03-09, 2026-03-10, though.*without the campaign that brought them/)
  const told = a.sentMail.filter(m => /daily report/.test(m.subject)).map(m => [/daily report, (\S+)/.exec(m.subject)[1], /No page load arrived from (.*?), though/.exec(m.text)?.[1].replaceAll('\u200b', '') ?? null])
  assert.deepEqual(told, [['2026-03-09', null], ['2026-03-10', 'fern.example/winter on 2026-03-09, 2026-03-10'], ['2026-03-11', null]])
  assert.match(a.sentMail.at(-1).text, /Goals:\n- booked: 0\n/, 'a goal nobody reached stays in the list')
})

test('A page that passes the visitor consent on is counted with the setting unchanged', async t => {
  const ring = await businessRing(), a = await installation({ vars: ring.vars })
  t.after(() => a.close())
  const origin = 'https://fern.example', site_id = await a.addSite({ consent: 'required', paths: [], goals: {} })
  const call = await companyAgent(a, ring), html = `<head><script>window.vaneConsent=true</script><script defer src="${a.origin}/vane.js" data-site="${site_id}"></script></head>`
  a.fixtureSites[origin] = async request => new URL(request.url).pathname === '/' ? new Response(html) : new Response('No', { status: 404 })
  const diagnose = () => call('vane.tracking.diagnose', { site_id, from: today(), to: tomorrow() })
  assert.deepEqual((await diagnose()).problems, [])
  const { context } = await browse(t, a, { [origin + '/']: html }), visitor = await context.newPage()
  const collected = visitor.waitForResponse(r => r.url().endsWith('/api/vane/collect'))
  await visitor.goto(origin + '/')
  assert.equal((await collected).status(), 202)
  assert.equal((await diagnose()).pageviews.count, 1)
})
