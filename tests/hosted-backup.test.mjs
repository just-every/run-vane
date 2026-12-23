import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readArchive, createPortability } from '@runeditrun/rer/modules/portability'
import { exportArchive, fileRecords, importArchive } from '@runeditrun/rer/modules/portability/files'
import { migrationReplay } from '@runeditrun/rer/modules/portability/migration-history'
import { appliedMigrations, platformMigrationDeclaration } from '@runeditrun/rer/portability-migrations'
import { installationPolicy } from '../scripts/installer/portability-policy.mjs'
import { refuseEarlierJournal, restoredStatements, unfinishedRestore } from '../scripts/installer/restored.mjs'
import { freshDeploymentPolicy } from '../scripts/installer/remote-import.mjs'
import { businessRing, companyAgent } from './agent-door/business.mjs'
import { installation } from './harness.mjs'
import { localWorker } from './local-worker.mjs'
const { unstable_splitSqlQuery: split } = createRequire(import.meta.url)('wrangler')

const ACCOUNT = 'a'.repeat(32), DATABASE = '11111111-2222-4333-8444-555555555555'
const files = (await readdir('migrations/core')).filter(name => name.endsWith('.sql')).sort()
// The harness applies the migrations itself; Wrangler, which deploys them, also records each one.
const ledger = db => db.batch([db.prepare('CREATE TABLE d1_migrations(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT UNIQUE,applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL)'),
  ...files.map(name => db.prepare('INSERT INTO d1_migrations(name) VALUES(?)').bind(name))])

// Cloudflare's two D1 endpoints and the download, answering from the installation's own database.
async function cloudflare(t, db) {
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
async function backup(api, out) {
  const env = { ...process.env, CLOUDFLARE_API_BASE_URL: api.url, CLOUDFLARE_API_TOKEN: 'test-only-network-edge', CLOUDFLARE_ACCOUNT_ID: ACCOUNT, VANE_REMOTE_DATABASE_ID: DATABASE }
  for (const name of Object.keys(env)) if (/^(https?|all)_proxy$/i.test(name)) delete env[name]
  const child = spawn(process.execPath, ['scripts/installer/hosted-export.mjs', '--remote', '--out', out], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  let said = ''
  for (const stream of [child.stdout, child.stderr]) stream.on('data', data => { said += data })
  assert.equal(await new Promise(done => child.on('close', done)), 0, said)
  assert.ok(!said.includes('/copy.sql'), 'the download link to the whole database is not printed')
  return said
}
async function contents(path) {
  let manifest
  const rows = {}
  for await (const record of fileRecords(path, readArchive)) {
    if (record.kind === 'manifest') manifest = record
    if (record.kind === 'part') for (const item of record.items) if (item.kind === 'row') (rows[item.table] ??= []).push(item.row)
  }
  return { manifest, rows }
}
// What `rer import` does with an archive in an empty database, and then scripts/installer/restored.mjs.
async function restore(t, path, journal, claimed) {
  const worker = localWorker({ modules: true, script: 'export default {fetch(){return new Response(null)}}', d1Databases: { DB: 'restored' } })
  t.after(() => worker.mf.dispose())
  await worker.ready()
  const db = await worker.mf.getD1Database('DB')
  for (const name of files) await db.batch(split(await readFile(join('migrations/core', name), 'utf8')).map(sql => db.prepare(sql)))
  await ledger(db)
  worker.done()
  const declaration = platformMigrationDeclaration()
  // `rer deploy` has claimed the owner of a fresh deployment before anything can be imported into it.
  if (claimed) {
    await db.batch(["INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES('claimed','new-owner@example.test','Owner','owner','active',1)", "INSERT INTO oa_bootstrap(singleton,claim_id,claimed_at) VALUES(1,'claimed',1)"].map(sql => db.prepare(sql)))
    assert.equal((await freshDeploymentPolicy(db)).replaceableTables.length, 4)
  }
  const service = await createPortability({ db, policy: await freshDeploymentPolicy(db), migrations: async () => migrationReplay(await appliedMigrations(process.cwd(), db, 'DB', declaration, split), installationPolicy, declaration) })
  const unfinished = () => unfinishedRestore(path, journal, async sql => (await db.prepare(sql).all()).results)
  assert.equal(await unfinished(), undefined, 'an empty installation has nothing to finish')
  await importArchive(service, path, [], journal)
  // Cut off here, the same command finishes the restore; once finished, it is refused as before.
  assert.ok((await unfinished()).tables.some(table => table.name === 'vane_sites' && table.count === 2))
  const { statements, ended, changed, undone, added } = await restoredStatements(path, journal)
  await db.batch(statements.map(sql => db.prepare(sql)))
  assert.equal(await unfinished(), undefined)
  return { db, ended, changed, undone, added, archive: out => exportArchive(service, out, []), all: async sql => (await db.prepare(sql).all()).results }
}

test('a hosted installation is backed up without its GitHub release key, and an older hosted backup restored beside a later one keeps the unsubscribed, erased and removed people and the withdrawn agents out', async t => {
  const ring = await businessRing(), app = await installation({ vars: ring.vars })
  t.after(() => app.close())
  const id = await app.addSite(), folder = await mkdtemp(join(tmpdir(), 'vane-hosted-backup-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  await ledger(app.inspectDb)
  const api = await cloudflare(t, app.inspectDb), owner = body => app.form(body, app.owner)
  assert.equal((await app.collect(app.event(id))).status, 202)
  for (const email of ['partner@client.example', 'erased@client.example', 'stays@client.example']) assert.equal((await owner({ operation: 'report.subscribe', siteId: id, email, frequency: 'weekly', hour: '8', weekday: '1' })).status, 303)
  assert.equal((await owner({ operation: 'annotation-github.create', siteId: id })).status, 200)
  assert.equal((await owner({ operation: 'webhook.create', siteId: id, url: 'https://hooks.fixture.example/vane', 'event_goal.conversions': 'on' })).status, 200)
  const second = await app.addSite({ name: 'Oak Bakery', origin: 'https://oak.example' })
  for (const siteId of [id, second]) assert.equal((await owner({ operation: 'alert.create', siteId, metric: 'visitors', direction: 'above', threshold: '100', cooldown: '6' })).status, 303)
  assert.equal((await owner({ operation: 'annotation-hook.create', siteId: id })).status, 200)
  const key = (await (await owner({ operation: 'apikey.create', kind: 'stats', label: 'Old', ['site_' + id]: 'on' })).text()).match(/data-api-key>(vane_k_[0-9a-f]{64})</)[1]
  for (const email of ['removed@example.test', 'member@example.test', 'narrowed@example.test']) {
    assert.equal((await owner({ operation: 'team.invite', email, role: 'analyst', scope: 'chosen', ['site_' + id]: 'on', ['site_' + second]: 'on' })).status, 303)
    await app.accept(email)
  }
  const history = async (step, body) => { const r = await app.post('/api/vane/import-' + step, { siteId: id, ...body }, app.owner); assert.equal(r.status, 200, await r.clone().text()); return r.json() }
  const { carry, fingerprint } = await history('preview', { document: { data: [{ id: 'old-visit-1', createdAt: '2026-10-01T10:01:00Z', urlPath: '/', referrerDomain: 'archive.example', eventType: 1 }], count: 1, page: 1, pageSize: 1 } })
  const imported = await history('apply', { document: carry, fingerprint })
  const heat = (path, enabled) => owner({ operation: 'heat.configure', siteId: id, path, enabled }), proxy = async body => {
    const r = await app.post('/api/vane/proxy-connections', { siteId: id, ...body }, app.owner)
    assert.equal(r.status, 200, await r.clone().text())
    return r.json()
  }
  for (const path of ['/', '/thanks']) assert.equal((await heat(path, 'on')).status, 303)
  for (const siteId of [id, second]) assert.equal((await owner({ operation: 'ask.configure', siteId, enabled: 'on' })).status, 303)
  const proxies = []
  for (const name of ['ended', 'rotated', 'stays']) proxies.push((await proxy({ operation: 'proxy.create', hostname: name + '.fern.example', mode: 'external', publicPrefix: '/insights' })).connection.id)
  const team = ['member@example.test', 'narrowed@example.test'], agent = await companyAgent(app, ring, { team })
  const [kept, unknown] = team.map(email => agent.as(email))
  for (const call of [agent, kept]) assert.equal((await call('vane.sites.list', {})).sites.length, 2)
  const older = join(folder, 'older.rer'), later = join(folder, 'later.rer')
  assert.match(await backup(api, older), /Hosted backup complete: \d+ rows[\s\S]*Not in it: the GitHub release key of 1 site\.[\s\S]*not in \.rer\/deploy\/production\.secrets\.env: SESSION_SECRET\./)

  const first = await contents(older)
  assert.equal(first.rows.vane_sites.length, 2)
  assert.equal(first.rows.vane_raw_occurrences.length, 1)
  assert.equal(first.rows.vane_github_keys, undefined, 'the sealed GitHub release key stays behind')
  assert.equal((await app.dump()).vane_github_keys.length, 1, 'the hosted installation keeps it')
  assert.ok(!JSON.stringify(first).includes(key) && first.rows.vane_webhooks[0].sealed_secret, 'other keys travel only hashed or sealed')

  const dump = await app.dump(), person = email => dump.oa_operators.find(row => row.email === email).id
  assert.equal((await owner({ operation: 'report.unsubscribe', id: dump.vane_report_subscriptions.find(row => row.email === 'partner@client.example').id })).status, 303)
  assert.equal((await owner({ operation: 'address.erase', siteId: id, email: 'erased@client.example' })).status, 303)
  assert.equal((await owner({ operation: 'apikey.revoke', id: dump.vane_api_keys[0].id })).status, 303)
  assert.equal((await heat('/thanks', 'off')).status, 303)
  assert.equal((await owner({ operation: 'ask.configure', siteId: id, enabled: 'off' })).status, 303)
  await proxy({ operation: 'proxy.revoke', connectionId: proxies[0] })
  await proxy({ operation: 'proxy.rotate', connectionId: proxies[1] })
  const hashes = (await app.dump()).vane_proxy_connections
  assert.equal((await history('undo', { jobId: imported.job.id })).complete, true)
  await app.addSite({ name: 'Elm Books', origin: 'https://elm.example' })
  // One agent withdrawn that the backup knows, and one that was connected only afterwards.
  assert.equal((await unknown('vane.sites.list', {})).sites.length, 2)
  for (const { agentId } of [agent, unknown]) assert.equal((await app.post(`/agents/api/agents/${agentId}/revoke`, {}, app.owner)).status, 200)
  assert.equal((await app.post('/agents/api/pause', { paused: true }, app.owner)).status, 200)
  assert.equal((await owner({ operation: 'team.remove', operatorId: person('removed@example.test') })).status, 303)
  assert.equal((await owner({ operation: 'team.grant', operatorId: person('narrowed@example.test'), role: 'viewer', scope: 'chosen', ['site_' + id]: 'on' })).status, 303)
  assert.equal((await owner({ operation: 'alert.delete', id: dump.vane_alerts.find(row => row.site_id === id).id })).status, 303)
  assert.equal((await owner({ operation: 'annotation-hook.revoke', siteId: id })).status, 303)
  assert.equal((await owner({ operation: 'follow.policy', siteId: second, remind: '2', escalate: '4', start: '9', end: '17', ended: 'on' })).status, 303)
  const oak = dump.vane_sites.find(row => row.id === second)
  const proposed = await app.post('/api/vane/commands', { command: 'site.configure', input: { siteId: second, name: oak.name, origin: oak.origin, config: { ...JSON.parse(oak.config_json), consent: 'required' } } }, app.owner)
  assert.equal(proposed.status, 201, await proposed.clone().text())
  assert.equal((await owner({ operation: 'proposal.approve', id: (await proposed.json()).id })).status, 303)
  await backup(api, later)
  assert.equal((await contents(later)).manifest.sourceIdentity, first.manifest.sourceIdentity, 'both archives name the same installation')
  assert.ok(api.calls.every(call => /\/(query|export|copy\.sql)$/.test(call)))

  const restored = await restore(t, older, later, true)
  assert.deepEqual((await restored.all('SELECT email FROM vane_report_subscriptions')).map(row => row.email), ['stays@client.example'])
  assert.ok((await restored.all('SELECT revoked_at FROM vane_api_keys'))[0].revoked_at)
  const grants = Object.fromEntries((await restored.all('SELECT operator_id,role,site_ids FROM vane_grants')).map(row => [row.operator_id, [row.role, row.site_ids]]))
  assert.deepEqual(grants, { [person('removed@example.test')]: ['viewer', '[]'], [person('member@example.test')]: ['analyst', JSON.stringify([id, second])], [person('narrowed@example.test')]: ['viewer', JSON.stringify([id])] }, 'the removed person opens nothing, the narrowed one only what was left; the member keeps their sites')
  assert.deepEqual(Object.fromEntries((await restored.all('SELECT id,revoked FROM agent_door_agents')).map(row => [row.id, row.revoked])), { [agent.agentId]: 1, [unknown.agentId]: 1, [kept.agentId]: 0 }, 'withdrawn agents stay withdrawn, the other one keeps its place')
  assert.deepEqual(await restored.all('SELECT path FROM vane_heat_pages'), [{ path: '/' }], 'a page whose click map was switched off stays off')
  assert.deepEqual(await restored.all('SELECT site_id FROM vane_ask_sites'), [{ site_id: second }])
  const hashOf = (rows, at) => rows.find(row => row.id === proxies[at]).credential_hash, proxied = await restored.all('SELECT * FROM vane_proxy_connections')
  assert.ok(proxied.find(row => row.id === proxies[0]).revoked_at)
  assert.deepEqual([1, 2].map(at => hashOf(proxied, at)), [1, 2].map(at => hashOf(hashes, at)), 'the credential that was replaced opens nothing')
  assert.deepEqual(await restored.all('SELECT local_paused FROM agent_door_state'), [{ local_paused: 1 }])
  assert.deepEqual((await restored.all('SELECT site_id FROM vane_alerts')).map(row => row.site_id), [second])
  assert.deepEqual(await restored.all('SELECT * FROM vane_annotation_hooks'), [], 'the revoked annotation secret opens nothing')
  assert.deepEqual(await restored.all('SELECT site_id,ended FROM vane_follow_policy'), [{ site_id: second, ended: 1 }])
  assert.deepEqual(restored.changed, ['Oak Bakery'], 'settings go back to the backup, and the owner is told of which site')
  assert.deepEqual([restored.undone, restored.added], [['Fern Studio'], ['Elm Books']], 'so do figures, and a site added since is named')
  assert.deepEqual(restored.ended, { vane_report_subscriptions: 2, vane_alerts: 1, vane_annotation_hooks: 1, vane_grants: 2, vane_follow_policy: 1, vane_api_keys: 1, agent_door_agents: 2, agent_door_state: 1, vane_heat_pages: 1, vane_ask_sites: 1, vane_proxy_connections: 2 })
  // The proof of the copy counts what the later export kept ended apart from what is really missing.
  const copy = join(folder, 'copy.rer')
  await restored.archive(copy)
  const compare = (...more) => { const ran = spawnSync(process.execPath, ['scripts/installer/compare-archives.mjs', older, copy, ...more], { encoding: 'utf8' }); return [ran.status, ran.stdout] }
  const [plain, said] = compare(), [proven, told] = compare('--journal', later)
  assert.deepEqual([plain, /, 0 differ unexpectedly/.test(said)], [1, false], said)
  assert.deepEqual([proven, /, 0 differ unexpectedly/.test(told)], [0, true], told)
  assert.match(told, /vane_report_subscriptions: 2 rows only in the backup, 0 only in the restored copy \(expected: ended since, and kept so from the later export\)/)
  await restored.db.prepare('DELETE FROM vane_report_subscriptions').run()
  await restored.archive(join(folder, 'short.rer'))
  const short = spawnSync(process.execPath, ['scripts/installer/compare-archives.mjs', older, join(folder, 'short.rer'), '--journal', later], { encoding: 'utf8' })
  assert.equal(short.status, 1, 'a subscription that nobody ended is missed')
  await refuseEarlierJournal(older, later)
  await assert.rejects(refuseEarlierJournal(later, older), error => error.exitCode === 4 && /made before the one given with --input/.test(error.message))
  for (const { name } of await restored.all("SELECT name FROM sqlite_master WHERE type='table' AND (name GLOB 'vane_*' OR name GLOB 'rer_portability_*')")) assert.ok(!JSON.stringify(await restored.all(`SELECT * FROM "${name}"`)).includes('erased@client.example'), name)
  assert.match((await restored.all('SELECT id FROM vane_restore'))[0].id, /^unsettled:\d+:/)
})
