import test from 'node:test'
import assert from 'node:assert/strict'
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
  await sql("INSERT INTO agent_door_approvals(id,state,saved) VALUES('answered','pending','{}'),('waiting','pending','{}')")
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
  await sql("UPDATE agent_door_approvals SET state='rejected' WHERE id='answered'")
  await backup(api, later)

  await refuseEarlierJournal(older, later)
  const { all, ended } = await restore(t, older, later)
  assert.deepEqual(await all(`SELECT revoked FROM agent_door_agents WHERE id='${agentId}'`), [{ revoked: 1 }])
  assert.deepEqual(await all(`SELECT revoked FROM agent_door_agents WHERE id='${made.key.agent}'`), [{ revoked: 1 }])
  assert.deepEqual(await all('SELECT local_paused FROM agent_door_state'), [{ local_paused: 1 }])
  for (const table of ['vane_ask_sites', 'vane_annotations', 'vane_bing_connections', 'vane_search_connections', 'vane_ga4_connections']) {
    assert.deepEqual(await all(`SELECT site_id FROM ${table}${table === 'vane_annotations' ? " WHERE kind='note'" : ''}`), [{ site_id: kept }], table)
  }
  assert.deepEqual(await all('SELECT * FROM vane_heat_pages'), [])
  assert.deepEqual(await all(`SELECT credential_hash,revoked_at FROM vane_proxy_connections ORDER BY site_id='${id}' DESC`), [{ credential_hash: 'first', revoked_at: 5 }, { credential_hash: 'second', revoked_at: null }])
  assert.deepEqual((await all('SELECT revoked_at FROM vane_scim_credentials')).filter(row => row.revoked_at === null), [])
  assert.deepEqual(await all('SELECT id,state FROM agent_door_approvals ORDER BY id'), [{ id: 'answered', state: 'rejected' }, { id: 'waiting', state: 'pending' }])
  assert.deepEqual(await all('SELECT surface,revoked_at FROM agent_door_standing_approvals'), [{ surface: 'imports-off', revoked_at: null }], 'records coming in stay off')
  assert.equal(ended.agent_door_state, 1)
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
