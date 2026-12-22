import test from 'node:test'
import assert from 'node:assert/strict'
import { installation } from './harness.mjs'
import { businessRing, companyAgent } from './agent-door/business.mjs'

const at = text => Date.parse(text)
const codes = answer => answer.reasons?.map(reason => reason.code) ?? []
const browser = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15'

// A company agent reads a site's goal outcomes through its own door (/mcp, vane.stats.query with `goal`) over a
// [from,to) UTC window: qualified visits, signups, first usable results and exports, each with status, as-of, rule
// revision, coverage, numerator/denominator and sources. Synthetic traffic only; the Business is a local key ring.
test('a company agent reads goal outcomes with an honest status over a UTC window', async () => {
  const ring = await businessRing(), a = await installation({ vars: ring.vars })
  try {
    await a.clock(at('2026-03-01T09:00:00Z'))
    const goals = { goals: { qualified: '/pricing' }, customGoals: { signup: { event: 'Signup', revenue: false, currency: 'USD' }, 'first-result': { event: 'First usable result', revenue: false, currency: 'USD' }, export: { event: 'Export completed', revenue: false, currency: 'USD' } } }
    const site = { name: 'Fern Studio', origin: 'https://fern.example', paths: ['/', '/pricing'], consent: 'not-required', sampleRate: 100, retentionDays: 90, timeZone: 'UTC', ...goals }
    const id = await a.addSite(site), other = await a.addSite({ name: 'Other', origin: 'https://other.example', paths: ['/'], goals: {} })
    assert.equal((await a.form({ operation: 'team.invite', email: 'viewer@example.test', role: 'viewer', scope: 'selected', ['site_' + other]: 'on' }, a.owner)).status, 303)
    await a.accept('viewer@example.test')
    const call = await companyAgent(a, ring, { team: ['viewer@example.test'] })
    const read = (goal, from, to) => call('vane.stats.query', { site_id: id, goal, from, to })

    let answer = await read('signup', '2026-03-01', '2026-03-02')
    assert.equal(answer.status, 'no_source'); assert.equal(answer.value, null); assert.deepEqual(codes(answer), ['collection_not_started'])

    const load = async (when, visitor, path, source) => {
      await a.clock(at(when))
      const event = a.event(id, { path, source })
      const response = await a.post('/api/vane/collect', event, '', { origin: site.origin, 'cf-connecting-ip': `203.0.113.${visitor}`, 'user-agent': browser })
      assert.equal(response.status, 202, await response.clone().text())
      return event.id
    }
    const happen = async (when, page, name, eventId = crypto.randomUUID()) => {
      await a.clock(at(when))
      return (await a.post('/api/vane/custom', { id: eventId, siteId: id, page, name, consent: 'not-required' }, '', { origin: site.origin })).status
    }
    await load('2026-03-02T10:00:00Z', 1, '/', 'search.example')
    await load('2026-03-03T00:00:00.000Z', 1, '/pricing', 'search.example') // the window's first instant (the test clock then runs on): in
    const second = await load('2026-03-03T00:05:00Z', 1, '/pricing', 'search.example') // same visit
    const s1 = crypto.randomUUID()
    assert.equal(await happen('2026-03-03T00:05:00Z', second, 'Signup', s1), 202)
    assert.equal(await happen('2026-03-03T00:06:00Z', second, 'Signup', s1), 200) // the producer's retry: once
    const b = await load('2026-03-04T12:00:00Z', 2, '/pricing', 'news.example')
    assert.equal(await happen('2026-03-04T12:01:00Z', b, 'Signup'), 202)
    const late = await load('2026-03-04T23:59:59Z', 2, '/', 'news.example') // a new visit, the window's last second
    assert.equal(await happen('2026-03-04T23:59:59Z', late, 'First usable result'), 202)
    const c = await load('2026-03-05T00:00:00.000Z', 3, '/pricing', 'search.example') // on `to`: out
    assert.equal(await happen('2026-03-05T00:00:00.000Z', c, 'Signup'), 202)
    await a.clock(at('2026-03-10T08:00:00Z'))

    const qualified = await read('qualified', '2026-03-03', '2026-03-05')
    assert.equal(qualified.status, 'complete', JSON.stringify(qualified))
    assert.deepEqual({ window: qualified.window, as_of: qualified.as_of.slice(0, 16), value: qualified.value, numerator: qualified.numerator, denominator: qualified.denominator, unit: qualified.definition.unit, rule: qualified.definition.rule, revision: qualified.definition.revision, by_source: qualified.by_source },
      { window: { from: '2026-03-03T00:00:00.000Z', to: '2026-03-05T00:00:00.000Z', time_zone: 'UTC', end: 'exclusive' }, as_of: '2026-03-10T08:00', value: 2, numerator: 2, denominator: 3, unit: 'visits', rule: { kind: 'page', path: '/pricing' }, revision: 1,
        by_source: [{ source: 'news.example', value: 1 }, { source: 'search.example', value: 1 }] })
    const signups = await read('signup', '2026-03-03', '2026-03-05')
    assert.deepEqual([signups.status, signups.value, signups.definition.unit, signups.by_source], ['complete', 2, 'events', [{ source: 'news.example', value: 1 }, { source: 'search.example', value: 1 }]])
    const first = await read('first-result', '2026-03-03', '2026-03-05')
    assert.deepEqual([first.status, first.value], ['complete', 1])
    const exports = await read('export', '2026-03-03', '2026-03-05')
    assert.deepEqual([exports.status, exports.value, exports.denominator, codes(exports)], ['partial', 0, 3, ['goal_never_recorded']]) // nothing shows the product sends it
    await a.clock(at('2026-03-05T00:01:00Z'))
    assert.equal(await happen('2026-03-05T00:01:00Z', c, 'Export completed'), 202)
    await a.clock(at('2026-03-10T08:00:00Z'))
    const zero = await read('export', '2026-03-03', '2026-03-05')
    assert.deepEqual([zero.status, zero.value, zero.numerator, zero.denominator, codes(zero), zero.coverage.first_recorded_day], ['complete', 0, 0, 3, [], '2026-03-05']) // a real zero

    answer = await read('trial', '2026-03-03', '2026-03-05')
    assert.deepEqual([answer.status, answer.value, codes(answer)], ['no_source', null, ['goal_not_configured']])
    answer = await read('signup', '2026-03-01', '2026-03-03')
    assert.deepEqual([answer.status, answer.value, codes(answer)], ['partial', 0, ['rule_started', 'collection_started']])
    answer = await read('signup', '2026-03-03', '2026-03-12')
    assert.deepEqual([answer.status, answer.value, codes(answer), answer.coverage.counted.to.slice(0, 16)], ['partial', 3, ['window_open'], '2026-03-10T08:00'])

    // A new rule revision applies from its approval; the earlier window keeps the revision it was counted under.
    const proposed = await a.post('/api/vane/commands', { command: 'site.configure', input: { ...site, siteId: id, customGoals: { ...goals.customGoals, signup: { event: 'Signup', revenue: false, currency: 'USD', props: { plan: 'pro' } } } } }, a.owner)
    assert.equal(proposed.status, 201, await proposed.clone().text())
    assert.equal((await a.form({ operation: 'proposal.approve', id: (await proposed.json()).id }, a.owner)).status, 303)
    answer = await read('signup', '2026-03-03', '2026-03-05')
    assert.deepEqual([answer.status, answer.value, answer.definition.revision, answer.definition.current_revision], ['complete', 2, 1, 2])
    answer = await read('signup', '2026-03-09', '2026-03-11')
    assert.deepEqual([answer.status, answer.definition.revision, answer.definition.since.slice(0, 16), codes(answer)], ['partial', 2, '2026-03-10T08:00', ['rule_changed', 'window_open', 'goal_never_recorded']]) // matches of the old rule prove nothing about this one

    // A sponsor who may not open the site is refused, with no figure in the answer.
    const denied = await call.as('viewer@example.test')('vane.stats.query', { site_id: id, goal: 'signup', from: '2026-03-03', to: '2026-03-05' })
    assert.deepEqual([denied.isError, denied.error], [true, 'forbidden'])
    assert.doesNotMatch(JSON.stringify(denied), /"value"|numerator|by_source/)

    // A read that cannot finish says so and gives no number.
    await a.inspectDb.prepare('ALTER TABLE vane_admission RENAME TO vane_admission_away').run()
    answer = await read('signup', '2026-03-03', '2026-03-05')
    assert.deepEqual([answer.status, answer.value, codes(answer)], ['read_failed', null, ['read_failed']])
    await a.inspectDb.prepare('ALTER TABLE vane_admission_away RENAME TO vane_admission').run()
    assert.equal((await read('signup', '2026-03-03', '2026-03-05')).status, 'complete')
  } finally { await a.close() }
})

test('a new site gives an agent no false zero, and a goal comparison says when it can answer', async t => {
  const ring = await businessRing(), a = await installation({ vars: ring.vars })
  t.after(() => a.close())
  await a.clock(at('2026-03-01T12:00Z'))
  const site = { paths: [], goals: { inquiry: '/thanks' }, timeZone: 'UTC', excludeIps: ['203.0.113.200'] }, site_id = await a.addSite(site)
  const call = await companyAgent(a, ring), query = args => call('vane.stats.query', { site_id, ...args })
  const send = async (when, visitor, path, agent = browser) => {
    await a.clock(at(when))
    return (await a.post('/api/vane/collect', a.event(site_id, { path }), '', { origin: 'https://fern.example',
      'user-agent': agent, 'cf-connecting-ip': '203.0.113.' + visitor })).status
  }
  assert.equal(await send('2026-03-01T12:01Z', 9, '/', 'HeadlessChrome/140'), 403)
  assert.equal(await send('2026-03-01T12:02Z', 200, '/'), 403)
  const empty = await query({ period: 'today', metrics: ['visits'] })
  assert.deepEqual([empty.status, empty.results.visits, empty.previous.visits, empty.compare.status], ['no_source', null, null, 'no_source'])
  const checked = await call('vane.tracking.diagnose', { site_id, from: '2026-03-01', to: '2026-03-02' })
  assert.deepEqual([checked.pageviews.count, checked.excluded], [null, [{ reason: 'bot', count: 1 }, { reason: 'excluded-ip', count: null }]]) // the agent's own check, and never one person

  // 20 visits in each week. Two reach the goal in the first and fifteen in the second.
  for (const [day, converted] of [['2026-03-03', 2], ['2026-03-10', 15]]) for (let n = 0; n < 20; n++) {
    assert.equal(await send(day + 'T12:00Z', n + 1, '/'), 202)
    if (n < converted) assert.equal(await send(day + 'T12:01Z', n + 1, '/thanks'), 202)
  }
  await a.clock(at('2026-03-24T12:00Z'))
  const week = { goal: 'inquiry', from: '2026-03-10', to: '2026-03-17', compare: 'previous' }
  const helped = await query(week)
  assert.deepEqual([helped.value, helped.comparison.previous.value, helped.comparison.verdict, helped.comparison.difference], [15, 2, 'higher', 0.65])
  assert.ok(helped.comparison.interval_95[0] > 0)
  const verdict = async args => { const { comparison } = await query({ ...week, ...args }); return [comparison.verdict, comparison.reasons] }
  assert.deepEqual(await verdict({ from: '2026-03-09', to: '2026-03-16' }), ['inconclusive', ['weekdays_differ']]) // collection began on the baseline's second day
  const before = await query({ goal: 'inquiry', from: '2026-03-01', to: '2026-03-03' })
  assert.deepEqual([before.status, before.value, codes(before)], ['no_source', null, ['rule_started', 'collection_started']])
  assert.deepEqual(await verdict({ filters: ['entry:is:/missing'] }), ['inconclusive', ['too_few_visits']])
  assert.deepEqual(await verdict({ from: '2026-03-10', to: '2026-03-16', compare: 'custom', compare_from: '2026-03-03', compare_to: '2026-03-09' }), ['higher', []])
  assert.deepEqual(await verdict({ from: '2026-03-23', to: '2026-03-30' }), ['inconclusive', ['no_page_loads', 'window_open', 'too_few_visits']])
  for (const args of [{ compare: 'year' }, { compare_from: '2026-03-02' }, { period: '7d' }]) assert.equal((await query({ ...week, ...args })).error, 'dimension')

  // A page changed mid-week in another tool. Vane picks whole weeks around the instant it went live and leaves that
  // day out. What the website accepted is judged apart from the attempts the goal counts.
  const around = (changed_at, more) => query({ goal: 'inquiry', compare: 'change', changed_at, ...more })
  const live = '2026-03-08T22:10:00-07:00', changed = (await around(live, { received: { measured: 3, compared: 2 } })).comparison
  assert.deepEqual([changed.verdict, changed.reasons, changed.previous.window.from.slice(0, 10), changed.previous.window.to.slice(0, 10), changed.change.at, changed.change.judgeable_from],
    ['inconclusive', ['weekdays_differ'], '2026-03-02', '2026-03-09', '2026-03-09T05:10:00.000Z', '2026-03-17T00:00:00.000Z']) // collection began on the baseline's second day
  // Its visits cannot carry a count of the whole week either.
  assert.deepEqual([changed.received.verdict, changed.received.reasons], ['inconclusive', ['weekdays_differ', 'collection_started']])
  const midnight = received => around('2026-03-10T00:00:00Z', { received }).then(r => r.comparison)
  const accepted = await midnight({ measured: 3, compared: 2 })
  assert.deepEqual([accepted.verdict, accepted.received.verdict, accepted.received.difference], ['higher', 'no_detectable_difference', 0.05])
  assert.deepEqual((await midnight({ measured: 21, compared: 2 })).received.reasons, ['received_exceeds_visits'])
  assert.equal((await around('2026-02-30T00:00:00Z')).error, 'changed_at')
  // Asking for the site's dates on a UTC site changes no figure. Only a goal can be read over UTC dates.
  const own = await around('2026-03-10T00:00:00Z', { dates: 'site' })
  assert.deepEqual([own.dates, own.numerator, own.denominator, own.comparison.change.judgeable_from], ['site', 15, 20, '2026-03-17T00:00:00.000Z'])
  assert.equal((await query({ from: '2026-03-09', to: '2026-03-16', dates: 'utc' })).error, 'window')
  const early = await around('2026-03-24T05:00:00Z')
  assert.deepEqual([early.status, early.value, early.comparison.verdict, early.comparison.reasons.includes('window_open'), early.comparison.change.judgeable_from], ['no_source', null, 'inconclusive', true, '2026-04-01T00:00:00.000Z'])
  assert.equal((await around('2026-03-25T00:00:00Z')).error, 'changed_at')
  assert.equal((await around(live, { filters: ['entry:is:/'], received: { measured: 3, compared: 2 } })).error, 'received')
  assert.equal((await around(live, { from: '2026-03-10', to: '2026-03-17' })).error, 'dimension')
  assert.equal((await query({ compare: 'change', changed_at: live })).error, 'compare')
  assert.deepEqual((await query({ goal: 'inquiry', from: '2026-03-09', to: '2026-03-16', dimension: 'entry_page' })).breakdown, [{ value: '/', numerator: 15, denominator: 20, rate: 0.75 }])

  // The tag stopped sending: an ordinary zero on a site that used to work, against a week with traffic.
  const silent = await query({ from: '2026-03-16', to: '2026-03-23', metrics: ['visits'] })
  assert.deepEqual([silent.status, silent.reasons, silent.results.visits, silent.previous.visits, silent.compare.status], ['partial', ['no_page_loads'], 0, 20, 'recorded'])

  // A better form in the week a post takes off: only the visits that saw the form can judge it.
  for (const [day, converted, readers] of [['2026-03-31', 3, 0], ['2026-04-07', 12, 60]]) {
    for (let n = 0; n < 20; n++) {
      assert.equal(await send(day + 'T12:00Z', n + 1, '/'), 202)
      assert.equal(await send(day + 'T12:01Z', n + 1, '/start'), 202)
      if (n < converted) assert.equal(await send(day + 'T12:02Z', n + 1, '/thanks'), 202)
    }
    for (let n = 0; n < readers; n++) assert.equal(await send(day + 'T15:00Z', n + 101, '/post'), 202)
  }
  await a.clock(at('2026-04-14T12:00Z'))
  const launch = { goal: 'inquiry', from: '2026-04-06', to: '2026-04-13', compare: 'previous' }
  const diluted = await query(launch), form = await query({ ...launch, filters: ['page:is:/start'] })
  assert.deepEqual([diluted.numerator, diluted.denominator, diluted.comparison.verdict], [12, 80, 'no_detectable_difference'])
  assert.deepEqual([form.numerator, form.denominator, form.comparison.previous.denominator, form.comparison.verdict], [12, 20, 20, 'higher'])
  const others = await query({ ...launch, filters: ['page:is_not:/start'] })
  assert.deepEqual([others.numerator, others.denominator], [0, 60])
  for (const args of [{ filters: ['page:is:/start?x=1'] }, { filters: ['page:contains:/start'] }]) assert.equal((await query({ ...launch, ...args })).error, 'filter')

  // Counting different activity in the two weeks is not a result.
  await a.clock(at('2026-03-15T12:00Z'))
  const proposed = await a.post('/api/vane/commands', { command: 'site.configure', input: { name: 'Fern Studio', origin: 'https://fern.example', consent: 'required', sampleRate: 100, retentionDays: 90, ...site, siteId: site_id } }, a.owner)
  assert.equal(proposed.status, 201, await proposed.clone().text())
  assert.equal((await a.form({ operation: 'proposal.approve', id: (await proposed.json()).id }, a.owner)).status, 303)
  await a.clock(at('2026-04-14T12:00Z'))
  assert.deepEqual(await verdict({}), ['inconclusive', ['collection_settings_changed']])
  // Once only consenting visits are counted, they cannot carry a count of everything the website accepted.
  const agreed = (await query({ ...launch, received: { measured: 12, compared: 3 } })).comparison
  assert.deepEqual([agreed.verdict, agreed.received.verdict, agreed.received.reasons, agreed.received.difference], ['no_detectable_difference', 'inconclusive', ['consent_required'], 0])
})

test('a company agent separates entry campaigns, consented return steps and completed actions', async t => {
  const ring = await businessRing(), a = await installation({ vars: ring.vars })
  t.after(() => a.close())
  await a.clock(at('2026-03-01T12:00Z'))
  const site_id = await a.addSite({ paths: [], goals: {}, consentedVisitors: true, timeZone: 'UTC',
    customGoals: { signup: { event: 'Signup', currency: 'USD', revenue: false } } })
  const call = await companyAgent(a, ring)
  const query = args => call('vane.stats.query', { site_id, from: '2026-03-02', to: '2026-03-04', ...args })
  const consented = { id: crypto.randomUUID(), createdAt: at('2026-03-02T21:00Z') }
  const load = async (time, path, extra = {}) => {
    await a.clock(at(time))
    const event = a.event(site_id, { path, consented, consent: 'granted', source: 'direct', campaign: 'none', ...extra })
    assert.equal((await a.collect(event)).status, 202)
    return event.id
  }
  await load('2026-03-02T23:10Z', '/offer', { utm: { source: 'newsletter' }, campaign: 'winter' })
  await load('2026-03-02T23:15Z', '/pricing')
  await load('2026-03-02T23:50Z', '/review', { utm: { source: 'partner' }, campaign: 'review' })
  const page = await load('2026-03-03T00:02Z', '/start')
  const signup = id => a.post('/api/vane/custom', { id, siteId: site_id, page, name: 'Signup', consent: 'granted' }, '', { origin: 'https://fern.example' })
  const id = crypto.randomUUID()
  for (const [key, status] of [[id, 202], [id, 200], [crypto.randomUUID(), 202]]) assert.equal((await signup(key)).status, status)
  await load('2026-03-03T01:00Z', '/start', { consented: undefined, consent: 'not-required' })
  await a.clock(at('2026-03-04T08:00Z'))
  const goal = 'signup', filters = ['utm_campaign:is:winter']
  const winter = await query({ goal, filters }), direct = await query({ goal, filters: ['source:is:direct'] })
  assert.deepEqual([winter.value, winter.denominator, winter.by_source, direct.value, direct.denominator], [0, 1, [], 2, 2])
  const credit = await query({ goal, from: '2026-03-03', dimension: 'consentedAttribution' })
  assert.deepEqual(credit.attribution.rows.map(r => [r.source, r.utm_campaign, r.conversions]), [['newsletter', 'winter', 1], ['partner', 'review', 1]])
  const flow = await query({ dimension: 'funnel', steps: ['/offer', '/pricing', '/start', 'goal:signup'], filters })
  assert.deepEqual(flow.funnels.map(f => f.steps.map(s => s.count)), [[1, 1, 0, 0], [1, 1, 1, 1]])
  assert.ok((await query({ goal, dimension: 'page' })).isError)
})

test('a company agent compares checkout steps and goal visits by landing page within a campaign and device', async t => {
  const ring = await businessRing(), a = await installation({ vars: ring.vars })
  t.after(() => a.close())
  await a.clock(at('2026-03-01T12:00Z'))
  const steps = ['/checkout', '/review', 'goal:signup']
  const site_id = await a.addSite({ paths: [], timeZone: 'UTC', consentedVisitors: true, excludeIps: '198.51.100.0/24',
    funnels: [{ name: 'join', steps }] })
  let now = at('2026-03-02T12:00Z')
  const mobile = 'Mozilla/5.0 (iPhone) Mobile/15E148 Safari/604.1'
  const visit = async (n, paths, campaign = 'winter', consented, agent = mobile) => {
    for (const [i, path] of paths.entries()) {
      await a.clock(now += 10000)
      const event = a.event(site_id, { path, campaign: i ? 'none' : campaign, source: 'direct',
        consent: consented ? 'granted' : 'not-required', consented })
      const response = await a.post('/api/vane/collect', event, '', { origin: 'https://fern.example',
        'user-agent': agent, 'cf-connecting-ip': n ? '203.0.113.' + n : '198.51.100.2' })
      assert.equal(response.status, n ? 202 : 403)
    }
  }
  const finish = ['/checkout', '/review', '/thanks']
  await visit(1, ['/guide', '/offer', '/checkout', ...finish, '/thanks'])
  await visit(2, ['/guide', '/checkout'])
  await visit(3, ['/offer', ...finish])
  await visit(4, ['/offer', ...finish])
  await visit(5, ['/offer', '/thanks'])
  await visit(6, ['/guide', ...finish], 'summer')
  await visit(7, ['/guide', ...finish], 'winter', undefined, browser)
  await visit(0, ['/guide'])
  const consented = { id: crypto.randomUUID(), createdAt: now }
  await visit(8, ['/guide', '/checkout'], 'winter', consented)
  now = at('2026-03-03T12:00Z')
  await visit(8, ['/review', '/thanks'], 'none', consented)
  await a.clock(at('2026-03-04T12:00Z'))

  const call = await companyAgent(a, ring)
  const range = { site_id, from: '2026-03-02', to: '2026-03-04' }
  const query = args => call('vane.stats.query', { ...range, ...args })
  const goal = { goal: 'signup', unit: 'visits' }
  for (const [entry, ordered, linked, converted] of [
    ['entry:is:/guide', [3, 1, 1], [1, 1, 1], 1],
    ['entry:is:/offer', [2, 2, 2], [0, 0, 0], 3],
    ['entry:is_not:/guide', [2, 2, 2], [0, 0, 0], 3],
  ]) {
    const filters = ['utm_campaign:is:winter', 'device:is:mobile', entry]
    const params = new URLSearchParams({ siteId: site_id, from: range.from, to: range.to })
    for (const filter of filters) params.append('filter', filter)
    const report = await (await a.request('/api/vane/summary?' + params, { headers: { cookie: a.owner } })).json()
    assert.deepEqual([report.funnels[0].steps.map(s => s.visits), report.converters, report.visits], [ordered, converted, 3])
    const flow = await query({ dimension: 'funnel', steps, filters })
    assert.deepEqual(flow.filters, filters)
    assert.deepEqual(flow.funnels.map(f => f.steps.map(s => s.count)), [ordered, linked])
    const outcome = await query({ ...goal, filters })
    assert.deepEqual(outcome.filters, filters)
    assert.deepEqual([outcome.status, outcome.numerator, outcome.denominator], ['complete', converted, 3])
  }
  const filters = ['utm_content:is:hero']
  assert.equal((await query({ ...goal, filters })).error, 'filter')
  assert.equal((await query({ dimension: 'funnel', steps, filters })).error, 'filter')
  const refused = await query({ ...goal, dimension: 'browser' })
  assert.equal(refused.error, 'dimension')
  assert.match(refused.result.content[0].text, /With goal use source, .*utm_content, entry_page/)
  for (const filter of ['entry:contains:guide', 'entry:is:/guide*', 'entry:is://fern.example', 'entry:is:/guide?q=x',
    'entry:is:/guide#top', 'entry:is:/orders/123456', 'entry:is:/user%40example.test']) {
    assert.equal((await query({ ...goal, filters: [filter] })).error, 'filter')
  }
})

test('goal and funnel entry filters accept the stored result of the first matching rewrite', async t => {
  const ring = await businessRing(), a = await installation({ vars: ring.vars })
  t.after(() => a.close())
  await a.clock(at('2026-04-01T12:00Z'))
  const site_id = await a.addSite({ paths: [], timeZone: 'UTC',
    rewrites: ['/promo/*=/landing/sale', '/landing/*=/landing/:id', '/private/*=/orders/123456'] })
  for (const [i, path] of ['/promo/red', '/cart', '/thanks'].entries()) {
    await a.clock(at('2026-04-02T12:00Z') + i * 10000)
    assert.equal((await a.collect(a.event(site_id, { path }))).status, 202)
  }
  await a.clock(at('2026-04-04T12:00Z'))
  const call = await companyAgent(a, ring)
  const query = args => call('vane.stats.query', { site_id, from: '2026-04-02', to: '2026-04-03', ...args })
  const entries = await query({ dimension: 'entry_page', metrics: ['visits'] })
  assert.deepEqual(entries.breakdown.map(row => row.value), ['/landing/sale'])
  for (const [op, count] of [['is', 1], ['is_not', 0]]) {
    const filters = [`entry:${op}:/landing/sale`]
    const goal = await query({ goal: 'signup', filters })
    assert.deepEqual([goal.status, goal.numerator, goal.denominator], ['complete', count, count])
    const flow = await query({ dimension: 'funnel', steps: ['/cart', 'goal:signup'], filters })
    assert.deepEqual(flow.funnels[0].steps.map(step => step.count), [count, count])
  }
  for (const path of ['/promo/red', '/landing/other', '/orders/123456', '/landing/sale?q=x']) {
    assert.equal((await query({ goal: 'signup', filters: ['entry:is:' + path] })).error, 'filter')
  }
})

test('agent tag rows and untagged visits add up to the total, dates and hexadecimal labels stay and phone numbers go', async t => {
  const ring = await businessRing(), a = await installation({ vars: ring.vars })
  t.after(() => a.close())
  await a.clock(at('2026-12-01T12:00Z'))
  const site_id = await a.addSite({ paths: [], timeZone: 'UTC', goals: { signup: '/welcome' } })
  const kept = ['41234567', 'week-2026-12-07', '4123456789ab'], removed = ['+41 79 123 45 67', '555-123-4567', '+4141234567', 'jo@example.test']
  for (const [i, content] of [...kept, ...removed, undefined].entries()) {
    for (const [j, path] of (i % 2 ? ['/offer'] : ['/offer', '/welcome']).entries()) {
      await a.clock(at('2026-12-07T01:00Z') + i * 7200000 + j * 60000)
      const event = a.event(site_id, { path, campaign: j ? 'none' : 'week-2026-12-07', utm: j || !content ? undefined : { content } })
      assert.equal((await a.collect(event)).status, 202)
      if (i === 3) assert.equal((await a.collect(event)).status, 200)
    }
  }
  await a.clock(at('2026-12-09T12:00Z'))
  const call = await companyAgent(a, ring)
  const query = args => call('vane.stats.query', { site_id, from: '2026-12-07', to: '2026-12-08', ...args })
  const stats = await query({ dimension: 'utm_content', metrics: ['visits'] })
  assert.deepEqual(stats.breakdown.map(row => row.value).sort(), [...kept].sort())
  assert.deepEqual([stats.results.visits, stats.untagged.visits, stats.removed_tags.page_loads], [8, 5, 4])
  assert.equal(stats.breakdown.reduce((n, row) => n + row.visits, stats.untagged.visits), stats.results.visits)
  assert.deepEqual(stats.coverage.excluded, [], 'a removed tag loses no page load')
  const campaigns = await query({ dimension: 'utm_campaign', metrics: ['visits'] })
  assert.deepEqual([campaigns.untagged.visits, campaigns.removed_tags.page_loads], [0, null])
  const goal = await query({ goal: 'signup', dimension: 'utm_content' })
  assert.deepEqual([goal.numerator, goal.denominator, goal.removed_tags.page_loads], [4, 8, 4])
  assert.deepEqual(goal.breakdown.map(row => row.value).sort(), [...kept, null].sort())
  for (const part of ['numerator', 'denominator']) assert.equal(goal.breakdown.reduce((n, row) => n + row[part], 0), goal[part])
  const value = await query({ dimension: 'utm_content', metrics: ['visits', 'purchase_value'] })
  assert.deepEqual(new Set(value.breakdown.map(row => row.value)), new Set([...kept, null]))
  const page = await (await a.request(`/app/sites/${site_id}?section=report&from=2026-12-07&to=2026-12-08`, { headers: { cookie: a.owner } })).text()
  assert.match(page, /Removed utm_content tags<\/dt><dd>4 page loads/)
  const stored = JSON.stringify(await a.dump())
  for (const personal of removed) assert.ok(!stored.includes(personal), 'a removed value is not stored')
})
