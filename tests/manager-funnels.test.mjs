import test from 'node:test'
import assert from 'node:assert/strict'
import { installation } from './harness.mjs'
import { businessRing, companyAgent } from './agent-door/business.mjs'
import { autonomousPolicy } from '../src/modules/agent-door/conformance/crypto.mjs'
import { approvalId, decide, ownerRead, policy, receipt, withheld } from './agent-door/decisions.mjs'
import { DESKTOP_CHROME } from './vane-helpers.mjs'

const scope = 'vane:read vane:funnels', stats = 'vane.stats.query'
const list = 'vane.funnels.list', save = 'vane.funnels.save'
const key = () => crypto.randomUUID()
const origin = 'https://fern.example'
const steps = ['/start', '/details', 'goal:signup']
const unit = 'visits', name = 'join'

test('CONV-005 a saved signup funnel agrees with inline and native reports over retained activity through correction and retirement', async t => {
  const ring = await businessRing(), app = await installation({ vars: ring.vars })
  t.after(() => app.close())
  let time = Date.parse('2026-03-02T12:00Z')
  await app.clock(time)
  const site_id = await app.addSite({ paths: [], timeZone: 'America/New_York', consentedVisitors: true,
    funnels: 'prior=/offer > /start', visitTimeout: 45, queryKeys: ['plan'] })
  const company = await companyAgent(app, ring), client = await company.connect({ scope })
  const inspect = () => client.call(list, { site_id })
  const read = () => ownerRead(app, '/api/vane/sites').then(sites => sites[0].config)
  const initial = await inspect(), config = await read()
  assert.deepEqual(initial.funnels, [{ name: 'prior', unit, steps: ['/offer', '/start'] }])
  assert.equal(initial.time_zone, 'America/New_York')
  const mobile = 'Mozilla/5.0 (iPhone) Mobile/15E148 Safari/604.1'
  const visit = async (n, agent, campaign, paths) => {
    for (const path of paths) {
      await app.clock(time += 10000)
      const event = app.event(site_id, { path, campaign })
      const send = () => app.post('/api/vane/collect', event, '', { origin, 'user-agent': agent, 'cf-connecting-ip': '203.0.113.' + n })
      assert.equal((await send()).status, 202)
      assert.equal((await send()).status, 200)
    }
  }
  await visit(1, mobile, 'winter', ['/start','/start','/details','/thanks','/thanks'])
  await visit(2, mobile, 'winter', ['/start','/thanks','/details'])
  await visit(3, mobile, 'spring', ['/details','/start'])
  await visit(4, DESKTOP_CHROME, 'winter', ['/start','/details','/thanks'])
  await visit(5, DESKTOP_CHROME, 'spring', ['/start','/details'])
  await app.clock(Date.parse('2026-03-05T12:00Z'))
  assert.equal((await app.form({ operation: 'tracking-outage.record', siteId: site_id,
    start: '2026-03-02T16:00', end: '2026-03-02T16:10' }, app.owner)).status, 303)
  const range = { site_id, from: '2026-03-01', to: '2026-03-04' }
  const query = extra => client.call(stats, { ...range, dimension: 'funnel', ...extra })
  const goal = () => client.call(stats, { ...range, goal: 'signup' })
  const originalGoal = await goal()
  const counts = f => f.steps.map(s => s.count)
  assert.deepEqual(counts((await query({ steps })).funnels[0]), [5,4,2])
  const request = { site_id, origin, site_version: initial.site_version, name, mode: 'create', unit, steps, idempotency_key: key() }
  const created = await client.call(save, request)
  assert.ok(created.proposal_id, created.error)
  assert.equal(created.before, null)
  assert.deepEqual(created.after, { name, steps, unit })
  assert.deepEqual((await inspect()).funnels, [...initial.funnels, created.after])
  assert.deepEqual(await read(), { ...config, funnels: [...config.funnels, { name, steps }] })
  const compare = async (filters, expected, selection = steps) => {
    const saved = await query({ filters }), inline = await query({ steps: selection, filters })
    assert.equal(saved.status, 'partial')
    assert.deepEqual(saved.reasons, ['collection_started', 'tracking_outage'])
    assert.deepEqual(inline.reasons, saved.reasons)
    assert.deepEqual(saved.filters, filters)
    const current = saved.funnels.find(f => f.name === name)
    assert.deepEqual(current, { ...inline.funnels[0], name })
    assert.deepEqual(counts(current), expected)
  }
  await compare([], [5,4,2])
  await compare(['device:is:mobile'], [3,2,1])
  await compare(['device:is:desktop'], [2,2,1])
  await compare(['utm_campaign:is:winter'], [3,3,2])
  await compare(['device:is:mobile','utm_campaign:is:winter'], [2,2,1])
  await compare(['device:is:desktop','utm_campaign:is:spring'], [1,1,0])
  const html = async section => (await app.request('/app/sites/' + site_id + '?section=' + section +
    '&from=' + range.from + '&to=' + range.to, { headers: { cookie: app.owner } })).text()
  assert.match(await html('settings'), /join=\/start &gt; \/details &gt; goal:signup/)
  assert.match(await html('report'), /<caption>join: 5 visits entered<\/caption>/)
  const native = await ownerRead(app, '/api/vane/summary?siteId=' + site_id + '&from=' + range.from + '&to=' + range.to)
  assert.deepEqual(native.funnels[1].steps.map(s => s.visits), [5,4,2])
  const shorter = ['/start','goal:signup']
  const replace = { ...request, mode: 'replace', site_version: created.site_version, steps: shorter, idempotency_key: key() }
  const changed = await client.call(save, replace)
  assert.deepEqual(changed.before, created.after)
  await compare([], [5,3], shorter)
  assert.deepEqual(counts((await query({ steps })).funnels[0]), [5,4,2])
  const afterGoal = await goal()
  assert.ok(afterGoal.as_of > originalGoal.as_of)
  assert.deepEqual(afterGoal, { ...originalGoal, as_of: afterGoal.as_of })
  assert.deepEqual(await client.call(save, request), created)
  const retire = { site_id, origin, site_version: changed.site_version, name, mode: 'retire', idempotency_key: key() }
  const removed = await client.call(save, retire)
  assert.deepEqual(removed.before, changed.after)
  assert.equal(removed.after, null)
  assert.deepEqual(await read(), config)
  assert.deepEqual((await query({})).funnels.map(f => f.name), ['prior'])
  assert.deepEqual(counts((await query({ steps })).funnels[0]), [5,4,2])
  const restore = await client.call(save, { ...request, site_version: removed.site_version, idempotency_key: key() })
  assert.deepEqual(restore.after, created.after)
  await compare([], [5,4,2])
  // An approved Stats read never restores older traffic from its receipt.
  await company.policy(policy('approval'))
  const args = { ...range, dimension: 'funnel', filters: ['utm_campaign:is:winter'] }
  const ask = requestState => client.exchange('tools/call', { name: stats, arguments: args, requestState })
  const held = await withheld(ask(), 'approval_required', site_id, 'winter', steps[0])
  assert.equal((await decide(app, approvalId(held))).state, 'executed')
  const beforeErase = (await ask(held.requestState)).body.result
  assert.deepEqual(counts(beforeErase.structuredContent.funnels[1]), [3,3,2])
  const erase = await app.post('/api/vane/commands', { command: 'history.erase', input: { siteId: site_id } }, app.owner)
  assert.equal((await app.form({ operation: 'proposal.approve', id: (await erase.json()).id }, app.owner)).status, 303)
  await app.restart()
  const afterErase = (await ask(held.requestState)).body.result
  assert.deepEqual(afterErase._meta[receipt], beforeErase._meta[receipt])
  assert.deepEqual(counts(afterErase.structuredContent.funnels[1]), [0,0,0])
  assert.equal(afterErase.structuredContent.status, 'no_source')
  await company.policy(autonomousPolicy())
  const erased = await query({})
  assert.ok(erased.reasons.includes('history_erased'))
  assert.equal(erased.status, 'no_source')
  assert.deepEqual(counts(erased.funnels[1]), [0,0,0])
  assert.deepEqual(await client.call(save, retire), removed)
  assert.deepEqual((await inspect()).funnels[1], created.after)
  const audit = await ownerRead(app, '/api/vane/audit')
  assert.equal(audit.filter(a => a.action.startsWith('agent.funnel.')).length, 4)
  const deletion = await app.post('/api/vane/commands', { command: 'site.delete', input: { siteId: site_id } }, app.owner)
  assert.equal((await app.form({ operation: 'proposal.approve', id: (await deletion.json()).id }, app.owner)).status, 303)
  assert.equal((await inspect()).error, 'site_missing')
  await withheld(client.exchange('tools/call', { name: save, arguments: request }), 'site_missing', site_id, created.proposal_id)
  assert.deepEqual(app.egress, [])
})

test('Native settings and paired edits share one version and enforce native bounds, consent and private properties', async t => {
  const ring = await businessRing(), app = await installation({ vars: ring.vars })
  t.after(() => app.close())
  const site_id = await app.addSite({ paths: [] }), other = await app.addSite({ origin: 'https://east.example' })
  const company = await companyAgent(app, ring), client = await company.connect({ scope })
  const inspect = () => client.call(list, { site_id })
  const before = await inspect()
  const request = { site_id, origin, site_version: before.site_version, name, mode: 'create', steps, unit }
  const send = patch => client.call(save, { ...request, ...patch, idempotency_key: key() })
  for (const patch of [{ site_id: other }, { mode: 'replace' }, { origin: 'https://east.example' }])
    assert.equal((await send(patch)).error, 'funnel_conflict')
  for (const patch of [{ steps: ['/'] }, { steps: Array(9).fill('/') }, { steps: ['/', 'goal:missing'] },
    { steps: ['/', 'event:Signup[plan=private@example.test]'] }, { steps: ['/', '/start?private'] }, { steps: ['/', '/order/123456789'] },
    { unit: 'consented_visitors' }, { name: 'bad name' }, { config: {} }, { steps: undefined }, { unit: undefined }])
    assert.ok((await send(patch)).isError, JSON.stringify(patch))
  assert.deepEqual(await inspect(), before)
  const first = await send({ steps: ['/**', 'event:Signup[plan=pro]'] })
  assert.ok(first.proposal_id, first.error)
  const current = { site_version: first.site_version }
  assert.equal((await send(current)).error, 'funnel_conflict')
  assert.equal((await send({ ...current, mode: 'replace', steps: first.after.steps })).error, 'funnel_conflict')
  assert.equal((await send({ ...current, mode: 'retire' })).error, 'funnels')
  const html = await (await app.request('/app/sites/' + site_id + '?section=settings', { headers: { cookie: app.owner } })).text()
  const rendered = html.match(/<textarea[^>]*name="funnels"[^>]*>([^<]+)<\/textarea>/)[1].replaceAll('&gt;', '>')
  assert.equal(rendered, 'join=/** > event:Signup[plan=pro]')
  const lines = [rendered, ...Array.from({ length: 9 }, (_, i) => 'native-' + i + '=/ > goal:signup')]
  const form = await app.form({ operation: 'config.prepare', siteId: site_id, name: 'Fern Studio', origin,
    goals: 'signup=/thanks', consent: 'not-required', timeZone: 'UTC', sampleRate: '100', funnels: lines.join('\n') }, app.owner)
  assert.equal(form.status, 303)
  const pending = (await ownerRead(app, '/api/vane/proposals')).find(p => p.state === 'pending')
  assert.equal((await app.form({ operation: 'proposal.approve', id: pending.id }, app.owner)).status, 303)
  assert.equal((await send({ ...current, mode: 'replace' })).error, 'funnel_conflict')
  const full = await inspect()
  assert.equal(full.funnels.length, 10)
  assert.deepEqual(full.funnels[0], first.after)
  assert.equal((await send({ site_version: full.site_version, name: 'extra' })).error, 'funnels')
  const fixed = await send({ site_version: full.site_version, mode: 'replace' })
  assert.deepEqual((await inspect()).funnels, [fixed.after, ...full.funnels.slice(1)])
  assert.deepEqual(app.egress, [])
})

test('Only consented returns complete a saved cross-visit funnel, with device and campaign fixed at entry', async t => {
  const ring = await businessRing(), app = await installation({ vars: ring.vars })
  t.after(() => app.close())
  const at = when => app.clock(Date.parse(when))
  await at('2026-03-01T12:00Z')
  const site_id = await app.addSite({ paths: [], consentedVisitors: true, timeZone: 'America/New_York' })
  const company = await companyAgent(app, ring), manager = await company.connect({ scope })
  const { site_version } = await manager.call(list, { site_id })
  const definition = { name, unit: 'consented_visitors', steps: ['/start', 'event:Signup[plan=pro]'] }
  const saved = await manager.call(save, { site_id, origin, site_version, mode: 'create', ...definition, idempotency_key: key() })
  assert.deepEqual(saved.after, definition)
  const range = { site_id, from: '2026-03-01', to: '2026-03-04', dimension: 'funnel',
    filters: ['device:is:mobile', 'utm_campaign:is:winter'] }
  const report = extra => manager.call(stats, { ...range, ...extra })
  const empty = await report({})
  assert.equal(empty.status, 'no_source')
  assert.deepEqual(empty.reasons, ['collection_not_started','window_open'])
  const consented = { id: key(), createdAt: Date.parse('2026-03-02T10:00Z') }
  const page = async (path, campaign, device) => {
    const load = app.event(site_id, { path, campaign, consent: 'granted', consented })
    assert.equal((await app.post('/api/vane/collect', load, '', { origin, 'user-agent': device })).status, 202)
    return load.id
  }
  await at('2026-03-03T04:59Z')
  await page('/start', 'winter', 'Mozilla/5.0 (iPhone) Mobile/15E148 Safari/604.1')
  await at('2026-03-03T05:01Z')
  const last = await page('/finish', 'spring', DESKTOP_CHROME)
  for (const plan of ['free','pro']) {
    const custom = { id: key(), siteId: site_id, page: last, name: 'Signup', props: { plan }, consent: 'granted' }
    const send = () => app.post('/api/vane/custom', custom, '', { origin })
    assert.equal((await send()).status, 202)
    assert.equal((await send()).status, 200)
  }
  await at('2026-03-05T12:00Z')
  const inline = await report({ steps: definition.steps })
  assert.deepEqual(inline.funnels.map(f => f.steps.map(s => s.count)), [[1,0],[1,1]])
  const result = await report({})
  assert.deepEqual(result.funnels, [{ ...inline.funnels[1], name }])
  assert.ok(!JSON.stringify(result).includes(consented.id))
  const html = await (await app.request('/app/sites/' + site_id + '?section=settings', { headers: { cookie: app.owner } })).text()
  assert.ok(html.includes('join@visitor=/start &gt; event:Signup[plan=pro]'))
  const removed = await manager.call(save, { site_id, origin, site_version: saved.site_version,
    mode: 'retire', name, idempotency_key: key() })
  assert.deepEqual(removed.before, definition)
  assert.equal((await report({})).error, 'funnels')
  assert.deepEqual((await report({ steps: definition.steps })).funnels, inline.funnels)
  assert.deepEqual(app.egress, [])
})
