import assert from 'node:assert/strict'
import { autonomousPolicy } from '../../src/modules/agent-door/conformance/crypto.mjs'

export const policy = (action, kind = 'standard') => {
  const policy = autonomousPolicy()
  const owner = ['role:owner']
  policy.rules.push({ id: 'decision', class: kind, do: action,
    ...(action === 'approval' ? { approver: owner, wait: 'PT1H' } : {}) })
  return { ...policy, reviewers: owner }
}

export const decision = 'com.runeditrun/decision', receipt = 'com.runeditrun/receipt'
export async function ownerRead(app, path) {
  const response = await app.request(path, { headers: { cookie: app.owner } })
  assert.equal(response.status, 200)
  return response.json()
}

export async function decide(app, id, action = 'approve') {
  const path = '/agents/api/approvals/' + id
  const { approval: { revision, summary_sha256 } } = await ownerRead(app, path)
  const response = await app.post(path + '/' + action, { revision, summary_sha256 }, app.owner)
  assert.equal(response.status, 200)
  return (await response.json()).approval
}

export const approvalId = result => (result._meta['com.runeditrun/approval'] ??
  result._meta['com.runeditrun/error']?.approval)?.id

// Inspect the whole wire reply, including JSON-RPC errors and text content.
export async function withheld(response, code, ...privateValues) {
  const { body } = await response
  const result = body.result ?? body.error.data
  if (result.resultType === 'input_required') assert.equal(code, 'approval_required')
  else {
    assert.ok(body.error || result.isError)
    assert.equal(body.error?.data.code ?? result._meta['com.runeditrun/error'].code, code)
  }
  const wire = JSON.stringify(body)
  for (const value of [receipt, 'structuredContent', 'approved_by', 'businessAuthority', ...privateValues])
    assert.ok(!wire.includes(value), 'private value in non-success reply')
  for (const item of result._meta?.[decision]?.classes ?? []) assert.deepEqual(item.facts, {})
  return result
}
