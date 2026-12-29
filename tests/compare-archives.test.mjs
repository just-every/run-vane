import test from 'node:test'
import assert from 'node:assert/strict'
import { isDeepStrictEqual } from 'node:util'
import { refuseEarlierJournal, restoredStatements } from '../scripts/installer/restored.mjs'
import { installation } from './harness.mjs'
import { businessRing, companyAgent } from './agent-door/business.mjs'
import { approvalId, decide, policy, receipt, withheld } from './agent-door/decisions.mjs'
import { contents, ledger } from './hosted-archives.mjs'
import { archives, compare, interruptedRestore, write } from './compare-archives.mjs'
import { autonomousPolicy } from '../src/modules/agent-door/conformance/crypto.mjs'

test('a withdrawn Business call keeps its exact refusal and replay deadline across recovery and restart', async t => {
  const file = await archives(t), older = file('older'), later = file('later'), copy = file('copy')
  const ring = await businessRing(), app = await installation({ vars: ring.vars })
  t.after(() => app.close())
  let active = app
  const site_id = await app.addSite(), company = await companyAgent({ ...app, request: (...args) => active.request(...args) }, ring)
  await ledger(app.inspectDb)
  await company.policy(policy('approval'))
  const authority = { jti: crypto.randomUUID(), exp: Math.floor(Date.now() / 1000) + 240 }
  const scope = 'vane:read vane:goals', client = await company.connect({ scope, ...authority })
  const read = (await client.call('vane.sites.list', {})).pending
  assert.equal((await decide(app, read)).state, 'executed')
  const params = { name: 'vane.growth.brief', arguments: { site_id, to: '2026-03-03', idempotency_key: crypto.randomUUID() } }
  assert.ok((await client.call(params.name, params.arguments)).pending)
  assert.ok((await client.call('vane.sites.list', {})).pending, 'a read has an approval but no replay claim')
  await write(app.inspectDb, older)
  const { rows } = await contents(older)
  assert.equal(rows.agent_door_approvals.length, 3)
  const completed = rows.agent_door_approvals.find(row => row.id === read)
  const pending = new Set(rows.agent_door_approvals.filter(row => row.state === 'pending').map(row => JSON.parse(row.saved).decision_id))
  assert.equal(pending.size, 2)
  assert.equal(rows.agent_door_calls.length, 1)
  const [held] = rows.agent_door_calls
  assert.deepEqual([held.state, held.expires_at], ['pending', null])
  await company.retire(authority)
  await write(app.inspectDb, later)
  const [refusal] = (await contents(later)).rows.agent_door_calls
  assert.equal(refusal.state, 'refused')
  assert.equal(JSON.parse(refusal.outcome).code, 'approval_authority_lost')
  assert.ok(Number.isSafeInteger(refusal.expires_at))

  const unrelated = file('unrelated'), safetyRefusal = error => error.code === 'safety_refusal' && error.exitCode === 4
  await write(app.inspectDb, unrelated, (table, row) => table === 'agent_door_calls' ? { ...row, decision_id: 'another' } : row)
  await assert.rejects(refuseEarlierJournal(older, unrelated), safetyRefusal)

  const restored = await interruptedRestore(t, ring.vars, older, later)
  const db = restored.inspectDb
  const call = await db.prepare('SELECT * FROM agent_door_calls').first()
  assert.equal(call.expires_at, refusal.expires_at)
  assert.ok(isDeepStrictEqual(call, refusal))
  const closed = await db.prepare(`SELECT COUNT(*) AS n FROM agent_door_approvals WHERE state='refused'
    AND json_type(saved,'$.args') IS NULL AND json_type(saved,'$.businessAuthority') IS NULL`).first('n')
  assert.equal(closed, 2)
  const priorRead = await db.prepare('SELECT * FROM agent_door_approvals WHERE id=?').bind(read).first()
  assert.ok(isDeepStrictEqual(priorRead, { ...completed, saved: JSON.stringify({ ...JSON.parse(completed.saved), withdrawn: 'approval_authority_lost' }) }))
  assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM agent_door_calls').first('n'), 1)
  const relay = (await db.prepare('SELECT sequence FROM agent_door_relay ORDER BY sequence').all()).results
  const last = Math.max(...rows.agent_door_relay.map(row => row.sequence))
  const unchanged = rows.agent_door_relay.filter(row => !pending.has(row.decision_id)).map(row => row.sequence).sort((a, b) => a - b)
  assert.deepEqual(relay.map(row => row.sequence), [...unchanged, last + 1, last + 2])
  assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM agent_door_access_revocations').first('n'), 1)
  assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM vane_agent_work').first('n'), 0)
  await write(db, copy)
  compare(0, older, copy, later)
  compare(1, older, copy)
  compare(1, older, older, later)
  compare(1, later, later, older)

  // Make intact archives with one wrong cell apiece, without altering the copy under test.
  await write(db, file('wrong-read'), (table, row) => table === 'agent_door_approvals' && row.id === read ? { ...row, version: completed.version + 1 } : row)
  assert.ok(compare(1, older, file('wrong-read'), later).includes('agent_door_approvals'))
  for (const [name, table, change] of [
    ['later-deadline', 'agent_door_calls', { expires_at: refusal.expires_at + 1 }],
    ['wrong-answer', 'agent_door_calls', { outcome: '{}' }],
    ['wrong-business', 'agent_door_relay', { business: 'other.example' }],
  ]) {
    await write(db, file(name), (target, row) => target === table && row.decision_id === held.decision_id ? { ...row, ...change } : row)
    assert.ok(compare(1, older, file(name), later).includes(table))
  }

  active = restored
  assert.equal((await client.exchange('tools/call', params)).status, 401)
  await withheld((await company.connect({ scope })).exchange('tools/call', params), 'approval_authority_lost', site_id)
  assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM vane_agent_work').first('n'), 0)
  assert.equal(await db.prepare('SELECT expires_at FROM agent_door_calls').first('expires_at'), refusal.expires_at)
  await restored.later(refusal.expires_at - Date.now() + 1)
  await restored.scheduled()
  assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM agent_door_calls').first('n'), 0)
  assert.deepEqual(restored.egress, [])

  // The refusal outlives its replay claim. An older hold cannot recover its deadline from this export.
  const purged = file('purged')
  await write(db, purged)
  await refuseEarlierJournal(later, purged)
  await assert.rejects(refuseEarlierJournal(older, purged), safetyRefusal)
  await assert.rejects(restoredStatements(older, purged), safetyRefusal)
  compare(1, older, copy, purged)
})

test('a later withdrawal leaves rejections, expired requests and another authority’s waiting request intact', async t => {
  const file = await archives(t), older = file('older'), later = file('later'), copy = file('copy')
  const ring = await businessRing(), app = await installation({ vars: ring.vars, movableTime: true })
  t.after(() => app.close())
  let active = app
  const site_id = await app.addSite({ paths: [] })
  const company = await companyAgent({ ...app, request: (...args) => active.request(...args) }, ring)
  await ledger(app.inspectDb)
  const scope = 'vane:read vane:goals', authority = { jti: crypto.randomUUID(), exp: Math.floor(Date.now() / 1000) + 240 }
  const client = await company.connect({ scope, ...authority })
  const { origin, site_version } = await client.call('vane.goals.list', { site_id })
  // The brief and reads have an hour. The goals have four, so one can still be withdrawn and one can wait.
  const review = policy('approval')
  review.rules.push({ id: 'goals', class: 'live', do: 'approval', approver: ['role:owner'], wait: 'PT4H' })
  await company.policy(review, { exp: Math.floor(Date.now() / 1000) + 840 })
  const hold = async (name, args, caller = client) => {
    const params = { name, arguments: args }
    const reply = await withheld(caller.exchange('tools/call', params), 'approval_required', site_id)
    const request = (reply._meta['com.runeditrun/business-request'] ?? reply._meta['com.runeditrun/error']?.business_request).arguments
    assert.equal(request.id, approvalId(reply))
    if (!args.idempotency_key) params.requestState = reply.requestState
    return { request, params }
  }
  const goal = (goal, caller) => hold('vane.goals.save', { site_id, origin, site_version, mode: 'create', goal,
    rule: { kind: 'page', path: '/' + goal }, idempotency_key: crypto.randomUUID() }, caller)
  const rejected = await goal('trial'), expired = await hold('vane.growth.brief', { site_id, to: '2026-03-03', idempotency_key: crypto.randomUUID() })
  const withdrawn = await goal('join'), waiting = await goal('visit', await company.connect({ scope }))
  const declinedRead = await hold('vane.sites.list', {}), lateRead = await hold('vane.sites.list', {})
  await write(app.inspectDb, older)
  const before = (await contents(older)).rows
  assert.deepEqual(before.agent_door_approvals.map(row => row.state), Array(6).fill('pending'))
  for (const { request } of [rejected, declinedRead]) assert.equal((await decide(app, request.id, 'reject')).state, 'rejected')
  const elapsed = 3_601_000
  await app.later(elapsed)
  await app.scheduled()
  await company.retire(authority)
  await company.policy(review, { exp: Math.floor(Date.now() / 1000) + 840 })
  await write(app.inspectDb, later)
  const journal = (await contents(later)).rows
  assert.deepEqual(app.egress, [])
  await app.close()

  active = await interruptedRestore(t, ring.vars, older, later)
  await active.later(elapsed)
  await write(active.inspectDb, copy)
  const rows = (await contents(copy)).rows
  // Rejection and expiry are recorded on the approval. The replay claims must be exactly those in the journal.
  const byDecision = rows => rows.agent_door_calls.toSorted((a, b) => a.decision_id.localeCompare(b.decision_id))
  assert.equal(rows.agent_door_calls.length, 4)
  assert.ok(isDeepStrictEqual(byDecision(rows), byDecision(journal)), 'recovery changed a call or its replay deadline')
  const last = Math.max(...before.agent_door_relay.map(row => row.sequence))
  const answered = rows.agent_door_relay.filter(row => row.sequence > last)
  assert.deepEqual(answered.map(row => row.sequence).sort((a, b) => a - b), [1, 2, 3, 4, 5].map(n => last + n))
  compare(0, older, copy, later)

  const fresh = await company.connect({ scope })
  for (const [{ request, params }, state, code] of [
    [rejected, 'rejected', 'approval_rejected'], [expired, 'ended', 'approval_expired'],
    [withdrawn, 'refused', 'approval_authority_lost'], [waiting, 'pending', 'approval_required'],
    [declinedRead, 'rejected', 'approval_rejected'], [lateRead, 'ended', 'approval_expired'],
  ]) {
    const approval = journal.agent_door_approvals.find(row => row.id === request.id)
    assert.deepEqual([approval.state, JSON.parse(approval.saved).expires_at], [state === 'ended' ? 'expired' : state, request.expires_at])
    for (const archive of [journal, rows]) {
      const relay = archive.agent_door_relay.filter(row => row.decision_id === request.decision)
      assert.deepEqual(relay.map(row => row.business), [request.business])
    }
    const today = await company.today(request)
    assert.deepEqual([today.state, today.approval_expires_at], [state, request.expires_at])
    const reply = await withheld(fresh.exchange('tools/call', params), code, site_id)
    if (state === 'pending') assert.equal(approvalId(reply), request.id)
  }
  assert.equal(await active.inspectDb.prepare('SELECT version FROM vane_sites WHERE id=?').bind(site_id).first('version'), site_version)
  assert.equal(await active.inspectDb.prepare('SELECT COUNT(*) AS n FROM vane_agent_work').first('n'), 0)
  assert.deepEqual(active.egress, [])
})

test('answers after backup keep their execution evidence and replay once without importing later work', async t => {
  const file = await archives(t), older = file('older'), later = file('later'), copy = file('copy')
  const ring = await businessRing(), app = await installation({ vars: ring.vars })
  t.after(() => app.close())
  let active = app
  const site_id = await app.addSite(), company = await companyAgent({ ...app, request: (...args) => active.request(...args) }, ring)
  await ledger(app.inspectDb)
  const scope = 'vane:read vane:goals', authority = { jti: crypto.randomUUID(), exp: Math.floor(Date.now() / 1000) + 240 }
  const client = await company.connect({ scope }), retired = await company.connect({ scope, ...authority })
  const brief = to => ({ name: 'vane.growth.brief', arguments: { site_id, to, idempotency_key: crypto.randomUUID() } })
  const send = (caller, params) => caller.exchange('tools/call', params)
  const saved = await send(client, brief('2026-03-03'))
  assert.ok(saved.body.result.structuredContent.id)
  await company.policy(policy('approval'))
  // A second key for the saved week is a read. The next week needs a write.
  const read = brief('2026-03-03'), writeWeek = brief('2026-03-10'), blocked = brief('2026-03-17')
  const held = []
  for (const params of [read, writeWeek, blocked]) held.push(approvalId(await withheld(send(client, params), 'approval_required', site_id)))
  const list = { name: 'vane.sites.list', arguments: {} }
  const heldList = await withheld(send(retired, list), 'approval_required', site_id)
  list.requestState = heldList.requestState
  await write(app.inspectDb, older)
  const before = (await contents(older)).rows
  for (const id of [held[0], held[1], approvalId(heldList)]) assert.equal((await decide(app, id)).state, 'executed')
  await company.policy(policy('blocked'))
  assert.equal((await decide(app, held[2])).code, 'policy_blocked')
  await company.retire(authority)
  await company.policy(autonomousPolicy(), { exp: Math.floor(Date.now() / 1000) + 840 })
  const receipts = async caller => {
    const out = []
    for (const params of [read, writeWeek]) out.push((await send(caller, params)).body.result._meta[receipt])
    assert.deepEqual(out.map(item => item.approval_id), held.slice(0, 2))
    await withheld(send(caller, blocked), 'policy_blocked', site_id)
    await withheld(send(caller, list), 'approval_authority_lost', site_id)
    return out
  }
  const original = await receipts(client)
  await write(app.inspectDb, later)
  const journal = (await contents(later)).rows
  const execution = JSON.parse(journal.agent_door_approvals.find(row => row.id === held[0]).result).execution_id
  const unrelated = file('unrelated')
  await write(app.inspectDb, unrelated, (table, row) => table === 'agent_door_audit' && row.id === execution
    ? { ...row, row: JSON.stringify({ ...JSON.parse(row.row), decision_id: 'another' }) } : row)
  await assert.rejects(refuseEarlierJournal(older, unrelated), error => error.code === 'safety_refusal' && error.exitCode === 4)

  active = await interruptedRestore(t, ring.vars, older, later)
  await write(active.inspectDb, copy)
  const rows = (await contents(copy)).rows
  assert.equal(rows.agent_door_audit.length, before.agent_door_audit.length + 4)
  assert.equal(rows.agent_door_usage.length, before.agent_door_usage.length + 3)
  assert.equal(rows.agent_door_relay.length, before.agent_door_relay.length + 4)
  for (const call of journal.agent_door_calls) assert.ok(rows.agent_door_calls.some(row => isDeepStrictEqual(row, call)))
  compare(0, older, copy, later)
  // An answered approval with its original pending claim used to look like a faithful restore.
  const stale = before.agent_door_calls.find(row => row.state === 'pending')
  await write(active.inspectDb, file('stale'), (table, row) => table === 'agent_door_calls' && row.decision_id === stale.decision_id ? stale : row)
  assert.ok(compare(1, older, file('stale'), later).includes('agent_door_calls'))
  await write(active.inspectDb, file('wrong-recipient'), (table, row) => table === 'agent_door_relay' && row.decision_id === execution
    ? { ...row, business: 'another.example' } : row)
  assert.ok(compare(1, older, file('wrong-recipient'), later).includes('agent_door_relay'))
  assert.ok(isDeepStrictEqual(await receipts(await company.connect({ scope })), original))
  assert.equal(await active.inspectDb.prepare('SELECT COUNT(*) AS n FROM vane_agent_work').first('n'), 1)
  assert.equal(await active.inspectDb.prepare('SELECT COUNT(*) AS n FROM agent_door_usage').first('n'), rows.agent_door_usage.length)
  assert.deepEqual([...app.egress, ...active.egress], [])
})

test('completed reads stay closed after their deadline or a pause that was lifted before the journal', async t => {
  const file = await archives(t), older = file('older'), later = file('later'), copy = file('copy')
  const ring = await businessRing(), app = await installation({ vars: ring.vars, movableTime: true })
  t.after(() => app.close())
  let active = app
  const site_id = await app.addSite(), company = await companyAgent({ ...app, request: (...args) => active.request(...args) }, ring)
  await ledger(app.inspectDb)
  const scope = 'vane:read vane:goals', initial = await company.connect({ scope })
  const brief = () => ({ site_id, to: '2026-03-03', idempotency_key: crypto.randomUUID() })
  assert.ok((await initial.call('vane.growth.brief', brief())).id)
  const list = { name: 'vane.sites.list', arguments: {} }, lookup = { name: 'vane.growth.brief', arguments: brief() }
  const halfHour = 1_801_000
  for (const params of [list, lookup]) {
    if (params === lookup) await app.later(halfHour)
    await company.policy(policy('approval'))
    const held = await withheld((await company.connect({ scope })).exchange('tools/call', params), 'approval_required', site_id)
    if (params === list) params.requestState = held.requestState
    assert.equal((await decide(app, approvalId(held))).state, 'executed')
  }
  await write(app.inspectDb, older)
  await app.later(halfHour)
  await app.scheduled()
  for (const paused of [true, false]) assert.equal((await app.post('/agents/api/pause', { paused }, app.owner)).status, 200)
  await company.policy(policy('approval'), { exp: Math.floor(Date.now() / 1000) + 840 })
  const closed = async () => {
    const client = await company.connect({ scope })
    await withheld(client.exchange('tools/call', list), 'approval_unbound', site_id)
    await withheld(client.exchange('tools/call', lookup), 'approval_authority_lost', site_id)
  }
  await closed()
  await write(app.inspectDb, later)
  const journal = (await contents(later)).rows
  await app.close()

  active = await interruptedRestore(t, ring.vars, older, later)
  await active.later(2 * halfHour)
  await write(active.inspectDb, copy)
  const rows = (await contents(copy)).rows
  for (const table of ['agent_door_approvals', 'agent_door_calls']) assert.ok(isDeepStrictEqual(rows[table], journal[table]), table)
  assert.ok(isDeepStrictEqual(rows.agent_door_relay, (await contents(older)).rows.agent_door_relay))
  compare(0, older, copy, later)
  await closed()
  assert.deepEqual([...app.egress, ...active.egress], [])
})
