import test from 'node:test'
import assert from 'node:assert/strict'
import { archiveStore, contents, restore } from './hosted-archives.mjs'
import { archives, compare, write } from './compare-archives.mjs'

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
