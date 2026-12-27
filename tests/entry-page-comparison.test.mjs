import assert from 'node:assert/strict'
import test from 'node:test'
import { businessRing, companyAgent } from './agent-door/business.mjs'
import { installation } from './harness.mjs'

test('API-001 Stats and ordinary manager comparisons keep landing paths from either week', async t => {
  const ring = await businessRing(), app = await installation({ vars: ring.vars })
  t.after(() => app.close())
  await app.clock(Date.parse('2026-10-04T12:00Z'))
  const site_id = await app.addSite({ paths: [], timeZone: 'UTC', goals: { signup: '/thanks' } })
  const created = await app.form({ operation: 'apikey.create', kind: 'stats', label: 'Entries', ['site_' + site_id]: 'on' }, app.owner)
  const headers = { authorization: 'Bearer ' + (await created.text()).match(/data-api-key>([^<]+)</)[1] }
  const call = await companyAgent(app, ring, { signIn: false })

  const visit = async (day, reader, entry, signup, campaign = 'launch', hour = 10) => {
    for (const [minute, path] of (signup ? [entry, '/thanks'] : [entry]).entries()) {
      await app.clock(Date.UTC(2026, 9, day, hour, reader * 2 + minute))
      const result = await app.post('/api/vane/collect', app.event(site_id, { path, campaign }), '', {
        origin: 'https://fern.example', 'cf-connecting-ip': '203.0.113.' + reader,
      })
      assert.equal(result.status, 202)
    }
  }
  for (let i = 1; i <= 5; i++) await visit(5, i, '/box', i <= 2)
  await visit(5, 6, '/shelf', false)
  // One visitor made two visits to another campaign in the earlier week.
  await visit(5, 7, '/old', true, 'other', 11)
  await visit(5, 7, '/old', false, 'other', 12)
  for (let i = 1; i <= 5; i++) await visit(12, i, '/shelf', i === 1)
  await visit(12, 8, '/new', false, 'other')
  await app.clock(Date.parse('2026-10-20T12:00Z'))

  const range = { site_id, dimension: 'entry_page', from: '2026-10-12', to: '2026-10-19', compare: 'previous' }
  const metrics = ['visitors', 'visits', 'pageviews', 'bounce_rate', 'conversion_rate', 'visit_duration']
  const read = async (filters, expected) => {
    const params = new URLSearchParams({ ...range, metrics: metrics.join(',') })
    for (const filter of filters) params.append('filter', filter)
    const response = await app.request('/api/v1/stats?' + params, { headers })
    assert.equal(response.status, 200)
    const api = await response.json()
    const manager = await call('vane.stats.query', { ...range, metrics, filters })
    assert.deepEqual(manager.breakdown, api.breakdown)
    assert.deepEqual([manager.previous, manager.results], [api.previous, api.results])
    assert.deepEqual(api.breakdown.map(r => [r.value, r.previousMetrics.visitors, r.visitors]), expected)
    for (const metric of ['visitors', 'visits']) {
      assert.equal(api.breakdown.reduce((n, r) => n + r.previousMetrics[metric], 0), api.previous[metric])
      assert.equal(api.breakdown.reduce((n, r) => n + r[metric], 0), api.results[metric])
    }
    return api.breakdown
  }
  const launch = ['utm_campaign:is:launch']
  const [shelf, box] = await read(launch, [['/shelf', 1, 5], ['/box', 5, 0]])
  assert.deepEqual([shelf.previousMetrics.conversion_rate, shelf.conversionRate], [0, 20])
  assert.deepEqual(box.previousMetrics, { visitors: 5, visits: 5, pageviews: 5, bounce_rate: 60, conversion_rate: 40, visit_duration: 60 })
  assert.deepEqual([box.visits, box.pageviews, box.conversions, box.bounceRate, box.conversionRate, box.averageDuration, box.revenue],
    [0, 0, 0, null, null, null, null])
  const [, fresh, , old] = await read([], [['/shelf', 1, 5], ['/new', 0, 1], ['/box', 5, 0], ['/old', 1, 0]])
  assert.equal(fresh.previousMetrics.conversion_rate, null)
  assert.deepEqual([old.previous, old.previousMetrics.visits, old.previousMetrics.conversion_rate], [1, 2, 50])
  await read([...launch, 'goal:is:signup'], [['/shelf', 0, 1], ['/box', 2, 0]])
  await read(['entry:is:/box'], [['/box', 5, 0]])
  await read(['entry:is:/thanks'], [])
  assert.deepEqual(app.egress, [])
})
