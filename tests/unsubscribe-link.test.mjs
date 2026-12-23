import test from 'node:test'
import assert from 'node:assert/strict'
import { installation } from './harness.mjs'

test('one unsubscribe link serves every email of a subscription, and after a new SESSION_SECRET an old link never says that somebody is unsubscribed who is not', async t => {
  const start = Date.parse('2026-03-02T12:00:00Z'), day = 86400000, app = await installation()
  t.after(() => app.close())
  await app.clock(start)
  const id = await app.addSite(), email = 'reader@client.example'
  assert.equal((await app.form({ operation: 'report.subscribe', siteId: id, frequency: 'daily', hour: '8', email }, app.owner)).status, 303)
  const links = () => app.sentMail.filter(mail => mail.to[0] === email).map(mail => mail.text.match(/\/reports\/unsubscribe\/vane_u_[0-9a-f]{48}/)[0])
  const reader = async () => (await app.inspectDb.prepare('SELECT email FROM vane_report_subscriptions').all()).results.length
  for (const days of [1, 2]) {
    await app.clock(start + days * day)
    await app.scheduled()
  }
  assert.equal(links().length, 2)
  assert.equal(links()[0], links()[1], 'the link in the older email is the link in the newer one')

  await app.restart({ sessionSecret: 'ab'.repeat(32) })
  await app.clock(start + 3 * day)
  await app.scheduled()
  const [old, , newest] = links()
  assert.notEqual(newest, old)
  const ended = await app.request(old)
  assert.equal(ended.status, 404)
  const said = await ended.text()
  assert.match(said, /This link has ended\. If these reports still arrive, use the link in the newest one\./)
  assert.doesNotMatch(said, /unsubscribed/i)
  assert.equal(await reader(), 1)
  const done = await app.request(newest)
  assert.equal(done.status, 200)
  assert.match(await done.text(), /Unsubscribed: reader@client\.example/)
  assert.equal(await reader(), 0)
})
