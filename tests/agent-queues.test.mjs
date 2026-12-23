import test from 'node:test'
import assert from 'node:assert/strict'
import { browse, installation } from './vane-helpers.mjs'
import { reviewPages } from '../src/modules/agent-door/conformance/review-pages.mjs'
import { businessRing, companyAgent } from './agent-door/business.mjs'
import { autonomousPolicy } from '../src/modules/agent-door/conformance/crypto.mjs'

const queues = ['approvals', 'reviews']

// Keep the sponsor distinct from the reviewer. A sponsor can read their own
// approvals even if the Business no longer names them as an approver.
async function populate(t) {
  const ring = await businessRing()
  const app = await installation({ vars: ring.vars })
  t.after(() => app.close())
  const db = app.inspectDb
  const site_id = await app.addSite()
  const email = 'sponsor@example.test'
  await db.prepare(`INSERT INTO oa_operators(id,email,display_name,role,status,created_at)
    VALUES('sponsor',?,'Viewer','member','active',1)`).bind(email).run()
  const company = await companyAgent(app, ring, { team: [email] })
  const sponsor = company.as(email)
  const preview = to => sponsor('vane.growth.preview', { site_id, to }, { scope: 'vane:read' })
  const reviewers = ['role:owner']
  const standard = rule => {
    const policy = autonomousPolicy()
    policy.rules.push({ class: 'standard', ...rule })
    return company.policy({ ...policy, reviewers })
  }
  await standard({ id: 'review', do: 'review' })
  const reviewed = await preview('2026-03-02')
  assert.equal(reviewed.siteId, site_id, reviewed.error)
  const review = await db.prepare('SELECT id FROM agent_door_reviews').first('id')
  assert.ok(review)
  await standard({ id: 'hold', do: 'approval', approver: reviewers, wait: 'PT1H' })
  const approvals = []
  for (const end of ['2026-03-09', '2026-03-16', '2026-03-23']) {
    const held = await preview(end)
    assert.ok(held.pending, held.error)
    approvals.unshift(held.pending)
  }
  const expected = { approvals, reviews: [review] }
  for (const queue of queues) {
    const refs = queue === 'approvals' ? 'approvers' : 'reviewers'
    const result = await db.prepare(`WITH RECURSIVE seq(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM seq WHERE n<400)
      INSERT INTO agent_door_${queue}(id,state,saved)
      SELECT 'private-'||n,state,json_set(saved,'$.${refs}',json_array('person:other-'||n),'$.summary.target.name','private-site','$.principal.agent.id','agent-of-'||n)
      FROM agent_door_${queue},seq WHERE id=?`).bind(expected[queue][0]).run()
    assert.equal(result.meta.changes, 400)
  }
  return { app, company, expected, preview }
}

async function dashboard(t, app) {
  const { context } = await browse(t, app)
  await context.addCookies(app.owner.split('; ').map(pair => {
    const at = pair.indexOf('=')
    return { name: pair.slice(0, at), value: pair.slice(at + 1), url: app.origin }
  }))
  const page = await context.newPage()
  const click = locator => Promise.all([page.waitForEvent('domcontentloaded'), locator.click()])
  const follow = async (direction, queue, position) => {
    const expected = new URL(page.url()).searchParams
    if (position) expected.set(queue + 'After', position)
    else expected.delete(queue + 'After')
    await click(page.getByRole('link', { name: direction + ' ' + queue }))
    const url = new URL(page.url())
    assert.equal(url.pathname, '/agents')
    assert.deepEqual([...url.searchParams].sort(), [...expected].sort())
    assert.doesNotMatch(await page.content(), /private-|Nothing is waiting for you/)
  }

  await page.goto(app.origin + '/agents')
  assert.doesNotMatch(await page.content(), /private-|Nothing is waiting for you/)
  return { page, click, follow }
}

test('Mounted agent queues keep independent positions through two invisible windows', async t => {
  const { app, company, expected, preview } = await populate(t)
  const read = path => app.request(path, { headers: { cookie: app.owner } })
  const post = (path, body = {}) => app.post(path, body, app.owner)
  const { page, click, follow } = await dashboard(t, app)
  const paths = { approvals: '/agents/api/approvals', reviews: '/agents/api/reviews' }
  for (let window = 0; window < 2; window++) {
    assert.equal(await page.locator('[data-approval-id], [data-review-id]').count(), 0)
    for (const queue of queues) {
      const response = await read(paths[queue])
      assert.equal(response.status, 200)
      assert.deepEqual(await response.json(), { [queue]: [] })
      const link = response.headers.get('link')
      const next = new RegExp(`^<(/agents/api/${queue}[?]after=([1-9][0-9]*))>; rel="next"$`).exec(link)
      assert.ok(next, queue)
      paths[queue] = next[1]
      assert.equal((await app.request(paths[queue])).status, 401)
      await follow('Older', queue, next[2])
    }
    // A new arrival must stay above the cursor.
    if (window === 0) assert.ok((await preview('2026-03-30')).pending)
  }
  assert.equal(await page.getByRole('link', { name: /^Older / }).count(), 0)
  const position = page.url()
  const reviews = await reviewPages({ personRequest: read })
  assert.deepEqual(reviews.map(row => row.id), expected.reviews)
  await app.restart()
  const items = {}
  for (const queue of queues) {
    const last = await read(paths[queue])
    assert.equal(last.status, 200)
    assert.equal(last.headers.get('link'), null)
    const body = await last.json()
    assert.deepEqual(Object.keys(body), [queue])
    items[queue] = body[queue]
    assert.deepEqual(items[queue].map(row => row.id), expected[queue])
    assert.doesNotMatch(JSON.stringify(body), /private-/)
    const attribute = queue === 'approvals' ? 'data-approval-id' : 'data-review-id'
    const ids = await page.locator('[' + attribute + ']').evaluateAll(
      (rows, name) => rows.map(row => row.getAttribute(name)), attribute)
    assert.deepEqual(ids, expected[queue])
    for (const bad of ['0', '01', '2&after=3', '9007199254740992']) {
      assert.equal((await read('/agents/api/' + queue + '?after=' + bad)).status, 400)
    }
    assert.equal((await read('/agents?' + queue + 'After=0')).status, 400)
  }
  const pending = page.locator(`[data-approval-id="${expected.approvals[0]}"]`)
  const review = page.locator(`[data-review-id="${expected.reviews[0]}"]`)
  await follow('Newest', 'approvals')
  assert.equal(await review.count(), 1)
  assert.equal(await pending.count(), 0)
  await page.goBack()
  await follow('Newest', 'reviews')
  assert.equal(await pending.count(), 1)
  assert.equal(await review.count(), 0)
  await page.goBack()
  assert.equal(page.url(), position)
  assert.equal((await read('/agents/api/approvals/private-1')).status, 403)
  assert.equal((await post('/agents/api/reviews/private-1/reviewed')).status, 403)

  const [stopped, changed, oldest] = items.approvals
  const decide = (row, changes = {}) => post('/agents/api/approvals/' + row.id + '/approve', {
    revision: row.revision, summary_sha256: row.summary_sha256, ...changes
  })
  await click(review.getByRole('button', { name: 'Mark reviewed' }))
  assert.equal(page.url(), position)
  assert.equal(await review.count(), 0)
  const link = page.locator(`[data-approval-id="${oldest.id}"]`)
  await click(link)
  assert.equal(new URL(page.url()).pathname, '/agents/approvals/' + oldest.id)
  const stale = await decide(oldest, { revision: 0 })
  assert.equal(stale.status, 409)
  assert.equal((await stale.json()).code, 'revision_conflict')
  const mismatch = await decide(oldest, { summary_sha256: changed.summary_sha256 })
  assert.equal(mismatch.status, 409)
  assert.equal((await mismatch.json()).code, 'approval_summary_mismatch')
  await click(page.getByRole('button', { name: 'Approve', exact: true }))
  assert.equal(await page.locator('[data-approval-state]').getAttribute('data-approval-state'), 'executed')
  const { approval } = await (await decide(oldest)).json()
  assert.equal(approval.id, oldest.id)
  assert.equal(approval.state, 'executed')
  assert.equal(approval.approvals.length, 1)
  await page.goBack()
  assert.equal(page.url(), position)
  assert.equal(await link.count(), 0)

  await app.restart()
  const retained = await (await read(paths.approvals)).json()
  assert.deepEqual(retained.approvals.map(row => row.state), ['pending', 'pending', 'executed'])
  const [marked] = (await (await read(paths.reviews)).json()).reviews
  assert.equal(marked.id, expected.reviews[0])
  assert.equal(marked.state, 'reviewed')

  // Saved links and exact evidence cannot restore withdrawn authority.
  const agent = changed.prepared_by.agent.id
  assert.equal((await post('/agents/api/agents/' + agent + '/revoke')).status, 200)
  const refused = (await (await decide(changed)).json()).approval
  assert.equal(refused.state, 'refused')
  assert.equal(refused.code, 'sponsor_unavailable')
  await company.stop()
  await app.restart()
  await page.reload()
  assert.equal(await pending.count(), 0)
  for (const queue of queues) assert.deepEqual(await (await read(paths[queue])).json(), { [queue]: [] })
  assert.equal((await decide(stopped)).status, 403)
  assert.equal((await post('/agents/api/reviews/' + marked.id + '/reviewed')).status, 403)
  assert.deepEqual(app.egress, [])
})
