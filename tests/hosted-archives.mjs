import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { readdir, readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { readArchive, createPortability } from '@runeditrun/rer/modules/portability'
import { exportArchive, fileRecords, importArchive } from '@runeditrun/rer/modules/portability/files'
import { migrationReplay } from '@runeditrun/rer/modules/portability/migration-history'
import { appliedMigrations, platformMigrationDeclaration } from '@runeditrun/rer/portability-migrations'
import { installationPolicy } from '../scripts/installer/portability-policy.mjs'
import { freshDeploymentPolicy } from '../scripts/installer/remote-import.mjs'
import { restoredStatements, unfinishedRestore } from '../scripts/installer/restored.mjs'
import { localWorker } from './local-worker.mjs'
const { unstable_splitSqlQuery: split } = createRequire(import.meta.url)('wrangler')

const ACCOUNT = 'a'.repeat(32), DATABASE = '11111111-2222-4333-8444-555555555555'
const files = (await readdir('migrations/core')).filter(name => name.endsWith('.sql')).sort()
// The harness applies the migrations itself; Wrangler, which deploys them, also records each one.
export const ledger = (db, applied = files) => db.batch([db.prepare('CREATE TABLE d1_migrations(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT UNIQUE,applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL)'),
  ...applied.map(name => db.prepare('INSERT INTO d1_migrations(name) VALUES(?)').bind(name))])

// Cloudflare's two D1 endpoints and the download, answering from the installation's own database.
export async function cloudflare(t, db) {
  const calls = []
  const server = createServer(async (request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1'), chunks = []
    for await (const chunk of request) chunks.push(chunk)
    calls.push(`${request.method} ${url.pathname}`)
    const answer = result => response.setHeader('content-type', 'application/json').end(JSON.stringify({ success: true, errors: [], messages: [], result }))
    if (url.pathname === '/copy.sql') return response.end((await db.prepare('PRAGMA miniflare_d1_export(?,?,?);').bind(0, 0).raw())[0].join('\n'))
    if (url.pathname === `/accounts/${ACCOUNT}/d1/database/${DATABASE}/query`) {
      const { sql } = JSON.parse(Buffer.concat(chunks))
      return answer([{ results: (await db.prepare(sql).run()).results, success: true, meta: {} }])
    }
    if (url.pathname === `/accounts/${ACCOUNT}/d1/database/${DATABASE}/export`) return answer({ success: true, type: 'export', at_bookmark: 'one', status: 'complete', messages: [], result: { filename: 'copy.sql', signed_url: `http://127.0.0.1:${server.address().port}/copy.sql` } })
    response.statusCode = 404
    response.setHeader('content-type', 'application/json').end(JSON.stringify({ success: false, errors: [{ code: 7003, message: `No fixture for ${url.pathname}` }], messages: [], result: null }))
  })
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  t.after(() => new Promise(done => server.close(done)))
  return { calls, url: `http://127.0.0.1:${server.address().port}` }
}
export async function backup(api, out) {
  const env = { ...process.env, CLOUDFLARE_API_BASE_URL: api.url, CLOUDFLARE_API_TOKEN: 'test-only-network-edge', CLOUDFLARE_ACCOUNT_ID: ACCOUNT, VANE_REMOTE_DATABASE_ID: DATABASE }
  for (const name of Object.keys(env)) if (/^(https?|all)_proxy$/i.test(name)) delete env[name]
  const child = spawn(process.execPath, ['scripts/installer/hosted-export.mjs', '--remote', '--out', out], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  let said = ''
  for (const stream of [child.stdout, child.stderr]) stream.on('data', data => { said += data })
  assert.equal(await new Promise(done => child.on('close', done)), 0, said)
  assert.ok(!said.includes('/copy.sql'), 'the download link to the whole database is not printed')
  return said
}
export async function contents(path) {
  let manifest
  const rows = {}
  for await (const record of fileRecords(path, readArchive)) {
    if (record.kind === 'manifest') manifest = record
    if (record.kind === 'part') for (const item of record.items) if (item.kind === 'row') (rows[item.table] ??= []).push(item.row)
  }
  return { manifest, rows }
}
export async function archiveStore(t, beforeMigration) {
  const worker = localWorker({ modules: true, cf: false, script: 'export default {fetch(){return new Response(null)}}', d1Databases: { DB: 'restored' } })
  t.after(() => worker.mf.dispose())
  await worker.ready()
  const db = await worker.mf.getD1Database('DB')
  const applied = beforeMigration ? files.filter(name => name < beforeMigration) : files
  for (const name of applied) await db.batch(split(await readFile(join('migrations/core', name), 'utf8')).map(sql => db.prepare(sql)))
  await ledger(db, applied)
  worker.done()
  return db
}
export async function restoreService(db) {
  const declaration = platformMigrationDeclaration()
  return createPortability({ db, policy: await freshDeploymentPolicy(db), migrations: async () => migrationReplay(await appliedMigrations(process.cwd(), db, 'DB', declaration, split), installationPolicy, declaration) })
}
// What `rer import` does with an archive in an empty database, and then scripts/installer/restored.mjs.
export async function restore(t, path, journal, claimed) {
  const db = await archiveStore(t)
  // `rer deploy` has claimed the owner of a fresh deployment before anything can be imported into it.
  if (claimed) {
    await db.batch(["INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES('claimed','new-owner@example.test','Owner','owner','active',1)", "INSERT INTO oa_bootstrap(singleton,claim_id,claimed_at) VALUES(1,'claimed',1)"].map(sql => db.prepare(sql)))
    assert.equal((await freshDeploymentPolicy(db)).replaceableTables.length, 4)
  }
  const service = await restoreService(db)
  const unfinished = () => unfinishedRestore(path, journal, async sql => (await db.prepare(sql).all()).results)
  assert.equal(await unfinished(), undefined, 'an empty installation has nothing to finish')
  await importArchive(service, path, [], journal)
  // Cut off here, the same command finishes the restore; once finished, it is refused as before.
  assert.ok((await unfinished()).tables.some(table => table.name === 'oa_operators' && table.count > 0))
  const { statements, ended, changed, undone, added } = await restoredStatements(path, journal)
  await db.batch(statements.map(sql => db.prepare(sql)))
  assert.equal(await unfinished(), undefined)
  return { db, ended, changed, undone, added, archive: out => exportArchive(service, out, []), all: async sql => (await db.prepare(sql).all()).results }
}
