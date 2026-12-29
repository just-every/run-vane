import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createPortability } from '@runeditrun/rer/modules/portability'
import { exportArchive, importArchive } from '@runeditrun/rer/modules/portability/files'
import { installationPolicy } from '../scripts/installer/portability-policy.mjs'
import { refuseEarlierJournal, restoredStatements, unfinishedRestore } from '../scripts/installer/restored.mjs'
import { installation } from './harness.mjs'
import { ledger, restoreService } from './hosted-archives.mjs'

export async function archives(t) {
  const directory = await mkdtemp(join(tmpdir(), 'vane-compare-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  return name => join(directory, name + '.rer')
}

export async function write(db, path, exportRow) {
  const service = await createPortability({ db, policy: exportRow ? { ...installationPolicy, exportRow } : installationPolicy })
  await exportArchive(service, path, [])
}

export function compare(expected, before, after, journal, diagnostic) {
  const args = ['scripts/installer/compare-archives.mjs', before, after]
  if (journal) args.push('--journal', journal)
  const { status, stdout, stderr } = spawnSync(process.execPath, args, { encoding: 'utf8' })
  assert.equal(status, expected, stdout + stderr)
  if (diagnostic) assert.match(stderr, diagnostic)
  return stdout
}

export async function interruptedRestore(t, vars, older, later) {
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
