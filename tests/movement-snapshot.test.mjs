import test from 'node:test'
import assert from 'node:assert/strict'
import { fixture, key } from './agent-door/management.mjs'
import { ownerRead } from './agent-door/decisions.mjs'

test('Current manual notes stay separate from saved evidence, launch checks and erased history', async t => {
  const { app, sponsor, site_id, other } = await fixture(t)
  await app.clock(Date.parse('2026-03-12T12:00Z'))
  const scope = 'vane:read vane:annotations', list = 'vane.annotations.list', save = 'vane.annotations.save'
  const agent = await sponsor.connect({ scope })
  const tools = (await agent.rpc('tools/list')).tools
  assert.match(tools.find(tool => tool.name === list).description, /historical snapshots/)
  const from = '2026-03-07', to = '2026-03-10', comparedFrom = '2026-03-04', comparedTo = from
  const range = { site_id, from, to }
  const inspect = () => agent.call(list, range)
  const first = await inspect()
  assert.match(first.interpretation, /Current chart notes/)
  const { origin, site_version, history_version } = first
  const site = { site_id, origin, site_version, history_version }
  const create = { ...site, mode: 'create', day: from, text: 'Spring launch', idempotency_key: key() }
  const { annotation_id, revision } = await agent.call(save, create)
  assert.ok(annotation_id)
  const launch = { operation: 'annotation.launch.add', siteId: site_id, day: from, text: 'Spring post',
    url: 'https://launch.example/spring', dimension: 'campaign', match: 'spring' }
  assert.equal((await app.form(launch, app.owner)).status, 303)
  const rerun = async () => {
    const response = await app.form({ operation: 'movement.explain', siteId: site_id, from, to, comparedFrom, comparedTo }, app.owner)
    assert.equal(response.status, 303)
    return response.headers.get('location')
  }
  const path = await rerun()
  const view = async () => (await app.request(path, { headers: { cookie: app.owner } })).text()
  const history = () => ownerRead(app, '/api/vane/movement?siteId=' + site_id)
  const [saved] = await history()
  assert.equal(saved.snapshot.kind, 'historical')
  assert.equal(saved.snapshot.capturedAt, new Date(saved.at).toISOString())
  assert.equal(saved.launchChecks.length, 1)
  const post = saved.annotations.find(n => n.kind === 'launch')
  assert.ok(post.id)
  const edit = { ...create, annotation_id, revision, mode: 'replace', day: '2026-03-08', idempotency_key: key() }
  assert.equal((await agent.call(save, { ...edit, site_id: other })).error, 'forbidden')
  const receipt = await agent.call(save, edit)
  assert.match(receipt.interpretation, /historical evidence/)
  assert.deepEqual(await agent.call(save, edit), receipt)
  assert.deepEqual((await inspect()).annotations.map(n => n.day), [edit.day])
  const html = await view()
  assert.match(html, /2026-03-07 · note: Spring launch · Current chart: 2026-03-08 — Spring launch/)
  assert.match(html, /data-movement-launch-checks/)
  assert.deepEqual(await history(), [saved])
  assert.equal((await app.form({ operation: 'annotation.launch.delete', siteId: site_id, id: post.id }, app.owner)).status, 303)
  const stale = await view()
  assert.match(stale, /Launch posts in this window changed/)
  assert.doesNotMatch(stale, /data-movement-result/)
  await rerun()
  const [updated, original] = await history()
  assert.deepEqual(original, saved)
  assert.deepEqual(updated.annotations, [{ day: edit.day, text: edit.text, kind: 'note', id: annotation_id }])
  const erase = await app.post('/api/vane/commands', { command: 'history.erase', input: { siteId: site_id } }, app.owner)
  assert.equal((await app.form({ operation: 'proposal.approve', id: (await erase.json()).id }, app.owner)).status, 303)
  assert.deepEqual(await history(), [])
  assert.doesNotMatch(await view(), /Spring launch|data-movement-result/)
  assert.deepEqual((await inspect()).annotations, [])
  assert.deepEqual(app.egress, [])
})
