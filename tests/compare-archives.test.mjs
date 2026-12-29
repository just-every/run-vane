import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { createPortability } from '@runeditrun/rer/modules/portability'
import { exportArchive, importArchive } from '@runeditrun/rer/modules/portability/files'
import { installationPortability } from '../scripts/installer/portability.mjs'
import { installationPolicy } from '../scripts/installer/portability-policy.mjs'
import { refuseEarlierJournal, restoredStatements, unfinishedRestore } from '../scripts/installer/restored.mjs'
import { installation } from './harness.mjs'
import { businessRing, companyAgent } from './agent-door/business.mjs'
import { approvalId, decide, ownerRead, policy, receipt, withheld } from './agent-door/decisions.mjs'
import { archiveStore, contents, ledger, restore, restoreService } from './hosted-archives.mjs'
import { autonomousPolicy } from '../src/modules/agent-door/conformance/crypto.mjs'

async function archives(t) {
  const directory = await mkdtemp(join(tmpdir(), 'vane-compare-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  return name => join(directory, name + '.rer')
}

async function write(db, path, exportRow) {
  const service = await createPortability({ db, policy: exportRow ? { ...installationPolicy, exportRow } : installationPolicy })
  await exportArchive(service, path, [])
}

function compare(expected, before, after, journal, diagnostic) {
  const args = ['scripts/installer/compare-archives.mjs', before, after]
  if (journal) args.push('--journal', journal)
  const { status, stdout, stderr } = spawnSync(process.execPath, args, { encoding: 'utf8' })
  assert.equal(status, expected, stdout + stderr)
  if (diagnostic) assert.match(stderr, diagnostic)
  return stdout
}

async function interruptedRestore(t, vars, older, later) {
  // Interrupt between the shared import and Vane's final batch. Restart again after it commits.
  if (later) await refuseEarlierJournal(older, later)
  const restored = await installation({ vars, setup: false, movableTime: true })
  t.after(() => restored.close())
  await ledger(restored.inspectDb)
  await importArchive(await restoreService(restored.inspectDb), older, [], later)
  await restored.restart()
  const unfinished = () => unfinishedRestore(older, later, async sql => (await restored.inspectDb.prepare(sql).all()).results)
  assert.ok(await unfinished())
  const { statements } = await restoredStatements(older, later)
  await restored.inspectDb.batch(statements.map(sql => restored.inspectDb.prepare(sql)))
  await restored.restart()
  assert.equal(await unfinished(), undefined)
  return restored
}

async function reservations(t, { approval = true } = {}) {
  const ring = await businessRing(), app = await installation({ vars: ring.vars, movableTime: true })
  t.after(() => app.close())
  let active = app
  const site_id = await app.addSite({ paths: [], goals: { reservation: '/itinerary' } })
  const company = await companyAgent({ ...app, request: (...args) => active.request(...args) }, ring)
  await ledger(app.inspectDb)
  const scope = 'vane:read vane:goals'
  let client
  const connect = async () => {
    if (approval) await company.policy(policy('approval', 'live'))
    client = await company.connect({ scope })
  }
  const live = async () => {
    const { site_version, goals } = await company('vane.goals.list', { site_id }, { scope })
    return [site_version, goals.find(item => item.goal === 'reservation').rule]
  }
  assert.deepEqual(await live(), [1, { kind: 'page', path: '/itinerary' }])
  await connect()
  const save = rule => client.exchange('tools/call', { name: 'vane.goals.save', arguments: { site_id, origin: 'https://fern.example', site_version: 1,
    mode: 'replace', goal: 'reservation', rule, idempotency_key: crypto.randomUUID() } })
  const hold = async rule => {
    const held = await withheld(save(rule), 'approval_required', site_id)
    const request = (held._meta['com.runeditrun/business-request'] ?? held._meta['com.runeditrun/error']?.business_request).arguments
    assert.equal(request.id, approvalId(held))
    return request
  }
  const recover = async (backup, journal) => {
    active = await interruptedRestore(t, ring.vars, backup, journal)
    await active.signIn()
    const setup = await active.request('/setup', { method: 'POST', headers: { origin: active.origin,
      'content-type': 'application/x-www-form-urlencoded', cookie: active.owner }, body: 'confirm=yes' })
    assert.equal(setup.status, 303)
    assert.equal((await active.request('/setup', { headers: { cookie: active.owner } })).headers.get('location'), '/app')
    return active
  }
  return { app, site_id, hold, live, today: company.today, recover, save, connect }
}

async function proposeReservation(app, siteId, path) {
  const site = (await ownerRead(app, '/api/vane/sites')).find(row => row.id === siteId)
  const proposal = await app.post('/api/vane/commands', { command: 'site.configure', input: { siteId,
    name: site.name, origin: site.origin, config: { ...site.config, goals: { reservation: path } } } }, app.owner)
  assert.equal(proposal.status, 201)
  return (await proposal.json()).id
}

const deposit = { kind: 'page', path: '/deposit-paid' }
const confirmed = { kind: 'event', event: 'SeatConfirmed', props: { tier: 'studio' }, revenue: false }
const mixedSettings = error => error.code === 'safety_refusal' && error.exitCode === 4 &&
  /site.*--input.*--journal/i.test(error.message) && !/reservation|SeatConfirmed|deposit-paid|fern\.example/.test(error.message)

test('a mixed restore cannot offer a competing goal after another save ran, even if both requests came after backup', async t => {
  const file = await archives(t), first = file('first'), older = file('older'), later = file('later')
  const { app, hold, live, today, recover } = await reservations(t)
  await write(app.inspectDb, first)
  const a = await hold(deposit), b = await hold(confirmed)
  await write(app.inspectDb, older)
  assert.equal((await decide(app, b.id)).state, 'executed')
  await write(app.inspectDb, later)
  const journal = (await contents(later)).rows
  assert.equal(journal.agent_door_approvals.find(row => row.id === a.id).state, 'pending')
  assert.equal((await decide(app, a.id)).code, 'goal_conflict')
  await write(app.inspectDb, file('recorded'))
  await app.close()

  await assert.rejects(refuseEarlierJournal(first, older), mixedSettings, 'the older backup cannot carry later-only holds')
  const root = await mkdtemp(join(tmpdir(), 'vane-empty-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  for (const path of [older, first]) {
    await assert.rejects(refuseEarlierJournal(path, later), mixedSettings)
    await assert.rejects(installationPortability().import({ root, target: 'local', path, journal: later }), mixedSettings)
    assert.deepEqual(await readdir(root), [], 'refusal must precede migration, staging and finishing')
    await assert.rejects(restoredStatements(path, later), mixedSettings)
    compare(1, path, path, later, /site rule.*without --journal/)
  }

  // The later export on its own survives both restarts, with the real rule and its one execution.
  const intact = await recover(later)
  assert.deepEqual(await live(), [2, confirmed])
  assert.equal((await today(b)).state, 'executed')
  assert.equal((await today(a)).status, 404)
  const refused = await decide(intact, a.id)
  assert.deepEqual([refused.state, refused.code], ['refused', 'goal_conflict'])
  await intact.restart()
  assert.equal((await today(a)).state, 'refused')
  assert.deepEqual(await live(), [2, confirmed])
  const rows = await intact.dump(), saved = journal.agent_door_approvals.find(row => row.id === b.id)
  const execution = JSON.parse(saved.result).execution_id
  assert.equal(rows.vane_proposals.length, 2)
  for (const proposal of journal.vane_proposals) assert.ok(rows.vane_proposals.some(row => isDeepStrictEqual(row, proposal)))
  for (const [table, column, id] of [['agent_door_approvals', 'id', b.id], ['agent_door_calls', 'decision_id', b.decision],
    ['agent_door_audit', 'id', execution], ['agent_door_usage', 'decision_id', execution]]) {
    const kept = journal[table].find(row => row[column] === id)
    assert.ok(kept && rows[table].some(row => isDeepStrictEqual(row, kept)), table)
  }
  await intact.close()

  // When both copies already have B, only A's recorded refusal needs to come across.
  const settled = await recover(later, file('recorded'))
  assert.equal((await today(a)).state, 'refused')
  assert.equal((await ownerRead(settled, '/agents/api/approvals/' + a.id)).approval.code, 'goal_conflict')
  assert.equal((await today(b)).state, 'executed')
  assert.deepEqual(await live(), [2, confirmed])
})

test('a direct site save has no hold to match and equal versions can still disagree after it', async t => {
  const file = await archives(t), older = file('older'), later = file('later'), drift = file('drift')
  const { app, live, save } = await reservations(t, { approval: false })
  await write(app.inspectDb, older)
  await save(deposit)
  assert.deepEqual(await live(), [2, deposit])
  await write(app.inspectDb, later)
  const { rows } = await contents(later)
  assert.equal(rows.agent_door_approvals, undefined)
  assert.equal(rows.vane_proposals.length, 2)
  await assert.rejects(refuseEarlierJournal(older, later), mixedSettings)
  await write(app.inspectDb, drift, (table, row) => table === 'vane_sites'
    ? { ...row, config_json: row.config_json.replace('/deposit-paid', '/elsewhere') } : row)
  await assert.rejects(refuseEarlierJournal(later, drift), mixedSettings)
})

test('an expired goal that lost its arguments during cleanup leaves an unchanged hold usable', async t => {
  const file = await archives(t), older = file('older'), later = file('later')
  const { app, hold, connect, recover, today, live } = await reservations(t)
  const a = await hold(deposit), elapsed = 3_601_000
  await app.later(elapsed)
  await connect()
  const b = await hold(confirmed)
  await write(app.inspectDb, older)
  await write(app.inspectDb, later)
  const expired = (await contents(later)).rows.agent_door_approvals.find(row => row.id === a.id)
  assert.equal(expired.state, 'pending')
  assert.equal(JSON.parse(expired.saved).args, undefined)
  await app.close()

  const copy = await recover(older, later)
  await copy.later(elapsed)
  assert.equal((await today(a)).state, 'ended')
  const path = '/agents/api/approvals/' + a.id
  const { approval: { revision, summary_sha256, state } } = await ownerRead(copy, path)
  assert.equal(state, 'expired')
  assert.equal((await copy.post(path + '/approve', { revision, summary_sha256 }, copy.owner)).status, 409)
  const waiting = await today(b)
  assert.deepEqual([waiting.state, waiting.approval_expires_at], ['pending', b.expires_at])
  assert.equal((await decide(copy, b.id)).state, 'executed')
  await copy.restart()
  assert.deepEqual(await live(), [2, confirmed])
})

test('a native proposal cannot reopen against the older version after a competing approval or its own approval', async t => {
  const file = await archives(t), app = await installation()
  t.after(() => app.close())
  const site = await app.addSite({ paths: [], goals: { reservation: '/itinerary' } })
  await ledger(app.inspectDb)
  const a = await proposeReservation(app, site, '/deposit-paid')
  await write(app.inspectDb, file('first'))
  const b = await proposeReservation(app, site, '/booked')
  await write(app.inspectDb, file('both'))
  assert.equal((await app.form({ operation: 'proposal.approve', id: b }, app.owner)).status, 303)
  await write(app.inspectDb, file('approved'))
  await assert.rejects(refuseEarlierJournal(file('first'), file('approved')), mixedSettings)
  assert.equal((await app.form({ operation: 'proposal.reject', id: a }, app.owner)).status, 303)
  await write(app.inspectDb, file('settled'))
  await assert.rejects(refuseEarlierJournal(file('both'), file('settled')), mixedSettings)
  assert.equal((await restoredStatements(file('first'), file('settled'))).ended.vane_proposals, 1)
})

test('a held goal needs the unchanged native site and approved proposals, even at the same version', async t => {
  const file = await archives(t), older = file('older'), unchanged = file('unchanged')
  const { app, site_id, hold, live, today, recover } = await reservations(t)
  const a = await hold(deposit)
  await write(app.inspectDb, older)
  // Two independently valid exports, each with one different rule and all IDs, versions and decisions unchanged.
  for (const [table, column] of [['vane_sites', 'config_json'], ['vane_proposals', 'payload_json']]) {
    await write(app.inspectDb, file(table), (target, row) => target === table
      ? { ...row, [column]: row[column].replace('/itinerary', '/elsewhere') } : row)
    await assert.rejects(refuseEarlierJournal(older, file(table)), mixedSettings)
  }
  await app.addSite({ name: 'Elm', origin: 'https://elm.example' })
  await write(app.inspectDb, unchanged)
  const id = await proposeReservation(app, site_id, '/booked')
  assert.equal((await app.form({ operation: 'proposal.approve', id }, app.owner)).status, 303)
  await write(app.inspectDb, file('changed'))
  await assert.rejects(refuseEarlierJournal(older, file('changed')), mixedSettings)
  assert.equal((await decide(app, a.id)).code, 'goal_conflict')
  await write(app.inspectDb, file('conflict'))
  await app.close()

  // Once the refusal is recorded it stays final, with the exact evidence and deadline.
  const closed = await recover(older, file('conflict'))
  const { approval } = await ownerRead(closed, '/agents/api/approvals/' + a.id)
  assert.deepEqual([approval.state, approval.code, (await today(a)).state], ['refused', 'goal_conflict', 'refused'])
  const journal = (await contents(file('conflict'))).rows
  const [call] = journal.agent_door_calls
  assert.ok(isDeepStrictEqual(await closed.inspectDb.prepare('SELECT * FROM agent_door_calls').first(), call))
  await closed.close()

  const waiting = await recover(older, unchanged)
  const ask = await today(a)
  assert.deepEqual([ask.state, ask.approval_expires_at], ['pending', a.expires_at])
  assert.equal((await decide(waiting, a.id)).state, 'executed')
  await waiting.restart()
  assert.deepEqual(await live(), [2, deposit])
  assert.equal((await today(a)).state, 'executed')
})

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

test('only the two NULLs added in 0140 compare equal to their absence in an earlier backup', async t => {
  const file = await archives(t), older = file('older'), copy = file('copy')
  // The schema through 0136 is the one 0.1.55 exported. Use the current reader and the actual D1 migrations.
  const db = await archiveStore(t, '0137')
  await db.batch([
    "INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES('owner','owner@example.test','Owner','owner','active',1)",
    "INSERT INTO vane_sites(id,name,origin,config_json,created_at) VALUES('fern','Fern','https://fern.example','{}',1)",
    `INSERT INTO vane_alerts(id,site_id,metric,direction,threshold,cooldown_hours,created_by,created_at)
      VALUES('one','fern','visitors','below',4,6,'owner',1),('off','fern','visitors','below',4,6,'owner',1)`,
    "INSERT INTO vane_tracking_outages(id,site_id,start_at,end_at) VALUES('two','fern',1000,3000)",
  ].map(sql => db.prepare(sql)))
  await write(db, older)
  const prior = (await contents(older)).rows
  const restored = await restore(t, older)
  await restored.archive(copy)
  const current = (await contents(copy)).rows
  for (const [table, column] of [['vane_alerts', 'silent_json'], ['vane_tracking_outages', 'note']]) {
    assert.ok(!Object.hasOwn(prior[table][0], column))
    assert.deepEqual(current[table], prior[table].map(row => ({ ...row, [column]: null })))
  }
  compare(0, older, copy)
  compare(1, copy, older)
  const fresh = await restore(t, copy)
  await fresh.archive(file('fresh'))
  compare(0, copy, file('fresh'))

  await restored.db.batch(["UPDATE vane_alerts SET silent_json='[]'", "UPDATE vane_tracking_outages SET note='a private note'"].map(sql => restored.db.prepare(sql)))
  await restored.archive(file('filled'))
  for (const before of [older, copy]) {
    const difference = compare(1, before, file('filled'))
    assert.match(difference, /vane_alerts/)
    assert.match(difference, /vane_tracking_outages/)
    assert.doesNotMatch(difference, /a private note/)
  }
  await restored.db.batch(['UPDATE vane_alerts SET silent_json=NULL, threshold=threshold+1', 'DELETE FROM vane_tracking_outages'].map(sql => restored.db.prepare(sql)))
  await restored.archive(file('changed'))
  const difference = compare(1, older, file('changed'))
  assert.match(difference, /vane_alerts/)
  assert.match(difference, /vane_tracking_outages/)

  // A later deletion must account for the right alert, even with exactly one row gone either way.
  const later = file('later')
  await db.prepare("DELETE FROM vane_alerts WHERE id='off'").run()
  await write(db, later)
  const kept = await restore(t, older, later)
  await kept.archive(file('kept'))
  compare(0, older, file('kept'), later)
  await kept.db.prepare("UPDATE vane_alerts SET id='off' WHERE id='one'").run()
  await kept.archive(file('wrong-alert'))
  compare(1, older, file('wrong-alert'), later)
})
