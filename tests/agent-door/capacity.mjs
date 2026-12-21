import assert from 'node:assert/strict'

export const custom = Object.fromEntries(Array.from({ length: 30 }, (_, i) =>
  ['joined-' + i, { event: 'Join', revenue: false, currency: 'USD' }]))

export async function prepare(f, lines) {
  const { app, site_id } = f
  const result = await app.form({ operation: 'config.prepare', siteId: site_id, goals: lines.join('\n'),
    customGoals: JSON.stringify(custom) }, await f.nativeSession())
  assert.equal(result.status, 303)
  const proposal = (await f.history()).find(p => p.state === 'pending')
  assert.ok(proposal)
  assert.equal((await app.form({ operation: 'proposal.approve', id: proposal.id }, app.owner)).status, 303)
}
