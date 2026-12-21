import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import test from 'node:test'
import { installation } from './harness.mjs'
import { businessRing, companyAgent } from './agent-door/business.mjs'
import { approvalId, decide, decision, ownerRead, policy, receipt, withheld } from './agent-door/decisions.mjs'

const { unstable_splitSqlQuery: split } = createRequire(import.meta.url)('wrangler')
const migrations = async root => (await readdir(join(root, 'migrations/core'))).filter(p => p.endsWith('.sql')).sort()
const delta = ['0134_agent_review_version.sql', '0135_agent_saved_authority.sql']

test('0.1.37 store migrates once, survives an isolated code reversal and returns with every hold and denial intact', async t => {
  const parent = process.env.VANE_37_ROOT
  assert.ok(parent, 'Set VANE_37_ROOT to an untouched built dd3fbcfe tree')
  assert.equal(JSON.parse(await readFile(join(parent, 'package.json'))).version, '0.1.37')
  const old = await migrations(parent)
  assert.deepEqual(await migrations('.'), [...old, ...delta])
  for (const file of old) assert.ok((await readFile(join(parent, 'migrations/core', file))).equals(await readFile(join('migrations/core', file))), file)
  const ring = await businessRing(), app = await installation({ vars: ring.vars, initialRoot: parent })
  t.after(() => app.close())
  const site_id = await app.addSite()
  const company = await companyAgent(app, ring), scope = 'vane:read vane:goals'
  const client = await company.connect({ scope })
  const list = 'vane.goals.list', save = 'vane.goals.save', stats = 'vane.stats.query'
  const request = (name, args, requestState) => client.exchange('tools/call', { name, arguments: args, requestState })
  const { origin, site_version } = await client.call(list, { site_id })
  const query = { site_id, goal: 'signup', filters: ['utm_campaign:is:private-spring'], from: '2026-03-01', to: '2026-03-02' }
  await company.policy(policy('review'))
  const review = (await request(stats, query)).body.result._meta['com.runeditrun/review']
  const open = (await request(list, { site_id })).body.result._meta['com.runeditrun/review']
  const mark = () => app.post('/agents/api/reviews/' + review.id + '/reviewed', {}, app.owner)
  assert.equal((await mark()).status, 200)
  const rows = async sql => (await app.inspectDb.prepare(sql).all()).results
  const fingerprint = async sql => createHash('sha256').update(JSON.stringify(await rows(sql))).digest('hex')
  const history = () => fingerprint('SELECT rowid,id,saved,state,marked_by,marked_at FROM agent_door_reviews ORDER BY rowid')
  // Synthetic pre-private history. An old selection belongs to its original
  // audience. Preserve the exact bytes and never use it for a new decision.
  await app.inspectDb.prepare(`INSERT INTO agent_door_reviews(id,state,saved)
    SELECT 'historical',state,json_set(saved,'$.summary',json(?),'$.reviewers',json_array('person:former'))
    FROM agent_door_reviews WHERE id=?`).bind(JSON.stringify({ arguments: query }), review.id).run()
  const before = await history()
  await company.policy(policy('approval'))
  const read = (await request(stats, query)).body.result
  assert.equal((await decide(app, approvalId(read))).state, 'executed')
  await company.policy(policy('approval', 'live'))
  const change = goal => ({ site_id, origin, site_version, goal, mode: 'create',
    rule: { kind: 'page', path: '/thanks' }, idempotency_key: crypto.randomUUID() })
  const approved = change('paid'), waiting = change('waiting'), interrupted = change('interrupted')
  const submit = async args => approvalId((await request(save, args)).body.result)
  const pendingId = await submit(waiting), executingId = await submit(interrupted)
  const done = await decide(app, await submit(approved))
  assert.equal(done.state, 'executed')
  // A retained, drained execution whose reply never arrived. Do not run it.
  await app.inspectDb.prepare("UPDATE agent_door_approvals SET state='executing' WHERE id=?").bind(executingId).run()
  const claims = { jti: crypto.randomUUID(), exp: Math.floor(Date.now()/1000) + 300 }
  const retired = await company.connect({ scope, ...claims })
  await company.retire(claims)
  const completed = () => fingerprint("SELECT * FROM agent_door_approvals WHERE state='executed' ORDER BY rowid")
  const stored = await completed()
  const columns = () => rows('PRAGMA table_info(agent_door_reviews)')
  assert.ok(!(await columns()).some(c => c.name === 'version'))
  for (const file of delta) {
    const sql = split(await readFile(join('migrations/core', file), 'utf8'))
    await app.inspectDb.batch(sql.map(text => app.inspectDb.prepare(text)))
  }
  await app.switchBuild('dist')
  assert.equal((await columns()).at(-1).name, 'version')
  assert.equal(await history(), before)
  assert.equal(await completed(), stored)
  const queue = async () => (await ownerRead(app, '/agents/api/reviews')).reviews
  assert.deepEqual((await queue()).map(r => [r.id, r.state, r.version]), [[open.id, 'open', 0], [review.id, 'reviewed', 0]])
  assert.ok(!JSON.stringify(await queue()).includes('private-spring'))
  assert.equal((await (await mark()).json()).review.version, 1)
  assert.deepEqual(await rows("SELECT id,state,json_extract(saved,'$.businessAuthority') AS binding FROM agent_door_approvals WHERE state!='executed' ORDER BY rowid"),
    [{ id: pendingId, state: 'refused', binding: null }, { id: executingId, state: 'uncertain', binding: null }])
  await withheld(request(stats, query, read.requestState), 'approval_unbound', site_id, 'private-spring')
  await withheld(request(save, waiting), 'approval_unbound', site_id, 'waiting')
  await withheld(request(save, interrupted), 'approval_uncertain', site_id, 'interrupted')
  const result = (await request(save, approved)).body.result
  assert.equal(result._meta[receipt].decision.id, done.decision_id)
  assert.equal(result._meta[receipt].decision.revision, done.revision)
  assert.equal(result.structuredContent.site_version, site_version + 1)
  assert.notEqual(result._meta[decision].id, done.decision_id)
  const pause = async paused => assert.equal((await app.post('/agents/api/pause', { paused }, app.owner)).status, 200)
  const isolate = async () => {
    const snapshots = async () => Promise.all(['reviews','approvals','calls','audit','usage','relay','access_revocations','events']
      .map(table => fingerprint('SELECT rowid,* FROM agent_door_' + table + ' ORDER BY rowid')))
    const previous = await snapshots()
    await app.switchBuild(join(parent, 'dist'), { isolated: true })
    assert.equal((await ownerRead(app, '/api/vane/sites'))[0].version, site_version + 1)
    for (const path of ['/agents', '/agents/api/reviews', '/agents/api/approvals/' + pendingId, '/agents/api/audit', '/api/rer/agent-policy'])
      assert.equal((await app.request(path, { headers: { cookie: app.owner } })).status, 503)
    assert.equal((await app.post('/mcp', {})).status, 503)
    await app.switchBuild('dist')
    assert.deepEqual(await snapshots(), previous)
  }
  await pause(true)
  await isolate()
  await withheld(request(save, approved), 'agents_paused', site_id)
  await pause(false)
  assert.equal((await retired.rpc('tools/list')).status, 401)
  const recovered = (await request(save, approved)).body.result
  assert.deepEqual(recovered._meta[receipt], result._meta[receipt])
  assert.deepEqual(recovered.structuredContent, result.structuredContent)
  assert.equal((await decide(app, pendingId)).code, 'approval_unbound')
  assert.equal((await decide(app, executingId)).state, 'uncertain')
  assert.equal((await queue()).find(row => row.id === review.id).version, 1)
  assert.equal(await completed(), stored)
  assert.equal((await ownerRead(app, '/api/vane/proposals')).filter(p => p.command === 'site.configure').length, 1)
  await company.stop()
  await isolate()
  await withheld(request(save, approved), 'unauthenticated', site_id)
  assert.deepEqual(app.egress, [])
})
