import test from 'node:test'
import assert from 'node:assert/strict'
import { installation } from './harness.mjs'
import { businessRing, companyAgent } from './agent-door/business.mjs'

const scope = 'vane:read vane:goals'
const list = 'vane.goals.list', save = 'vane.goals.save', stats = 'vane.stats.query'
const key = () => crypto.randomUUID()
const goal = 'order'
const pageRule = { kind: 'page', path: '/done/*' }
const purchase = { kind: 'event', event: 'Purchase', revenue: true, currency: 'USD', props: { plan: 'pro' } }

test('A paired manager sets and corrects one campaign goal. The collector and Stats keep each site and revision separate', async t => {
  const ring = await businessRing(), app = await installation({ vars: ring.vars })
  t.after(() => app.close())
  const at = when => app.clock(Date.parse(when))
  const origin = 'https://fern.example', east = 'https://fern-east.example'
  const publicRead = async path => (await app.request(path, { headers: { cookie: app.owner } })).json()
  const settings = () => publicRead('/api/vane/sites')
  const tracking = async () => (await app.request('/api/vane/config/' + site_id, { headers: { origin } })).json()
  await at('2026-03-01T01:00Z')
  const site_id = await app.addSite({ paths: [], timeZone: 'America/Los_Angeles', queryKeys: ['plan'],
    eventDefinitions: [{ kind: 'click', name: 'Signup', target: '#join' }],
    customGoals: { contact: { event: 'Contact', currency: 'USD', revenue: false } },
    scrollGoals: { deep: { path: '/offer', depth: 80 } }, funnels: [{ name: 'join', steps: ['/offer', 'goal:signup'] }] })
  const other = await app.addSite({ name: 'Fern Studio East', origin: east, paths: [], goals: { order: '/east' }, timeZone: 'Asia/Tokyo' })
  const before = await settings(), config = await tracking()
  const company = await companyAgent(app, ring), manager = await company.connect({ scope })
  const sites = (await manager.call('vane.sites.list', {})).sites
  assert.deepEqual(sites.map(s => [s.id, s.name, s.origin]), [[site_id, 'Fern Studio', origin], [other, 'Fern Studio East', east]])
  const inspect = () => manager.call(list, { site_id })
  const initial = await inspect()
  assert.equal(initial.time_zone, 'America/Los_Angeles', initial.error)
  assert.deepEqual(initial.goals.map(g => g.goal).sort(), ['contact','deep','signup'])
  assert.doesNotMatch(JSON.stringify(initial), /config_json|#join|queryKeys/)
  const request = { site_id, origin, site_version: initial.site_version, goal, mode: 'create', rule: pageRule, idempotency_key: key() }
  const send = args => manager.call(save, args)
  assert.equal((await send({ ...request, site_id: other, idempotency_key: key() })).error, 'goal_conflict')
  for (const rule of [{ ...pageRule, path: '/done?email=x' }, { ...pageRule, depth: 5 }, { ...purchase, currency: 'XYZ' },
    { ...purchase, props: { 'bad key': 'pro' } }, { kind: 'scroll', depth: 101, path: '/' }, { ...pageRule, consent: 'required' }])
    assert.ok((await send({ ...request, rule, idempotency_key: key() })).isError)
  const named = await send({ ...request, goal: 'Order placed', idempotency_key: key() })
  assert.equal(named.error, 'goal_name')
  assert.match(JSON.stringify(named), /small letters, digits and hyphens.*trial-started/, 'The refusal says which names work')
  assert.deepEqual(await settings(), before)
  const load = async (when, path, campaign = 'spring', id = site_id) => {
    await at(when)
    const event = app.event(id, { path, campaign })
    assert.equal((await app.collect(event, id === site_id ? origin : east)).status, 202)
    return event.id
  }
  await load('2026-03-01T02:00Z', '/done/early')
  await at('2026-03-01T03:00Z')
  await send(request) // drop the reply
  await app.restart()
  await at('2026-03-01T04:00Z')
  const recovered = await (await company.connect({ scope })).call(save, request)
  assert.equal(recovered.site_version, request.site_version + 1, recovered.error)
  assert.equal((await send({ ...request, rule: purchase })).error, 'idempotency_conflict')
  assert.equal((await send({ ...request, idempotency_key: key() })).error, 'goal_conflict')
  const created = await inspect()
  assert.deepEqual(created.goals.find(g => g.goal === goal), { goal, rule: pageRule, revision: 1, since: recovered.effective_at })
  const query = (from, to, extra = {}) => manager.call(stats, { site_id, goal, from, to, filters: ['utm_campaign:is:spring'], ...extra })
  const missing = await query('2026-03-02','2026-03-03',{ site_id: other })
  assert.deepEqual([missing.status, missing.value, missing.reasons[0].code], ['no_source', null, 'collection_not_started'])
  await load('2026-03-02T07:55Z', '/offer')
  await load('2026-03-02T07:56Z', '/done/a', 'another') // same visit, still spring
  await load('2026-03-02T07:57Z', '/done/b')
  await load('2026-03-02T08:01Z', '/done/c') // local midnight splits visits
  await load('2026-03-02T08:02Z', '/east', 'spring', other)
  await load('2026-03-02T11:00Z', '/done/other', 'another')
  await load('2026-03-03T12:00Z', '/offer')
  await at('2026-03-04T12:00Z')
  const first = await query('2026-03-01','2026-03-02')
  assert.deepEqual([first.status, first.value, first.coverage.counted.from], ['partial', 0, recovered.effective_at])
  const old = await query('2026-03-02','2026-03-03')
  assert.deepEqual([old.status, old.value, old.denominator, old.definition.unit], ['complete', 2, 2, 'visits'])
  assert.equal((await query('2026-03-02','2026-03-03',{ site_id: other })).value, 1)
  const local = await manager.call(stats, { site_id, from: '2026-03-02', to: '2026-03-03', metrics: ['visits'],
    imported: 'off', filters: ['goal:is:order', 'utm_campaign:is:spring'] })
  assert.equal(local.results.visits, 1) // March 2 in Los Angeles excludes the pre-midnight visit
  const zero = await query('2026-03-03','2026-03-04')
  assert.deepEqual([zero.status, zero.value, zero.denominator], ['complete', 0, 1])
  const correction = { ...request, site_version: created.site_version, mode: 'replace', rule: purchase, idempotency_key: key() }
  assert.equal((await send({ ...correction, mode: 'create', idempotency_key: key() })).error, 'goal_conflict')
  assert.equal((await send({ ...correction, rule: pageRule, idempotency_key: key() })).error, 'goal_conflict')
  const fixed = await send(correction)
  assert.deepEqual(fixed.rule, purchase, fixed.error)
  assert.deepEqual(await send(request), recovered)
  assert.deepEqual((await inspect()).goals.find(g => g.goal === goal), { goal, rule: purchase, revision: 2, since: fixed.effective_at })
  const page = await load('2026-03-05T17:00Z', '/done/d')
  const buy = async (id, plan, currency) => (await app.post('/api/vane/custom', { siteId: site_id, page, id,
    name: 'Purchase', props: { plan }, revenue: { amount: 9, currency }, consent: 'not-required' }, '', { origin })).status
  const order = key()
  assert.equal(await buy(order, 'pro', 'USD'), 202)
  assert.equal(await buy(order, 'pro', 'USD'), 200)
  assert.equal(await buy(key(), 'basic', 'USD'), 202)
  assert.equal(await buy(key(), 'pro', 'EUR'), 202)
  await at('2026-03-07T17:00Z')
  const measured = await query('2026-03-05','2026-03-06')
  assert.deepEqual([measured.status, measured.value, measured.denominator, measured.definition.unit, measured.definition.rule],
    ['complete', 1, 1, 'events', purchase])
  const spanning = await query('2026-03-02','2026-03-06')
  assert.deepEqual([spanning.status, spanning.value, spanning.definition.revision, spanning.coverage.counted.from],
    ['partial', 1, 2, fixed.effective_at])
  assert.ok(spanning.reasons.some(r => r.code === 'rule_changed'))
  const prior = await query('2026-03-02','2026-03-03')
  assert.deepEqual([prior.value, prior.definition.unit, prior.definition.revision, prior.definition.current_revision], [2, 'visits', 1, 2])
  const revenue = await manager.call(stats, { site_id, from: '2026-03-05', to: '2026-03-06', metrics: ['visits', 'purchase_value'] })
  assert.equal(revenue.results.purchase_value, null)
  assert.ok(revenue.reasons.includes('unconfirmed'))
  const after = await settings()
  assert.deepEqual(after.find(s => s.id === other), { ...before.find(s => s.id === other), awaitingFirstEvent: false })
  const original = before.find(s => s.id === site_id).config
  assert.deepEqual(after.find(s => s.id === site_id).config, { ...original, customGoals: { ...original.customGoals,
    order: { event: 'Purchase', props: { plan: 'pro' }, revenue: true, currency: 'USD' } } })
  assert.deepEqual(await tracking(), config)
  const applied = (await publicRead('/api/vane/proposals')).filter(p => p.command === 'site.configure')
  assert.equal(applied.length, 2)
  assert.ok(applied.every(p => p.approved_by === null && p.prepared_by.startsWith('agent:') && JSON.parse(p.payload_json).authority.operation))
  // A currency-only correction is a real change to which receipts qualify.
  const euro = { ...purchase, currency: 'EUR' }
  const changed = await send({ ...correction, site_version: fixed.site_version, rule: euro, idempotency_key: key() })
  assert.deepEqual(changed.rule, euro)
  // The agent hears that these amounts reach no total, which only the owner can change.
  assert.deepEqual([fixed.currency, changed.currency.goal, changed.currency.site], [undefined, 'EUR', 'USD'])
  const dollars = await query('2026-03-05','2026-03-06')
  assert.deepEqual([dollars.value, dollars.definition.rule.currency, dollars.definition.revision, dollars.definition.current_revision],
    [1, 'USD', 2, 3])
  assert.deepEqual(app.egress, [])
})
