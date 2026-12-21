import test from 'node:test'
import assert from 'node:assert/strict'
import { installation } from './harness.mjs'
import { ownerRead } from './agent-door/decisions.mjs'

test('Full collector batch counts every overlapping rule once at capacity', async t => {
  const app = await installation({ meter: true })
  t.after(() => app.close())
  const goals = Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`match-${i}`.padEnd(40, 'a'), '/']))
  const customGoals = Object.fromEntries(Array.from({ length: 30 }, (_, i) =>
    [`imported-${i}`.padEnd(60, 'b'), { event: 'Join', path: '/', currency: 'USD', revenue: false }]))
  const siteId = await app.addSite({ goals, customGoals })
  const site = (await ownerRead(app, '/api/vane/sites'))[0]
  const settings = { ...site.config, goals, customGoals }
  for (const [extra, error] of [
    [{ scrollGoals: { overflow: { path: '/', depth: 1 } } }, 'goals'],
    [{ customGoals: { ...customGoals, extra: { event: 'Join', currency: 'USD', revenue: false } } }, 'custom_goals'],
    [{ goals: { ...goals, [Object.keys(goals)[0]]: '/private?name=secret' } }, 'goals'],
  ]) {
    const input = { siteId, origin: site.origin, name: site.name, config: { ...settings, ...extra } }
    const result = await app.post('/api/vane/commands', { command: 'site.configure', input }, app.owner)
    assert.equal(result.status, 400)
    assert.equal((await result.json()).error, error)
  }
  assert.deepEqual((await ownerRead(app, '/api/vane/sites'))[0], site)
  const events = Array.from({ length: 1000 }, () => app.event(siteId))
  const usage = async () => (await app.request('/__test/hosting-usage', { method: 'POST' })).json()
  await usage()
  for (const expected of [1000, 0]) {
    const response = await app.post('/api/vane/collect-batch', { events }, '', { origin: site.origin })
    assert.equal(response.status, 202)
    assert.equal((await response.json()).accepted, expected)
    t.diagnostic(JSON.stringify({ accepted: expected, ...await usage() }))
  }
  const report = await ownerRead(app, '/api/vane/summary?siteId=' + siteId + '&period=today')
  assert.deepEqual([report.pageviews, report.goals], [1000, 80000])
  assert.deepEqual(report.goalBreakdown.map(row => [row.label,row.count]).sort(),
    Object.keys({ ...goals, ...customGoals }).map(name => [name,1000]).sort())
  t.diagnostic(JSON.stringify({ report: await usage(), configBytes: Buffer.byteLength(JSON.stringify(site.config)) }))
  assert.deepEqual(app.egress, [])
})

test('Scroll-only settings at capacity preserve the threshold and deduplicate every matching ping', async t => {
  const app = await installation()
  t.after(() => app.close())
  const scrollGoals = Object.fromEntries(Array.from({ length: 50 }, (_, i) =>
    ['depth-' + i, { path: '/', depth: 51 + i }]))
  const customGoals = Object.fromEntries(Array.from({ length: 30 }, (_, i) =>
    ['imported-' + i, { event: 'Join', path: '/', depth: 76 + i % 25, currency: 'USD', revenue: false }]))
  const start = Date.parse('2026-03-01T12:00Z')
  await app.clock(start)
  const siteId = await app.addSite({ goals: {}, scrollGoals, customGoals })
  const event = app.event(siteId)
  assert.equal((await app.collect(event)).status, 202)
  await app.clock(start + 12000)
  const report = () => ownerRead(app, '/api/vane/summary?siteId=' + siteId + '&period=today&goal=depth-49')
  for (const scroll of [75, 100, 80]) {
    const result = await app.post('/api/vane/engage', { siteId, id: event.id, scroll }, '', { origin: 'https://fern.example' })
    assert.equal(result.status, 202)
    const summary = await report()
    const expected = scroll === 75 ? Object.keys(scrollGoals).slice(0, 25) : Object.keys({ ...scrollGoals, ...customGoals })
    assert.equal(summary.goals, expected.length)
    assert.deepEqual(summary.goalBreakdown.map(g => [g.label, g.count]).sort(), expected.map(name => [name, 1]).sort())
  }
  const html = await (await app.request('/app/sites/' + siteId + '?section=settings', { headers: { cookie: app.owner } })).text()
  assert.match(html, /<option value="depth-49">depth-49<\/option>/)
  assert.deepEqual(app.egress, [])
})
