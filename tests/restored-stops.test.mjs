import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { refuseEarlierJournal } from '../scripts/installer/restored.mjs'
import { businessRing, companyAgent } from './agent-door/business.mjs'
import { makeKey, ownAgent, stopKey } from './agent-door/own-key.mjs'
import { installation } from './harness.mjs'
import { backup, cloudflare, contents, ledger, restore } from './hosted-archives.mjs'

async function start(t, vars) {
  const app = await installation({ vars }), folder = await mkdtemp(join(tmpdir(), 'vane-restored-'))
  t.after(() => app.close())
  t.after(() => rm(folder, { recursive: true, force: true }))
  const id = await app.addSite()
  await ledger(app.inspectDb)
  return { app, id, api: await cloudflare(t, app.inspectDb), older: join(folder, 'older.rer'), later: join(folder, 'later.rer'),
    sql: (text, ...args) => app.inspectDb.prepare(text).bind(...args).run(),
    owner: async (body, status = 303) => { const response = await app.form(body, app.owner); assert.equal(response.status, status, body.operation); return response } }
}

test('agents, connections and choices that were stopped after a backup stay stopped when it is restored beside a later one', async t => {
  const ring = await businessRing(), { app, id, api, older, later, sql, owner } = await start(t, ring.vars)
  const { agentId, connect } = await companyAgent(app, ring)
  assert.ok((await (await connect({ scope: 'vane:read' })).call('vane.sites.list', {})).sites)
  const made = await makeKey(app, 'look')
  assert.equal(made.status, 201)
  assert.ok((await ownAgent(app, made.key.token).call('vane.sites.list')).result)
  const kept = await app.addSite({ name: 'Oak', origin: 'https://oak.example' })
  for (const siteId of [id, kept]) {
    await owner({ operation: 'ask.configure', siteId, enabled: 'on' })
    await owner({ operation: 'annotation.add', siteId, day: '2026-03-01', text: 'Called Vera Example' })
    // Connecting these needs the provider; ending them does not.
    await sql("INSERT INTO vane_bing_connections(site_id,id,property,sealed_key,connected_by,connected_at,next_sync_at) VALUES(?,?,'p','sealed','owner',1,9999999999999)", siteId, 'bing-' + siteId)
    for (const table of ['vane_search_connections', 'vane_ga4_connections']) await sql(`INSERT INTO ${table}(site_id,generation,sealed_tokens,property,connected_by,connected_at,next_sync) VALUES(?,'one','sealed','p','owner',1,9999999999999)`, siteId)
    await sql("INSERT INTO vane_proxy_connections(id,site_id,mode,hostname,site_origin,public_prefix,credential_hash,created_by,created_at) VALUES(?,?,'external',?,'https://x.example','/p','first','owner',1)", 'proxy-' + siteId, siteId, siteId + '.example')
  }
  await owner({ operation: 'heat.configure', siteId: id, path: '/', enabled: 'on' })
  await sql("INSERT INTO vane_scim_credentials(issuer,token_hash,created_by,created_at) SELECT 'https://directory.example','scim',id,1 FROM oa_operators WHERE role='owner'")
  await sql(`INSERT INTO agent_door_approvals(id,state,saved) VALUES('answered','pending','{"decision_id":"asked"}'),('waiting','pending','{}')`)
  await sql("INSERT INTO agent_door_relay(decision_id,business) VALUES('asked','https://business.example')")
  await backup(api, older)
  assert.equal((await contents(older)).rows.agent_door_installer_grants, undefined, 'no key of the owner travels, so a stopped one cannot come back')

  assert.equal((await stopKey(app, made.key.agent)).status, 200)
  assert.equal((await stopKey(app, agentId)).status, 200)
  assert.equal((await app.post('/agents/api/imports/off', {}, app.owner)).status, 200)
  assert.equal((await app.post('/agents/api/pause', { paused: true }, app.owner)).status, 200)
  await owner({ operation: 'ask.configure', siteId: id, enabled: 'off' })
  await owner({ operation: 'heat.configure', siteId: id, path: '/', enabled: 'off' })
  await owner({ operation: 'annotation.delete', id: (await app.dump()).vane_annotations.find(row => row.site_id === id && row.kind === 'note').id })
  await owner({ operation: 'search.bing.disconnect', siteId: id })
  for (const table of ['vane_search_connections', 'vane_ga4_connections']) await sql(`DELETE FROM ${table} WHERE site_id=?`, id)
  await sql('UPDATE vane_proxy_connections SET revoked_at=5 WHERE site_id=?', id)
  await sql("UPDATE vane_proxy_connections SET credential_hash='second',rotated_at=5 WHERE site_id=?", kept)
  await sql('UPDATE vane_scim_credentials SET revoked_at=5')
  // The largest call that can wait. Its arguments are larger than one statement may be, and nobody needs them any more.
  await sql("UPDATE agent_door_approvals SET state='refused',saved=json_set(saved,'$.args',json_object('text',?)) WHERE id='answered'", 'x'.repeat(900_000))
  await backup(api, later)

  await refuseEarlierJournal(older, later)
  const { all, ended, archive } = await restore(t, older, later), copy = older.replace('older', 'copy')
  await archive(copy)
  const compared = spawnSync(process.execPath, ['scripts/installer/compare-archives.mjs', older, copy, '--journal', later], { encoding: 'utf8' })
  assert.deepEqual([compared.status, compared.stderr.includes('Error')], [0, false], compared.stdout)
  assert.deepEqual(await all(`SELECT revoked FROM agent_door_agents WHERE id='${agentId}'`), [{ revoked: 1 }])
  assert.deepEqual(await all(`SELECT revoked FROM agent_door_agents WHERE id='${made.key.agent}'`), [{ revoked: 1 }])
  assert.deepEqual(await all('SELECT local_paused FROM agent_door_state'), [{ local_paused: 1 }])
  for (const table of ['vane_ask_sites', 'vane_annotations', 'vane_bing_connections', 'vane_search_connections', 'vane_ga4_connections']) {
    assert.deepEqual(await all(`SELECT site_id FROM ${table}${table === 'vane_annotations' ? " WHERE kind='note'" : ''}`), [{ site_id: kept }], table)
  }
  assert.deepEqual(await all('SELECT * FROM vane_heat_pages'), [])
  assert.deepEqual(await all(`SELECT credential_hash,revoked_at FROM vane_proxy_connections ORDER BY site_id='${id}' DESC`), [{ credential_hash: 'first', revoked_at: 5 }, { credential_hash: 'second', revoked_at: null }])
  assert.deepEqual((await all('SELECT revoked_at FROM vane_scim_credentials')).filter(row => row.revoked_at === null), [])
  assert.deepEqual(await all('SELECT id,state FROM agent_door_approvals ORDER BY id'), [{ id: 'answered', state: 'refused' }, { id: 'waiting', state: 'pending' }])
  assert.deepEqual(await all('SELECT surface,revoked_at FROM agent_door_standing_approvals'), [{ surface: 'imports-off', revoked_at: null }], 'records coming in stay off')
  assert.equal(ended.agent_door_state, 1)
})

test('rules that were tightened and questions that were settled after a backup stay so, and everything else goes back', async t => {
  const { app, id, api, older, later, sql, owner } = await start(t)
  const command = async (name, input) => { const response = await app.post('/api/vane/commands', { command: name, input }, app.owner); assert.equal(response.status, 201, await response.clone().text()); return (await response.json()).id }
  const configure = async change => {
    const site = (await app.dump()).vane_sites.find(row => row.id === id)
    await owner({ operation: 'proposal.approve', id: await command('site.configure', { siteId: id, name: site.name, origin: site.origin, config: { ...JSON.parse(site.config_json), ...change } }) })
  }
  const bucket = name => owner({ operation: 'export.save', siteId: id, endpoint: 'https://files.example', bucket: name, accessKeyId: 'SYNTHETIC1', secretAccessKey: 'synthetic-secret' })
  const segment = path => owner({ operation: 'segment.save', siteId: id, name: 'Journal', filters: 'page:is:' + path })
  const brand = more => owner({ operation: 'agency.brand.save', brandId: 'agency', name: 'Fern', accent: '#112233', background: '#ffffff', ...more })
  const [{ id: ownerId }] = (await app.dump()).oa_operators.filter(row => row.role === 'owner')
  await configure({ consent: 'not-required', publicReports: ['pages'], publicIndexing: true, retentionDays: 365, queryKeys: ['plan'], goals: { signup: '/thanks' } })
  await bucket('first-place')
  await segment('/journal')
  await brand({ enabled: 'on', customOrigin: 'https://stats.fern.example', domainAttestation: 'on' })
  const refused = await command('history.erase', { siteId: id }), waiting = await command('history.erase', { siteId: id })
  const follow = "INSERT INTO vane_follow_items(id,site_id,alert_id,title,responsible,state,next_action,due_at,escalate_at,created_at) VALUES(?,?,'alert','Fewer visits',?,'open','Look',9999999999999,9999999999999,1)"
  for (const item of ['settled', 'open']) await sql(follow, item, id, ownerId)
  await sql("INSERT INTO vane_security_management(agent,sponsor,owner,site_id,revision,active,goals,funnels) VALUES('narrowed','person',?,?,'one',1,1,1),('same','person',?,?,'two',1,1,1)", ownerId, id, ownerId, id)
  await sql("INSERT INTO oa_domain_rules(domain,provider_id,created_by,created_at) VALUES('old.example','auth',?,1),('fern.example','auth',?,1)", ownerId, ownerId)
  // Written straight into the store around each backup: this owner's own requests carry no second step.
  const authenticator = async (...codes) => {
    await sql("INSERT INTO vane_totp_credentials(operator_id,secret_sealed,last_step,created_at) VALUES(?,'sealed-first',1,1)", ownerId)
    for (const code of codes) await sql('INSERT INTO vane_totp_recovery(operator_id,code_hash) VALUES(?,?)', ownerId, code)
  }
  await authenticator('used', 'unused')
  await sql("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES('one','one@example.test','One','member','active',2),('two','two@example.test','Two','member','active',2)")
  const imports = row => sql("INSERT INTO agent_door_standing_approvals(id,business,installation,owner,native_owner,surface,rule,classes,granted_at,granted_by_approval) VALUES(?,'b','i','o','o','imports-off','r','[]','2026-03-01','owner')", row)
  await imports('off-first')
  await backup(api, older)
  await sql("UPDATE agent_door_standing_approvals SET revoked_at='2026-03-02',revoked_by='owner'")
  await imports('off-again')
  // The address that one person gave up is another's now.
  await sql("UPDATE oa_operators SET email='one-new@example.test' WHERE id='one'")
  await sql("UPDATE oa_operators SET email='one@example.test' WHERE id='two'")
  await sql('DELETE FROM vane_totp_credentials')

  await configure({ consent: 'required', consentRegions: ['EU'], publicReports: [], publicIndexing: false, retentionDays: 30, queryKeys: [], excludePaths: ['/private/**'], goals: { signup: '/thanks', contact: '/' } })
  await bucket('second-place')
  await segment('/journal/public')
  await brand({})
  await owner({ operation: 'proposal.reject', id: refused })
  await sql("UPDATE vane_follow_items SET state='resolved',outcome='expected',resolved_by=?,resolved_at=5,next_action='None' WHERE id='settled'", ownerId)
  await authenticator('unused')
  await sql('INSERT INTO vane_security_policy(singleton,require_sso,require_second) VALUES(1,0,1)')
  await sql("UPDATE vane_security_management SET revision='three',funnels=0 WHERE agent='narrowed'")
  await sql("DELETE FROM oa_domain_rules WHERE domain='old.example'")
  await sql("INSERT INTO vane_agent_dismissals(site_id,type,actor,at) VALUES(?,'broken-link',?,5)", id, ownerId)
  await sql("UPDATE oa_operators SET email='new-address@example.test' WHERE id=?", ownerId)
  await backup(api, later)

  await refuseEarlierJournal(older, later)
  const { all, changed } = await restore(t, older, later, true)
  const config = JSON.parse((await all('SELECT config_json FROM vane_sites'))[0].config_json)
  assert.deepEqual([config.consent, config.consentRegions, config.publicReports, config.publicIndexing, config.retentionDays, config.queryKeys, config.excludePaths], ['required', ['EU'], undefined, undefined, 30, undefined, ['/private/**']])
  assert.deepEqual(config.goals, { signup: '/thanks' }, 'goals are the site’s own record')
  assert.deepEqual(changed, [(await all('SELECT name FROM vane_sites'))[0].name])
  assert.deepEqual(await all('SELECT * FROM vane_exports'), [], 'nothing goes to the place that was given up')
  assert.match((await all('SELECT filters_json FROM vane_segments'))[0].filters_json, /\/journal\/public/)
  assert.deepEqual(await all('SELECT enabled,custom_origin FROM vane_agency_brands'), [{ enabled: 0, custom_origin: null }])
  assert.deepEqual(Object.fromEntries((await all("SELECT id,state FROM vane_proposals WHERE command='history.erase'")).map(row => [row.id, row.state])), { [refused]: 'rejected', [waiting]: 'pending' })
  assert.deepEqual(await all('SELECT id,state FROM vane_follow_items ORDER BY id'), [{ id: 'open', state: 'open' }, { id: 'settled', state: 'resolved' }])
  assert.deepEqual(await all('SELECT require_sso,require_second FROM vane_security_policy'), [{ require_sso: 0, require_second: 1 }])
  assert.deepEqual(await all('SELECT secret_sealed FROM vane_totp_credentials'), [{ secret_sealed: 'sealed-first' }], 'the owner can still pass the step that is now required')
  assert.deepEqual(await all('SELECT code_hash FROM vane_totp_recovery'), [{ code_hash: 'unused' }])
  assert.deepEqual(await all('SELECT agent,active FROM vane_security_management ORDER BY agent'), [{ agent: 'narrowed', active: 0 }, { agent: 'same', active: 1 }])
  assert.deepEqual(await all('SELECT domain FROM oa_domain_rules'), [{ domain: 'fern.example' }])
  assert.deepEqual(await all('SELECT type FROM vane_agent_dismissals'), [{ type: 'broken-link' }])
  assert.deepEqual(await all("SELECT email FROM oa_operators WHERE role='owner'"), [{ email: 'new-address@example.test' }])
  assert.deepEqual(await all("SELECT id,email FROM oa_operators WHERE id IN ('one','two') ORDER BY id"), [{ id: 'one', email: 'one-new@example.test' }, { id: 'two', email: 'one@example.test' }])
  assert.deepEqual(await all("SELECT id FROM agent_door_standing_approvals WHERE surface='imports-off' AND revoked_at IS NULL"), [{ id: 'off-again' }])

  // With nothing ended in between, nothing is changed.
  const { ended } = await restore(t, later, later)
  assert.deepEqual(ended, {})
})

test('an authenticator that was reset after the backup stays gone in the restore, and a new one is still set up first', async t => {
  const { api, older, later, sql } = await start(t)
  await sql("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES('lost','lost@example.test','Lost','member','active',2),('kept','kept@example.test','Kept','member','active',2)")
  for (const id of ['lost', 'kept']) {
    await sql("INSERT INTO vane_totp_credentials(operator_id,secret_sealed,last_step,created_at) VALUES(?,'sealed',1,1)", id)
    await sql('INSERT INTO vane_totp_recovery(operator_id,code_hash) VALUES(?,?)', id, `code-${id}`)
  }
  await backup(api, older)
  await sql("DELETE FROM vane_totp_recovery WHERE operator_id='lost'")
  await sql("DELETE FROM vane_totp_credentials WHERE operator_id='lost'")
  await sql("INSERT INTO vane_second_step_resets(operator_id,reset_id,reset_at,reset_by) VALUES('lost','r',5,'lost')")
  await backup(api, later)
  await refuseEarlierJournal(older, later)
  const { all } = await restore(t, older, later)
  assert.deepEqual(await all('SELECT operator_id FROM vane_totp_credentials'), [{ operator_id: 'kept' }])
  assert.deepEqual(await all('SELECT operator_id FROM vane_totp_recovery'), [{ operator_id: 'kept' }])
  assert.deepEqual(await all('SELECT operator_id FROM vane_second_step_resets'), [{ operator_id: 'lost' }])
})

test('a backup from before the ownership was handed over is refused beside a later export, before anything is written, and the later export restores alone', async t => {
  const { app, api, older, later, sql } = await start(t)
  await sql("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES('next','next@example.test','Next','admin','active',2)")
  await backup(api, older)
  await sql("UPDATE oa_operators SET role='owner' WHERE id='next'")
  await sql("UPDATE oa_operators SET role='admin' WHERE role='owner' AND id!='next'")
  await backup(api, later)
  await assert.rejects(refuseEarlierJournal(older, later), error => error.exitCode === 4 && /handed over to another owner.*so nothing was imported\. Restore the later export alone/.test(error.message))
  await refuseEarlierJournal(later, later)
  const { all } = await restore(t, later)
  assert.deepEqual(await all("SELECT id FROM oa_operators WHERE status='active'"), [{ id: 'next' }])
  assert.equal((await app.dump()).oa_operators.length, 2)
})

for (const command of ['history.erase', 'site.delete']) test(`a backup from before ${command} is refused beside a later export, before anything is written, and the later export restores alone`, async t => {
  const { app, id, api, older, later, owner } = await start(t)
  assert.equal((await app.collect(app.event(id))).status, 202)
  await backup(api, older)
  const proposal = await (await app.post('/api/vane/commands', { command, input: { siteId: id } }, app.owner)).json()
  await owner({ operation: 'proposal.approve', id: proposal.id })
  await backup(api, later)
  await assert.rejects(refuseEarlierJournal(older, later), error => error.exitCode === 4 && /still holds it, so nothing was imported\. Restore the later export alone/.test(error.message))
  await refuseEarlierJournal(later, later)
  const { all } = await restore(t, later)
  assert.deepEqual(await all('SELECT * FROM vane_raw_sites'), [])
  assert.equal((await all('SELECT id FROM vane_sites')).length, command === 'site.delete' ? 0 : 1)
})
