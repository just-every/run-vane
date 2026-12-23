import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readArchive, createPortability } from '@runeditrun/rer/modules/portability'
import { fileRecords, importArchive } from '@runeditrun/rer/modules/portability/files'
import { migrationReplay } from '@runeditrun/rer/modules/portability/migration-history'
import { appliedMigrations, platformMigrationDeclaration } from '@runeditrun/rer/portability-migrations'
import { installationPolicy } from '../scripts/installer/portability-policy.mjs'
import { refuseEarlierJournal, restoredStatements } from '../scripts/installer/restored.mjs'
import { businessRing, companyAgent } from './agent-door/business.mjs'
import { makeKey, ownAgent, ownKeys, stopKey } from './agent-door/own-key.mjs'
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
async function restore(t, path, journal) {
  const worker = localWorker({ modules: true, script: 'export default {fetch(){return new Response(null)}}', d1Databases: { DB: 'restored' } })
  t.after(() => worker.mf.dispose())
  await worker.ready()
  const db = await worker.mf.getD1Database('DB')
  for (const name of files) await db.batch(split(await readFile(join('migrations/core', name), 'utf8')).map(sql => db.prepare(sql)))
  await ledger(db)
  worker.done()
  const declaration = platformMigrationDeclaration()
  const service = await createPortability({ db, policy: installationPolicy, migrations: async () => migrationReplay(await appliedMigrations(process.cwd(), db, 'DB', declaration, split), installationPolicy, declaration) })
  await importArchive(service, path, [], journal)
  const { statements, ended, changed } = await restoredStatements(path, journal)
  await db.batch(statements.map(sql => db.prepare(sql)))
  return { db, ended, changed, all: async sql => (await db.prepare(sql).all()).results }
}

test('a hosted installation is backed up without its GitHub release key, and an older hosted backup restored beside a later one keeps the unsubscribed, erased and removed people out', async t => {
  const app = await installation()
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
  for (const [email, role] of [['directory@example.test', 'viewer'], ['lead@example.test', 'admin']]) {
    assert.equal((await owner({ operation: 'team.invite', email, role, scope: 'chosen', ['site_' + id]: 'on' })).status, 303)
    await app.accept(email)
  }
  assert.equal((await owner({ operation: 'agency.client.create', name: 'Elm' })).status, 303)
  const client = (await app.dump()).vane_agency_clients[0].id
  for (const siteId of [id, second]) assert.equal((await owner({ operation: 'agency.site.assign', siteId, clientId: client })).status, 303)
  for (const email of ['client@example.test', 'former-client@example.test']) {
    assert.equal((await owner({ operation: 'agency.invite', email, clientId: client })).status, 303)
    await app.accept(email)
  }
  const older = join(folder, 'older.rer'), later = join(folder, 'later.rer')
  assert.match(await backup(api, older), /Hosted backup complete: \d+ rows[\s\S]*Not in it: the GitHub release key of 1 site\./)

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
  assert.equal((await owner({ operation: 'team.remove', operatorId: person('removed@example.test') })).status, 303)
  assert.equal((await owner({ operation: 'team.grant', operatorId: person('narrowed@example.test'), role: 'viewer', scope: 'chosen', ['site_' + id]: 'on' })).status, 303)
  assert.equal((await owner({ operation: 'team.remove', operatorId: person('former-client@example.test') })).status, 303)
  assert.equal((await owner({ operation: 'team.grant', operatorId: person('lead@example.test'), role: 'analyst', scope: 'chosen', ['site_' + id]: 'on' })).status, 303)
  assert.equal((await owner({ operation: 'agency.site.assign', siteId: second, clientId: '' })).status, 303)
  // Until 0.1.54 a company directory ended somebody's access and left their sites in place.
  await app.inspectDb.prepare("UPDATE oa_operators SET status='inactive' WHERE email='directory@example.test'").run()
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

  const restored = await restore(t, older, later)
  assert.deepEqual((await restored.all('SELECT email FROM vane_report_subscriptions')).map(row => row.email), ['stays@client.example'])
  assert.ok((await restored.all('SELECT revoked_at FROM vane_api_keys'))[0].revoked_at)
  const held = async copy => Object.fromEntries((await copy.all('SELECT o.email,o.role AS account,o.status,g.role,g.site_ids,m.client_id FROM oa_operators o JOIN vane_grants g ON g.operator_id=o.id LEFT JOIN vane_agency_members m ON m.operator_id=o.id')).map(row => {
    assert.equal(row.status, 'inactive', 'everybody but the owner waits for a new invitation')
    return [row.email.split('@')[0], [row.account, row.role, JSON.parse(row.site_ids).map(site => site === id ? 'first' : 'second').sort().join(), row.client_id === client]]
  }))
  const expected = {
    removed: ['member', 'viewer', '', false], directory: ['member', 'viewer', '', false], 'former-client': ['member', 'viewer', '', false],
    member: ['member', 'analyst', 'first,second', false], narrowed: ['member', 'viewer', 'first', false], lead: ['member', 'analyst', 'first', false], client: ['member', 'viewer', 'first', true],
  }
  assert.deepEqual(await held(restored), expected, 'whoever was removed, also by the directory, opens nothing; the others open what they were left with')
  assert.deepEqual(await restored.all('SELECT site_id FROM vane_agency_sites'), [{ site_id: id }])
  // The newest backup alone says who had left before it was made, and a copy of a restored installation still knows who waits.
  const alone = await restore(t, later)
  assert.deepEqual(await held(alone), expected)
  assert.deepEqual(alone.ended, { vane_grants: 1 }, 'only the sites that the directory left in place')
  const again = join(folder, 'again.rer')
  await backup(await cloudflare(t, restored.db), again)
  assert.deepEqual(await held(await restore(t, again)), expected)
  assert.deepEqual((await restoredStatements(later, again)).ended.vane_grants, 1, 'nobody who waits for an invitation loses their sites')
  assert.deepEqual((await restored.all('SELECT site_id FROM vane_alerts')).map(row => row.site_id), [second])
  assert.deepEqual(await restored.all('SELECT * FROM vane_annotation_hooks'), [], 'the revoked annotation secret opens nothing')
  assert.deepEqual(await restored.all('SELECT site_id,ended FROM vane_follow_policy'), [{ site_id: second, ended: 1 }])
  assert.deepEqual(restored.changed, ['Oak Bakery'], 'settings go back to the backup, and the owner is told of which site')
  assert.deepEqual(restored.ended, { vane_report_subscriptions: 2, vane_alerts: 1, vane_annotation_hooks: 1, vane_agency_sites: 1, vane_grants: 6, vane_agency_members: 1, oa_operators: 1, vane_follow_policy: 1, vane_api_keys: 1 })
  await refuseEarlierJournal(older, later)
  await assert.rejects(refuseEarlierJournal(later, older), error => error.exitCode === 4 && /made before the one given with --input/.test(error.message))
  for (const { name } of await restored.all("SELECT name FROM sqlite_master WHERE type='table' AND (name GLOB 'vane_*' OR name GLOB 'rer_portability_*')")) assert.ok(!JSON.stringify(await restored.all(`SELECT * FROM "${name}"`)).includes('erased@client.example'), name)
  assert.match((await restored.all('SELECT id FROM vane_restore'))[0].id, /^unsettled:\d+:/)
})

test('history brought from Google Analytics and Plausible comes back from a backup row for row, and a lasting approval the owner took back since stays taken back', async t => {
  const ring = await businessRing(), app = await installation({ vars: ring.vars })
  t.after(() => app.close())
  await app.clock(Date.parse('2026-03-05T09:00Z'))
  const site_id = await app.addSite({ paths: [], goals: {}, currency: 'EUR', retainForever: true }), folder = await mkdtemp(join(tmpdir(), 'vane-hosted-imports-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  await ledger(app.inspectDb)
  assert.equal((await app.collect(app.event(site_id))).status, 202)
  const { call } = await (await companyAgent(app, ring)).connect({ scope: 'vane:read vane:history' })
  const ga4 = { property: 'properties/412908771', time_zone: 'Europe/Lisbon', currency: 'EUR' }, bring = async (document, extra = {}) => {
    const args = { site_id, document, cutover: '2026-03-05', ...extra }, { fingerprint } = await call('vane.history.preview', args)
    const done = await call('vane.history.apply', { ...args, fingerprint, idempotency_key: crypto.randomUUID() })
    assert.equal(done.complete, true, JSON.stringify(done))
    return done.job_id
  }
  await bring('date,sessions,totalUsers,keyEvents,totalRevenue\n20250303,41,33,2,120.50\n20250304,52,40,1,19.99\n', { ga4 })
  const undone = await bring('date,sessionCampaignName,sessions\n20250303,summer_sale,9\n20250304,Summer-Sale,4\n', { ga4 })
  await bring('"date","visitors","pageviews","bounces","visits","visit_duration"\n"2026-02-26",40,90,12,44,3960\n"2026-02-27",31,70,9,33,2805\n')
  await bring(JSON.stringify({ results: [{ dimensions: ['2026-02-26', 'Upgrade', 'launch_week'], metrics: [2, { value: 98.5, currency: 'EUR', short: '€98.5', long: '€98.50' }] }],
    query: { site_id: 'example.com', metrics: ['events', 'total_revenue'], date_range: ['2026-02-26T00:00:00+00:00', '2026-02-28T23:59:59+00:00'], filters: [], dimensions: ['time:day', 'event:goal', 'visit:utm_campaign'], order_by: [], include: {}, pagination: { offset: 0, limit: 10000 } } }))
  // No Vane tool asks for a lasting yes yet, so the rows are written as Base writes them.
  const grant = (id, surface) => app.inspectDb.prepare('INSERT INTO agent_door_standing_approvals(id,business,installation,owner,native_owner,surface,rule,classes,granted_at,granted_by_approval) VALUES(?,?,?,?,?,?,?,?,?,?)')
    .bind(id, 'fern', 'vane', 'owner', 'owner', surface, 'rule', '["customer"]', '2026-03-01T00:00:00.000Z', 'approval-' + id).run()
  await grant('kept', 'one'); await grant('ended', 'two')
  // The owner's own keys live beside a lasting yes. Neither touches the other, and a key belongs to this installation alone.
  const [look, work] = [await makeKey(app, 'look'), await makeKey(app, 'work')], [reader, worker] = [look, work].map(made => ownAgent(app, made.key.token))
  const active = async () => (await app.inspectDb.prepare('SELECT id FROM agent_door_standing_approvals WHERE revoked_at IS NULL ORDER BY id').all()).results.map(row => row.id)
  for (const agent of [reader, worker]) assert.equal((await agent.call('vane.sites.list')).result.sites.length, 1)

  const older = join(folder, 'older.rer'), later = join(folder, 'later.rer'), copy = join(folder, 'copy.rer'), api = await cloudflare(t, app.inspectDb)
  await backup(api, older)
  const { rows } = await contents(older), read = args => call('vane.history.read', { site_id, ...args })
  assert.deepEqual([rows.agent_door_standing_approvals.length, new Set(rows.vane_import_reports.map(row => row.provider)).size], [2, 2])
  await app.inspectDb.prepare("UPDATE agent_door_standing_approvals SET revoked_at='2026-03-05T10:00:00.000Z',revoked_by='owner' WHERE id='ended'").run()
  assert.equal((await stopKey(app, work.key.agent)).status, 200)
  assert.deepEqual([await active(), (await worker.call('vane.sites.list')).status, (await reader.call('vane.sites.list')).result.sites.length], [['kept'], 401, 1])
  assert.deepEqual((await ownKeys(app)).keys.map(item => item.state).sort(), ['active', 'stopped'])
  assert.equal((await call('vane.history.undo', { site_id, job_id: undone, idempotency_key: crypto.randomUUID() })).complete, true)
  assert.equal((await read({ report: 'GA4.sessionCampaignName', from: '2025-03-03', to: '2025-03-05' })).rows.length, 0)
  await backup(api, later)

  // The proof a person runs (OPERATIONS.md): export the restored copy and compare every row of every table.
  const plain = await restore(t, older)
  await backup(await cloudflare(t, plain.db), copy)
  const compare = spawn(process.execPath, ['scripts/installer/compare-archives.mjs', older, copy], { stdio: ['ignore', 'pipe', 'pipe'] })
  let said = ''
  for (const stream of [compare.stdout, compare.stderr]) stream.on('data', data => { said += data })
  assert.equal(await new Promise(done => compare.on('close', done)), 0, said)
  assert.match(said, /, 0 differ unexpectedly\./)
  assert.doesNotMatch(said, /ik_|vane_import|agent_door_standing/)

  // A backup holds no key, live or stopped, so none comes back with it.
  for (const table of ['agent_door_installer_grants', 'oa_business_opens']) assert.deepEqual([Object.hasOwn(rows, table), await plain.all(`SELECT * FROM ${table}`)], [false, []], table)

  // Beside a later archive, what the owner ended stays ended. History is the site's own record and goes back with the backup, undone imports too.
  const restored = await restore(t, older, later)
  assert.deepEqual(restored.ended, { agent_door_standing_approvals: 1 })
  assert.deepEqual(await restored.all('SELECT id,revoked_at,revoked_by FROM agent_door_standing_approvals ORDER BY id'), [{ id: 'ended', revoked_at: '2026-03-05T10:00:00.000Z', revoked_by: 'owner' }, { id: 'kept', revoked_at: null, revoked_by: null }])
  for (const table of Object.keys(rows).filter(name => /^(ik_|vane_import)/.test(name))) assert.equal((await restored.all(`SELECT COUNT(*) AS n FROM "${table}"`))[0].n, rows[table].length, table)
})
