import test from 'node:test'
import assert from 'node:assert/strict'
import { installation } from './harness.mjs'
import { businessRing, companyAgent } from './agent-door/business.mjs'

test('the first recorded day belongs to the goal revision in effect at the match', async t => {
  const ring = await businessRing(), app = await installation({ vars: ring.vars })
  t.after(() => app.close())
  const at = local => app.clock(Date.parse(local + '+13:00'))
  await at('2026-03-01T12:00')
  const site = { name: 'Fern Studio', origin: 'https://fern.example', paths: [], timeZone: 'Pacific/Auckland', consent: 'not-required' }
  const site_id = await app.addSite({ ...site, goals: { reservation: '/hold', checkout: '/old', details: '/guide@80', interest: '/hold' } })
  const call = await companyAgent(app, ring)
  const read = (goal, from = '2026-03-04', to = '2026-03-05') => call('vane.stats.query', { site_id, goal, dates: 'site', from, to })
  const load = async path => {
    const page = app.event(site_id, { path })
    assert.equal((await app.collect(page)).status, 202)
    return page.id
  }
  const scroll = async id => assert.equal((await app.post('/api/vane/engage', { siteId: site_id, id, scroll: 90 }, '', { origin: site.origin })).status, 202)
  await at('2026-03-03T11:00')
  await load('/')
  await at('2026-03-04T11:55')
  const hold = await load('/hold')
  await at('2026-03-04T12:00')
  const input = { ...site, siteId: site_id, goals: { checkout: '/paid', details: '/hold@80', interest: '/hold' },
    customGoals: { reservation: { event: 'Reserved', revenue: false, currency: 'NZD' } } }
  const proposed = await app.post('/api/vane/commands', { command: 'site.configure', input }, app.owner)
  assert.equal(proposed.status, 201, await proposed.clone().text())
  const { id } = await proposed.json()
  assert.equal((await app.form({ operation: 'proposal.approve', id }, app.owner)).status, 303)
  await load('/paid')
  // The test clock keeps running between requests. Tie approval to this load down to the millisecond.
  await app.inspectDb.prepare("UPDATE vane_proposals SET approved_at=(SELECT at FROM vane_events WHERE site_id=? AND kind='checkout') WHERE id=?").bind(site_id, id).run()

  await at('2026-03-04T12:01')
  await scroll(hold) // A scroll counts at the page load, even when the ping arrives after approval.
  for (const goal of ['reservation', 'details']) {
    const missing = await read(goal)
    assert.deepEqual([missing.definition.revision, missing.status, missing.value, missing.coverage.first_recorded_day], [2, 'partial', 0, null])
    assert.deepEqual(missing.reasons.map(r => r.code), ['rule_changed', 'window_open', 'goal_never_recorded'])
  }
  const utc = await call('vane.stats.query', { site_id, goal: 'checkout', from: '2026-03-03', to: '2026-03-04' })
  assert.equal(utc.coverage.first_recorded_day, '2026-03-04') // site day even on a UTC read

  // A custom goal uses its own event time, even on the same pre-approval page. It is still March 3 UTC.
  const event = { siteId: site_id, page: hold, name: 'Reserved', id: crypto.randomUUID(), consent: site.consent }
  assert.equal((await app.post('/api/vane/custom', event, '', { origin: site.origin })).status, 202)
  await at('2026-03-04T13:01') // The same local day, across UTC midnight.
  const paid = await read('checkout'), prior = await read('checkout', '2026-03-03', '2026-03-04')
  assert.equal(prior.definition.until, paid.definition.since)
  assert.deepEqual([prior.definition.revision, prior.coverage.first_recorded_day], [1, null])
  assert.deepEqual([paid.definition.revision, paid.value, paid.coverage.first_recorded_day], [2, 1, '2026-03-04'])
  const old = await read('reservation', '2026-03-03', '2026-03-04')
  assert.deepEqual([old.definition.revision, old.value, old.coverage.first_recorded_day], [1, 0, '2026-03-04'])

  await at('2026-03-05T11:00')
  const next = await load('/hold')
  await at('2026-03-05T11:01')
  await scroll(next)
  const confirmed = await read('reservation'), later = await read('details'), unchanged = await read('interest', '2026-03-05', '2026-03-06')
  assert.deepEqual([confirmed.value, confirmed.coverage.first_recorded_day], [1, '2026-03-04'])
  assert.deepEqual(confirmed.reasons.map(r => r.code), ['rule_changed'])
  assert.deepEqual([later.value, later.coverage.first_recorded_day], [0, '2026-03-05']) // outside the requested window
  assert.deepEqual([unchanged.definition.revision, unchanged.coverage.first_recorded_day], [1, '2026-03-04'])
})
