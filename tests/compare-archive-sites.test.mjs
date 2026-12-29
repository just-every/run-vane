import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { installationPortability } from '../scripts/installer/portability.mjs'
import { refuseEarlierJournal, restoredStatements } from '../scripts/installer/restored.mjs'
import { installation } from './harness.mjs'
import { businessRing, companyAgent } from './agent-door/business.mjs'
import { approvalId, decide, ownerRead, policy, withheld } from './agent-door/decisions.mjs'
import { contents, ledger } from './hosted-archives.mjs'
import { archives, compare, interruptedRestore, write } from './compare-archives.mjs'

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
