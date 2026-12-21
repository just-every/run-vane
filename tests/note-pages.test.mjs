import assert from 'node:assert/strict'
import test from 'node:test'
import { fixture, goalSave, key } from './agent-door/management.mjs'
import { approvalId, decide, policy, withheld } from './agent-door/decisions.mjs'
import { autonomousPolicy } from '../src/modules/agent-door/conformance/crypto.mjs'

const scope = 'vane:read vane:annotations', list = 'vane.annotations.list', save = 'vane.annotations.save'
const from = '2026-03-01', to = '2026-03-02', text = 'Morning launch'
async function busyDay(t) {
  const f = await fixture(t)
  const { sponsor, site_id } = f
  const analyst = await sponsor.connect({ scope })
  const query = { site_id, from, to, limit: 2 }
  const { origin, site_version, history_version } = await analyst.call(list, query)
  const site = { site_id, origin, site_version, history_version }
  const create = (day = from, client = analyst) => client.call(save, {
    ...site, mode: 'create', day, text, idempotency_key: key(),
  })
  const ids = []
  for (let i = 0; i < 4; i++) ids.push((await create()).annotation_id)
  const start = async () => {
    const page = await analyst.call(list, query)
    assert.ok(page.next_cursor, page.error)
    return { ...query, cursor: page.next_cursor }
  }
  return { ...f, analyst, site, ids: ids.sort(), create, query, start }
}

test('DASH-009 continuation binds exact selection and principal, changes require a fresh scan', async t => {
  const { app, company, analyst, sponsor, other, site, site_id, grant, ids, create, query, start, form, optIn, client, goal, rights } = await busyDay(t)
  // Select the intended agent before other agents appear in Team.
  const selected = await form()
  const schema = (await analyst.rpc('tools/list')).tools.find(tool => tool.name === list).inputSchema
  assert.equal(schema.properties.limit.maximum, 100)
  assert.equal(schema.properties.cursor.type, 'string')
  const sibling = sub => company.as('manager@example.test').connect({
    scope, act: { sub, name: 'Sibling', specialist: 'analytics analyst' },
  })
  const earlier = await sibling('aaa-sibling')
  const later = await sibling('zzz-sibling')
  const owner = await company.connect({ scope })
  for (const client of [earlier, later, owner]) assert.ok((await create(from, client)).annotation_id)
  assert.ok((await create(to)).annotation_id)
  const first = await analyst.call(list, query)
  const next = { ...query, cursor: first.next_cursor }
  const last = await analyst.call(list, next)
  assert.equal(last.next_cursor, null)
  assert.deepEqual(await analyst.call(list, next), last)
  assert.deepEqual([...first.annotations, ...last.annotations].map(n => n.annotation_id), ids)
  assert.ok(!next.cursor.includes(site_id) && !next.cursor.includes(ids[1]))
  const expired = async (args, client = analyst) =>
    withheld(client.exchange('tools/call', { name: list, arguments: args }), 'annotation_conflict', text, ...ids)
  for (const client of [earlier, later, owner, await sponsor.connect({ scope, consent: key() }),
    await sponsor.connect({ scope, client_id: 'other-client' })]) await expired(next, client)
  for (const extra of [{ from: '2026-02-28' }, { to: '2026-03-03' }, { limit: 1 }, { cursor: 'invalid' },
    { cursor: next.cursor + '.extra' }, { cursor: (next.cursor[0] === 'A' ? 'B' : 'A') + next.cursor.slice(1) }])
    await expired({ ...next, ...extra })
  for (const extra of [{ limit: 0 }, { limit: 101 }, { limit: 1.5 }, { cursor: '' }, { cursor: null }, { cursor: 'a'.repeat(513) }])
    assert.ok((await analyst.call(list, { ...query, ...extra })).isError)
  assert.equal((await analyst.call(list, { ...next, site_id: other })).error, 'forbidden')
  await grant(other)
  await expired({ ...next, site_id: other })
  await grant(site_id)
  const wider = { ...query, to: '2026-03-03' }
  const middle = await analyst.call(list, { ...wider, cursor: (await analyst.call(list, wider)).next_cursor })
  const end = await analyst.call(list, { ...wider, cursor: middle.next_cursor })
  assert.deepEqual(end.annotations.map(n => n.day), [to])
  assert.equal(end.next_cursor, null)
  const { annotation_id, revision } = last.annotations[1]
  const replace = { ...site, annotation_id, revision, mode: 'replace', day: from, text: 'Evening', idempotency_key: key() }
  const updated = await analyst.call(save, replace)
  assert.equal(updated.mode, 'replace')
  await expired(next)
  const beforeRetire = await start()
  const retire = { ...site, annotation_id, revision, mode: 'retire', idempotency_key: key() }
  assert.equal((await analyst.call(save, retire)).error, 'annotation_conflict')
  assert.equal((await analyst.call(save, { ...retire, revision: updated.revision, idempotency_key: key() })).mode, 'retire')
  await expired(beforeRetire)
  const beforeDelete = await start()
  assert.equal((await app.form({ operation: 'annotation.delete', id: ids[0] }, app.owner)).status, 303)
  await expired(beforeDelete)
  assert.deepEqual((await analyst.call(list, query)).annotations.map(n => n.annotation_id), ids.slice(1, 3))
  const stale = await analyst.call(list, wider)
  const team = await (await app.request('/app?section=team', { headers: { cookie: app.owner } })).text()
  const agents = [...team.matchAll(/name="agent" value="([^"]+)"/g)].map(match => match[1])
  assert.deepEqual(agents, ['aaa-sibling', selected.agent, 'zzz-sibling'])
  assert.equal(await optIn(), selected.agent)
  assert.ok((await rights()).delegation_revision)
  assert.ok((await client.call(goalSave, goal((await rights()).delegation_revision))).proposal_id)
  await expired({ ...wider, cursor: stale.next_cursor })
  assert.deepEqual(app.egress, [])
})

test('DASH-009 each page needs live authority, including an approved read after erasure', async t => {
  const { app, analyst, sponsor, company, grant, site_id, query, start } = await busyDay(t)
  const args = await start()
  const read = (client, requestState) => client.exchange('tools/call', { name: list, arguments: args, requestState })
  const denied = (code, client = analyst) => withheld(read(client), code, text)
  await denied('insufficient_scope', await sponsor.connect({ scope: 'vane:read' }))
  await denied('unauthenticated', await sponsor.connect({ scope, aud: app.origin + '/api/v1/mcp' }))
  const pause = async paused => assert.equal((await app.post('/agents/api/pause', { paused }, app.owner)).status, 200)
  await pause(true)
  await denied('agents_paused')
  await pause(false)
  await grant(site_id, 'viewer')
  await denied('insufficient_scope')
  await grant(site_id)
  await company.policy(autonomousPolicy(), { paused: true })
  await denied('agents_paused')
  await company.policy(policy('blocked'))
  await denied('policy_blocked')
  await company.policy(policy('approval'))
  const held = await withheld(read(analyst), 'approval_required', text)
  assert.equal((await decide(app, approvalId(held))).state, 'executed')
  const approved = () => read(analyst, held.requestState)
  assert.equal((await approved()).body.result.structuredContent.annotations.length, 2)
  const erase = await app.post('/api/vane/commands', { command: 'history.erase', input: { siteId: site_id } }, app.owner)
  assert.equal((await app.form({ operation: 'proposal.approve', id: (await erase.json()).id }, app.owner)).status, 303)
  await withheld(approved(), 'annotation_conflict', text)
  await company.policy(autonomousPolicy())
  await denied('annotation_conflict')
  const empty = await analyst.call(list, query)
  assert.deepEqual(empty.annotations, [])
  assert.equal(empty.next_cursor, null)
  const claims = { jti: key(), exp: Math.floor(Date.now()/1000) + 300 }
  const retired = await sponsor.connect({ scope, ...claims })
  await company.retire(claims)
  await denied('unauthenticated', retired)
  await company.revoke()
  await denied('unauthenticated')
  const fresh = await sponsor.connect({ scope, consent: key() })
  await company.stop()
  await app.restart()
  await denied('unauthenticated', fresh)
  assert.deepEqual(app.egress, [])
})
