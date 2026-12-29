import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { createPortability } from '@runeditrun/rer/modules/portability'
import { exportArchive, importArchive } from '@runeditrun/rer/modules/portability/files'
import { installationPolicy } from '../scripts/installer/portability-policy.mjs'
import { refuseEarlierJournal, restoredStatements, unfinishedRestore } from '../scripts/installer/restored.mjs'
import { installation } from './harness.mjs'
import { businessRing, companyAgent } from './agent-door/business.mjs'
import { decide, policy, withheld } from './agent-door/decisions.mjs'
import { archiveStore, contents, ledger, restore, restoreService } from './hosted-archives.mjs'

async function archives(t) {
  const directory = await mkdtemp(join(tmpdir(), 'vane-compare-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  return name => join(directory, name + '.rer')
}

async function write(db, path, exportRow) {
  const service = await createPortability({ db, policy: exportRow ? { ...installationPolicy, exportRow } : installationPolicy })
  await exportArchive(service, path, [])
}

function compare(expected, before, after, journal) {
  const args = ['scripts/installer/compare-archives.mjs', before, after]
  if (journal) args.push('--journal', journal)
  const { status, stdout, stderr } = spawnSync(process.execPath, args, { encoding: 'utf8' })
  assert.equal(status, expected, stdout + stderr)
  return stdout
}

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

  // Interrupt between the shared import and Vane's final batch. Restart again after it commits.
  await refuseEarlierJournal(older, later)
  const restored = await installation({ vars: ring.vars, setup: false, movableTime: true })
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
