import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { refuseEarlierJournal, restoredStatements } from '../scripts/installer/restored.mjs'
import { businessRing, companyAgent } from './agent-door/business.mjs'
import { makeKey, ownAgent, ownKeys, stopKey } from './agent-door/own-key.mjs'
import { installation } from './harness.mjs'
import { backup, cloudflare, contents, ledger, restore } from './hosted-archives.mjs'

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
  assert.match(await backup(api, older), /Hosted backup complete: \d+ rows[\s\S]*Not in it: the GitHub release key of 1 site\.[\s\S]*in no file of this folder: SESSION_SECRET\./)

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

  const restored = await restore(t, older, later, true)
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
  assert.deepEqual(restored.changed, ['Oak Bakery'], 'the owner is told whose settings were changed since')
  assert.equal(JSON.parse((await restored.all(`SELECT config_json FROM vane_sites WHERE id='${second}'`))[0].config_json).consent, 'required', 'consent that was made necessary since is still asked for')
  assert.deepEqual([restored.undone, restored.added], [['Fern Studio'], ['Elm Books']], 'so do figures, and a site added since is named')
  assert.deepEqual(restored.ended, { vane_sites: 1, vane_report_subscriptions: 2, vane_alerts: 1, vane_annotation_hooks: 1, vane_agency_sites: 1, vane_grants: 6, vane_agency_members: 1, oa_operators: 1, vane_follow_policy: 1, vane_api_keys: 1, agent_door_agents: 2, agent_door_state: 1, vane_heat_pages: 1, vane_ask_sites: 1, vane_proxy_connections: 2 })
  // The proof of the copy counts what the later export kept ended apart from what is really missing.
  const copy = join(folder, 'copy.rer'), short = join(folder, 'short.rer')
  await restored.archive(copy)
  await restored.db.prepare('DELETE FROM vane_report_subscriptions').run()
  await restored.archive(short)
  const compare = (...args) => { const ran = spawnSync(process.execPath, ['scripts/installer/compare-archives.mjs', older, ...args], { encoding: 'utf8' }); return [ran.status, ran.stdout] }
  const [plain, said] = compare(copy), [proven, told] = compare(copy, '--journal', later)
  assert.deepEqual([plain, /, 0 differ unexpectedly/.test(said)], [1, false], said)
  assert.deepEqual([proven, /, 0 differ unexpectedly/.test(told)], [0, true], told)
  assert.match(told, /vane_report_subscriptions: 2 rows only in the backup, 0 only in the restored copy \(expected: ended since, and kept so from the later export\)/)
  assert.equal(compare(short, '--journal', later)[0], 1, 'a subscription that nobody ended is missed')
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
  assert.deepEqual(restored.ended, { agent_door_agents: 1, agent_door_standing_approvals: 1 })
  assert.deepEqual(await restored.all('SELECT id FROM agent_door_agents WHERE revoked<>0'), [{ id: work.key.agent }])
  assert.deepEqual(await restored.all('SELECT id,revoked_at,revoked_by FROM agent_door_standing_approvals ORDER BY id'), [{ id: 'ended', revoked_at: '2026-03-05T10:00:00.000Z', revoked_by: 'owner' }, { id: 'kept', revoked_at: null, revoked_by: null }])
  for (const table of Object.keys(rows).filter(name => /^(ik_|vane_import)/.test(name))) assert.equal((await restored.all(`SELECT COUNT(*) AS n FROM "${table}"`))[0].n, rows[table].length, table)
})
