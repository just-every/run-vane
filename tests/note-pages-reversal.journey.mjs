import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fixture, key } from './agent-door/management.mjs'
import { ownerRead, policy } from './agent-door/decisions.mjs'
import { autonomousPolicy } from '../src/modules/agent-door/conformance/crypto.mjs'

test('DASH-009 busy day on .41 → .42 → retained .41 → .42 keeps notes and Team delegation', async t => {
  const initialRoot = process.env.VANE_41_ROOT
  assert.ok(initialRoot, 'Supply the unchanged .41 build, package.json and migrations in VANE_41_ROOT')
  assert.equal(JSON.parse(await readFile(join(initialRoot, 'package.json'))).version, '0.1.41')
  const { app, company, sponsor, site_id, rights, optIn } = await fixture(t, { initialRoot })
  await optIn()
  const delegation = await rights()
  assert.ok(delegation.delegation_revision)
  const scope = 'vane:read vane:annotations', list = 'vane.annotations.list', save = 'vane.annotations.save'
  const analyst = await sponsor.connect({ scope })
  const range = { site_id, from: '2026-03-01', to: '2026-03-02' }
  const inspect = (extra = {}) => analyst.call(list, { ...range, ...extra })
  const { origin, site_version, history_version } = await inspect()
  const create = () => ({ site_id, origin, site_version, history_version, mode: 'create',
    day: range.from, text: 'Busy launch', idempotency_key: key() })
  const ids = [], first = create()
  const add = async request => {
    const result = await analyst.call(save, request)
    assert.ok(result.annotation_id, result.error)
    ids.push(result.annotation_id)
    return result
  }
  const receipt = await add(first)
  for (let i = 1; i < 101; i++) await add(create())
  assert.equal((await inspect()).error, 'range')
  t.diagnostic('.41 rejects 101 same-day notes with range')
  const claims = { jti: key(), exp: Math.floor(Date.now()/1000) + 300 }
  const retired = await sponsor.connect({ scope, ...claims })
  await company.retire(claims)
  const consent = key(), withdrawn = await sponsor.connect({ scope, consent })
  const revoked = { agents: [], consents: [consent] }
  const change = async dist => {
    await company.policy(autonomousPolicy(), { paused: true, revoked })
    await app.switchBuild(dist)
    await app.clock(Date.parse('2026-03-01T12:00Z'))
    assert.deepEqual((await analyst.rpc('tools/list')).tools, [])
    await company.policy(autonomousPolicy(), { revoked })
    for (const denied of [retired, withdrawn]) assert.equal((await denied.rpc('tools/list')).status, 401)
    assert.deepEqual(await rights(), delegation)
    assert.deepEqual(await analyst.call(save, first), receipt)
  }
  await change('dist')
  const page = await inspect()
  assert.equal(page.annotations.length, 100)
  assert.equal((await inspect({ cursor: page.next_cursor })).annotations.length, 1)
  await company.policy(policy('review', 'live'), { revoked })
  const reviewed = create(), candidateReceipt = await add(reviewed)
  await company.policy(autonomousPolicy(), { revoked })
  assert.equal((await inspect({ cursor: page.next_cursor })).error, 'annotation_conflict')
  for (let i = 102; i < 201; i++) await add(create())
  const scan = async () => {
    const seen = []
    let args = {}
    for (const length of [100, 100, 1]) {
      const result = await inspect(args)
      assert.equal(result.annotations.length, length)
      seen.push(...result.annotations.map(n => n.annotation_id))
      args = { cursor: result.next_cursor }
    }
    assert.equal(args.cursor, null)
    assert.deepEqual(seen, [...ids].sort())
  }
  await scan()
  const history = async () => {
    assert.deepEqual(await analyst.call(save, reviewed), candidateReceipt)
    const audit = (await ownerRead(app, '/api/vane/audit')).filter(r => r.action === 'agent.annotation.create')
    const { reviews } = await ownerRead(app, '/agents/api/reviews')
    return { audit, reviews: reviews.map(r => r.id) }
  }
  const before = await history()
  assert.equal(before.audit.length, 201)
  assert.equal(before.reviews.length, 1)
  await change(join(initialRoot, 'dist'))
  assert.equal((await inspect()).error, 'range')
  assert.deepEqual(await history(), before)
  await change('dist')
  await scan()
  assert.deepEqual(await history(), before)
  assert.deepEqual(app.egress, [])
})
