import { execFileSync } from 'node:child_process'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { installation } from './harness.mjs'
import { businessRing, companyAgent } from './agent-door/business.mjs'
import { approvalId, decide, ownerRead, policy } from './agent-door/decisions.mjs'

const { unstable_splitSqlQuery: split } = createRequire(import.meta.url)('wrangler')
const delta = ['migrations/core/0137_agent_standing_approvals.sql', 'migrations/core/0138_business_open.sql']

test('Requests that wait at the update, at the undo and at the return are answered once, with 0137 and 0138 in place throughout', async t => {
  const parent = process.env.VANE_52_ROOT
  assert.ok(parent, 'Set VANE_52_ROOT to the clean built 0.1.52 release')
  const git = (...args) => execFileSync('git', ['-C', parent, ...args], { encoding: 'utf8' }).trim()
  assert.equal(git('rev-parse', 'HEAD'), 'eeb72a1c925cecd70c25aa213c8fefb868d3c867')
  assert.equal(git('status', '--porcelain'), '')
  const ring = await businessRing(), app = await installation({ initialRoot: parent, vars: ring.vars })
  t.after(() => app.close())
  const site_id = await app.addSite({ paths: [] }), company = await companyAgent(app, ring)
  await company.policy(policy('approval', 'live'))
  const list = 'vane.goals.list', save = 'vane.goals.save', scope = 'vane:read vane:goals'
  const goals = async () => (await company(list, { site_id }, { scope })).goals.map(g => g.goal).sort()
  const send = async args => (await (await company.connect({ scope })).exchange('tools/call', { name: save, arguments: args })).body.result
  const hold = async goal => {
    const { origin, site_version } = await company(list, { site_id }, { scope })
    const args = { site_id, origin, site_version, mode: 'create', goal, rule: { kind: 'page', path: '/' + goal }, idempotency_key: crypto.randomUUID() }
    const result = await send(args), id = approvalId(result)
    assert.ok(id, JSON.stringify(result))
    return { args, id, today: result._meta['com.runeditrun/error'].business_request?.arguments }
  }
  const answer = async (held, goal) => {
    assert.equal((await decide(app, held.id)).state, 'executed')
    assert.equal((await send(held.args)).structuredContent.goal, goal)
    assert.ok((await goals()).includes(goal))
  }
  const queue = async () => (await ownerRead(app, '/agents/api/approvals')).approvals.length

  const waiting = await hold('before'), declined = await hold('declined')
  assert.equal(waiting.today, undefined)

  // The tables go in first. The older build does not read them.
  for (const file of delta) await app.inspectDb.batch(split(await readFile(file, 'utf8')).map(sql => app.inspectDb.prepare(sql)))
  assert.equal(approvalId(await send(waiting.args)), waiting.id)
  await app.switchBuild(resolve('dist'))
  const again = await send(waiting.args)
  assert.equal(approvalId(again), waiting.id)
  assert.equal(again._meta['com.runeditrun/error'].business_request, undefined)
  // The person who signed in on the older build signs in once more before they answer.
  await app.signIn()
  await answer(waiting, 'before')
  const undone = await hold('undone')
  assert.equal((await company.today(undone.today)).state, 'pending')
  assert.equal((await app.request('/agents', { headers: { cookie: app.owner } })).status, 200)
  const count = await queue()

  await app.switchBuild(join(parent, 'dist'))
  assert.equal(await queue(), count)
  assert.equal((await company.today(undone.today)).status, 404)
  await answer(undone, 'undone')
  await decide(app, declined.id, 'reject')
  const older = await hold('older')

  await app.switchBuild(resolve('dist'))
  assert.equal((await company.today(undone.today)).state, 'executed')
  await answer(older, 'older')
  const last = await hold('last')
  assert.equal((await company.today(last.today)).state, 'pending')
  await answer(last, 'last')
  assert.ok(!(await goals()).includes('declined'))
  assert.equal((await ownerRead(app, '/agents/api/audit')).differs_from_policy, 0)
})
