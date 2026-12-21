import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { installation } from './harness.mjs'
import { businessRing, companyAgent } from './agent-door/business.mjs'
import { approvalId, decide, decision, ownerRead, policy, receipt, withheld } from './agent-door/decisions.mjs'
import { autonomousPolicy } from '../src/modules/agent-door/conformance/crypto.mjs'

const scope = 'vane:read vane:funnels', save = 'vane.funnels.save', list = 'vane.funnels.list'
const stats = 'vane.stats.query', name = 'private-signup', steps = ['/private-offer','goal:signup']
const hash = s => createHash('sha256').update(s).digest('hex')
const live = action => {
  const doc = policy(action, 'live')
  doc.rules.at(-1).seed = 'vane'
  return doc
}
const tools = async client => (await client.rpc('tools/list')).tools.filter(t => t.name.startsWith('vane.funnels.'))
const send = (client, tool, args, requestState) => client.exchange('tools/call', { name: tool, arguments: args, requestState })

async function setup(t) {
  const ring = await businessRing(), app = await installation({ vars: ring.vars })
  t.after(() => app.close())
  const site_id = await app.addSite({ paths: [] }), other = await app.addSite({ origin: 'https://east.example' })
  const email = 'analyst@example.test'
  await app.inspectDb.prepare("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES('analyst',?,'Analyst','member','active',1)").bind(email).run()
  const grant = async (role, id) => assert.equal((await app.form({ operation: 'team.grant', operatorId: 'analyst',
    role, scope: 'selected', ['site_' + id]: 'on' }, app.owner)).status, 303)
  await grant('analyst', site_id)
  const company = await companyAgent(app, ring, { team: [email] })
  const owner = await company.connect({ scope }), analyst = await company.as(email).connect({ scope })
  const { origin, site_version } = await analyst.call(list, { site_id })
  const change = () => ({ site_id, origin, site_version, mode: 'create', name, steps, unit: 'visits', idempotency_key: crypto.randomUUID() })
  const history = async () => (await ownerRead(app, '/api/vane/proposals')).filter(p => p.command === 'site.configure')
  return { app, company, owner, analyst, grant, site_id, other, change, history, hidden: [site_id, origin, name, steps[0]] }
}

test('Only current paired site delegation and owner approval let an analyst write or recover a private receipt', async t => {
  const { app, company, analyst, grant, site_id, other, change, history, hidden } = await setup(t)
  for (const value of ['vane:read', 'vane:funnels', 'vane:read vane:goals vane:rollup vane:search vane:repair', 'vane:read vane:* *']) {
    const client = await company.connect({ scope: value })
    assert.deepEqual(await tools(client), [])
    assert.equal((await client.call(save, change())).error, 'insufficient_scope')
    assert.equal((await client.call(list, { site_id })).error, 'insufficient_scope')
  }
  assert.match((await analyst.rpc('initialize')).instructions, /vane:funnels.*vane.funnels.save/)
  assert.deepEqual((await tools(analyst)).map(t => [t.name, t.annotations.readOnlyHint, t._meta['com.runeditrun/scope']]),
    [[list, true, 'vane:funnels'], [save, false, 'vane:funnels']])
  for (const tool of ['vane.goals.list','vane.goals.save','vane.rollups.create','vane.tracking.repair','vane.search.pages'])
    assert.equal((await analyst.call(tool, change())).error, 'insufficient_scope')
  const wrong = await company.connect({ scope, aud: app.origin + '/api/v1/mcp' })
  assert.equal((await wrong.call(save, change())).status, 401)
  assert.equal((await analyst.call(list, { site_id: other })).error, 'forbidden')
  assert.equal((await analyst.call(save, { ...change(), site_id: other })).error, 'forbidden')
  assert.equal((await analyst.call(save, change())).error, 'forbidden')
  await app.inspectDb.prepare("UPDATE oa_operators SET role='admin' WHERE id='analyst'").run()
  await grant('admin', site_id)
  await company.policy(live('review'))
  assert.equal((await analyst.call(save, change())).error, 'forbidden')
  await app.inspectDb.prepare("UPDATE oa_operators SET role='member' WHERE id='analyst'").run()
  await grant('analyst', site_id)
  await company.policy(live('approval'))
  const hold = async args => approvalId(await withheld(send(analyst, save, args), 'approval_required', ...hidden))
  const lost = await hold(change())
  await grant('viewer', site_id)
  assert.deepEqual(await tools(analyst), [])
  assert.equal((await decide(app, lost)).state, 'refused')
  await grant('analyst', site_id)
  const narrowed = await hold(change())
  await grant('analyst', other)
  assert.equal((await decide(app, narrowed)).state, 'refused')
  await grant('analyst', site_id)
  assert.equal((await history()).length, 0)
  const args = change(), id = await hold(args), stale = await hold(change())
  // Lose the approval response after the owner submits a verified decision.
  const path = '/agents/api/approvals/' + id
  const { approval } = await ownerRead(app, path)
  const { idempotency_key, ...selection } = args
  assert.equal(approval.summary.items[1], 'Selection SHA-256 ' + hash(JSON.stringify([save, selection, null])))
  const response = await app.post(path + '/approve', { revision: approval.revision, summary_sha256: approval.summary_sha256 }, app.owner)
  assert.equal(response.status, 200)
  await response.body.cancel()
  await app.restart()
  const result = (await send(analyst, save, args)).body.result
  assert.equal(result._meta[receipt].decision.id, approval.decision_id)
  assert.deepEqual(result.structuredContent.after.steps, steps)
  assert.equal((await decide(app, stale)).state, 'refused')
  await company.policy(live('blocked'))
  await withheld(send(analyst, save, args), 'policy_blocked', ...hidden)
  await company.policy(policy('review'))
  const recovered = (await send(analyst, save, args)).body.result
  assert.deepEqual(recovered._meta[receipt], result._meta[receipt])
  assert.notEqual(recovered._meta[decision].revision, result._meta[receipt].decision.revision)
  const query = { site_id, dimension: 'funnel', steps, from: '2026-03-01', to: '2026-03-02', filters: ['utm_campaign:is:private-winter'] }
  for (const [tool, input] of [[list, { site_id }], [stats, query]]) assert.ok((await send(analyst, tool, input)).body.result._meta['com.runeditrun/review'])
  await company.policy(policy('approval'))
  const held = await withheld(send(analyst, list, { site_id }), 'approval_required', ...hidden)
  assert.equal((await decide(app, approvalId(held))).state, 'executed')
  const read = () => send(analyst, list, { site_id }, held.requestState)
  assert.deepEqual((await read()).body.result.structuredContent.funnels[0], result.structuredContent.after)
  const { reviews } = await ownerRead(app, '/agents/api/reviews')
  const { approvals } = await ownerRead(app, '/agents/api/approvals')
  assert.equal(reviews.length, 2)
  for (const row of [...reviews, ...approvals]) {
    assert.match(row.summary.items[1], /^Selection SHA-256 [a-f0-9]{64}$/)
    for (const value of [...hidden, 'private-winter']) assert.ok(!JSON.stringify(row).includes(value))
  }
  await grant('analyst', other)
  await withheld(read(), 'forbidden', ...hidden)
  await withheld(send(analyst, save, args), 'forbidden', ...hidden)
  const changes = await history()
  assert.equal(changes.length, 1)
  assert.equal(changes[0].id, result.structuredContent.proposal_id)
  const payload = JSON.parse(changes[0].payload_json)
  assert.equal(payload.authority.sponsor, 'analyst')
  assert.equal(payload.authority.owner, changes[0].approved_by)
  const audit = await ownerRead(app, '/agents/api/audit')
  const applied = audit.rows.filter(row => row.tool === save && row.outcome === 'done')
  assert.equal(applied.length, 1)
  assert.equal(applied[0].operation_id, payload.authority.operation)
  assert.deepEqual(applied[0].resource, { kind: 'site', id: 'sha256:' + hash(site_id) })
  assert.deepEqual(app.egress, [])
})

test('Review, both pauses, bearer retirement, withdrawal and Stop cover new changes, pending approvals and replay', async t => {
  const { app, company, owner, site_id, change, history, hidden } = await setup(t)
  await company.policy(live('review'))
  const args = change(), result = await owner.call(save, args)
  assert.ok(result.proposal_id, result.error)
  assert.deepEqual(await owner.call(save, args), result)
  assert.equal((await owner.call(save, { ...args, steps: ['/', '/thanks'] })).error, 'idempotency_conflict')
  const next = () => ({ name, site_id, origin: args.origin, site_version: result.site_version,
    mode: 'retire', idempotency_key: crypto.randomUUID() })
  const { reviews } = await ownerRead(app, '/agents/api/reviews')
  assert.equal(reviews.length, 1)
  assert.equal(reviews[0].tool, save)
  assert.equal((await app.post('/agents/api/reviews/' + reviews[0].id + '/reviewed', {}, app.owner)).status, 200)
  const pause = async paused => assert.equal((await app.post('/agents/api/pause', { paused }, app.owner)).status, 200)
  const denied = async (client, code) => {
    await withheld(send(client, list, { site_id }), code, ...hidden)
    for (const input of [args, next()]) await withheld(send(client, save, input), code, ...hidden, result.proposal_id)
  }
  await pause(true)
  await denied(owner, 'agents_paused')
  await pause(false)
  await company.policy(autonomousPolicy(), { paused: true })
  await denied(owner, 'agents_paused')
  await company.policy(live('approval'))
  const claims = { jti: crypto.randomUUID(), exp: Math.floor(Date.now()/1000) + 300 }
  const retired = await company.connect({ scope, ...claims })
  const retirement = next()
  const held = await withheld(send(retired, save, retirement), 'approval_required', ...hidden)
  const { idempotency_key, ...selection } = retirement
  const path = '/agents/api/approvals/' + approvalId(held)
  assert.equal((await ownerRead(app, path)).approval.summary.items[1],
    'Selection SHA-256 ' + hash(JSON.stringify([save, selection, result.after])))
  await company.retire(claims)
  await app.restart()
  await denied(retired, 'unauthenticated')
  assert.equal((await decide(app, approvalId(held))).state, 'refused')
  await withheld(send(owner, save, args), 'approval_required', ...hidden, result.proposal_id)
  await company.policy(autonomousPolicy())
  assert.deepEqual(await owner.call(save, args), result)
  await company.policy(live('approval'))
  const pending = await owner.call(save, next())
  assert.ok(pending.pending)
  await company.revoke()
  await denied(owner, 'unauthenticated')
  assert.equal((await decide(app, pending.pending)).state, 'refused')
  const fresh = await company.connect({ scope, consent: crypto.randomUUID() })
  assert.deepEqual((await fresh.call(list, { site_id })).funnels, [result.after])
  await company.stop()
  await app.restart()
  await denied(fresh, 'unauthenticated')
  assert.equal((await history()).length, 1)
  assert.deepEqual(app.egress, [])
})
