import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fixture, key } from './agent-door/management.mjs'
import { ownerRead, policy } from './agent-door/decisions.mjs'
import { autonomousPolicy } from '../src/modules/agent-door/conformance/crypto.mjs'

test('DASH-009 saved evidence across .42 → .43 → retained .42 → .43', async t => {
  const initialRoot = process.env.VANE_42_ROOT
  assert.ok(initialRoot, 'Supply the unchanged .42 build, package.json and migrations in VANE_42_ROOT')
  assert.equal(JSON.parse(await readFile(join(initialRoot, 'package.json'))).version, '0.1.42')
  const { app, company, sponsor, nativeSession, site_id, other, optIn, rights } = await fixture(t, { initialRoot })
  await optIn()
  const delegation = await rights()
  const scope = 'vane:read vane:annotations', list = 'vane.annotations.list', save = 'vane.annotations.save'
  const analyst = await sponsor.connect({ scope })
  const from = '2026-03-07', to = '2026-03-10', day = '2026-03-08', text = 'Spring launch'
  const comparedFrom = '2026-03-04', comparedTo = from
  const range = { site_id, from, to }
  const params = { siteId: site_id, from, to, comparedFrom, comparedTo }
  const inspect = () => analyst.call(list, range)
  const { origin, site_version, history_version } = await inspect()
  const target = { site_id, origin, site_version, history_version }
  const movement = '/api/vane/movement'
  const history = (id = site_id) => ownerRead(app, movement + '?siteId=' + id)
  const run = async () => {
    const response = await app.post(movement, params, app.owner)
    assert.equal(response.status, 200)
    return response.json()
  }
  const report = async () => {
    const query = new URLSearchParams({ from, to, compare: 'custom', compareFrom: comparedFrom, compareTo: comparedTo })
    const response = await app.request('/app/sites/' + site_id + '?' + query, { headers: { cookie: app.owner } })
    assert.equal(response.status, 200)
    return response.text()
  }
  const at = Date.parse('2026-03-11T12:34:56.789Z')
  await app.clock(at)
  const create = { ...target, mode: 'create', day: from, text, idempotency_key: key() }
  const receipt = await analyst.call(save, create)
  const { annotation_id, revision } = receipt
  assert.ok(annotation_id, receipt.error)
  const legacy = await run()
  assert.deepEqual(legacy.annotations, [{ day: from, kind: 'note', text }])
  const edit = { ...create, mode: 'replace', annotation_id, revision, day, idempotency_key: key() }
  const corrected = await analyst.call(save, edit)
  assert.equal(corrected.annotation_id, annotation_id)
  const before = await report()
  assert.match(before, /data-annotation="2026-03-08"><title>[^<]*Spring launch/)
  assert.match(before, /data-movement-annotations><li>2026-03-07 · note: Spring launch/)
  t.diagnostic('.42 shows March 7 in saved evidence and March 8 on the same chart')
  const change = async dist => {
    await company.policy(autonomousPolicy(), { paused: true })
    await app.switchBuild(dist)
    await app.clock(at + 60000)
    assert.deepEqual((await analyst.rpc('tools/list')).tools, [])
    await company.policy(autonomousPolicy())
    assert.deepEqual(await rights(), delegation)
    assert.deepEqual(await analyst.call(save, create), receipt)
  }
  await change('dist')
  const [old] = await history()
  const { snapshot, ...original } = old
  assert.deepEqual(original, legacy)
  assert.equal(snapshot.capturedAt, new Date(legacy.at).toISOString())
  const html = await report()
  assert.ok(html.includes(snapshot.capturedAt))
  assert.match(html, /Spring launch · No saved note ID. Identity unknown/)
  assert.match(html, /href="#notes">current chart annotations/)
  assert.deepEqual(await history(other), [])
  const cookie = await nativeSession()
  assert.equal((await app.request(movement + '?siteId=' + site_id, { headers: { cookie } })).status, 403)
  assert.equal((await app.post(movement, params, cookie)).status, 403)
  const fresh = await run()
  assert.deepEqual(fresh.annotations, [{ day, kind: 'note', text, id: annotation_id }])
  assert.match(await report(), /Same day and text on the current chart/)
  await company.policy(policy('review', 'live'))
  const replace = { ...edit, text: 'Spring opening', revision: corrected.revision, idempotency_key: key() }
  await analyst.call(save, replace) // Lost reply
  const replay = await analyst.call(save, replace)
  assert.equal(replay.annotation_id, annotation_id)
  assert.match(await report(), /Spring launch · Current chart: 2026-03-08 — Spring opening/)
  assert.equal((await analyst.call(save, { ...replace, idempotency_key: key() })).error, 'annotation_conflict')
  const retire = { ...target, mode: 'retire', annotation_id, revision: replay.revision, idempotency_key: key() }
  const retired = await analyst.call(save, retire)
  assert.equal(retired.mode, 'retire')
  assert.deepEqual((await inspect()).annotations, [])
  assert.match(await report(), /Spring launch · Absent from the current chart range/)
  assert.deepEqual(await history(), [fresh, old])
  const last = await run()
  assert.deepEqual(last.annotations, [])
  const audit = async () => (await ownerRead(app, '/api/vane/audit')).filter(r => r.action.startsWith('agent.annotation.'))
  const effects = await audit()
  assert.equal(effects.length, 4)
  const reviews = async () => (await ownerRead(app, '/agents/api/reviews')).reviews.map(row => row.id)
  const decisions = await reviews()
  assert.equal(decisions.length, 2)
  const retained = async () => {
    assert.deepEqual(await reviews(), decisions)
    assert.deepEqual(await analyst.call(save, retire), retired)
    assert.deepEqual(await audit(), effects)
    assert.deepEqual((await inspect()).annotations, [])
    assert.deepEqual((await history()).map(r => r.id), [last.id, fresh.id, old.id])
  }
  await change(join(initialRoot, 'dist'))
  await retained()
  await change('dist')
  await retained()
  assert.deepEqual(await history(), [last, fresh, old])
  assert.deepEqual(app.egress, [])
})
