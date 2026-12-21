import assert from 'node:assert/strict'
import { createHash, sign } from 'node:crypto'
import { browse, installation } from '../vane-helpers.mjs'
import { autonomousPolicy, policyEnvelope } from '../../src/modules/agent-door/conformance/crypto.mjs'
import { ownerRead } from './decisions.mjs'

const local = '/agents/api/policy', delivery = '/api/rer/agent-policy'
const receipt = 'rer-adopted-policy-sha256'
const digest = value => createHash('sha256').update(value).digest('hex')
const wrap = source => '{"document":' + source + '}'
const head = async app => JSON.parse(await app.inspectDb.prepare('SELECT envelope FROM agent_door_state').first('envelope'))

function sourceFor(field, member) {
  const doc = autonomousPolicy()
  doc.rules[0].do = 'blocked'
  doc.rules.unshift({ id: 'limit', class: 'money', seed: 'vane', do: 'blocked', [field]: { amount: 25, currency: 'USD' } })
  return JSON.stringify(doc, null, 2).replace('"amount": 25', member)
}

async function snapshot(app) {
  const tables = ['agent_door_state', 'agent_door_events', 'agent_door_calls', 'agent_door_usage',
    'agent_door_approvals', 'agent_door_reviews', 'agent_door_audit', 'agent_door_access_revocations', 'bs_settings']
  const rows = await app.inspectDb.batch(tables.map(table => app.inspectDb.prepare('SELECT * FROM ' + table + ' ORDER BY rowid')))
  return digest(JSON.stringify(rows.map(row => row.results)))
}

// Give the revision exactly the integer a lossy receiver would see. Sign the
// original outer JSON separately, including duplicate names and whitespace.
async function signed(app, signer, source) {
  const { business, seq, revision } = await head(app)
  const { policy, payload } = await policyEnvelope({ signer, origin: app.origin, business, seq, revision }, JSON.parse(source))
  const raw = JSON.stringify(payload).replace(JSON.stringify(payload.document), source)
  const input = policy.split('.')[0] + '.' + Buffer.from(raw).toString('base64url')
  const signature = sign('sha256', Buffer.from(input), { key: signer.privateKey, dsaEncoding: 'ieee-p1363' })
  return input + '.' + signature.toString('base64url')
}

export async function refuseRoundedDelivery(app, signer) {
  const source = sourceFor('max_per_day', '"amount": 8589934591.9999999')
  const response = await app.post(delivery, { policy: await signed(app, signer, source) })
  assert.equal(response.status, 400)
  assert.equal(response.headers.get(receipt), null)
  assert.deepEqual(await response.json(), { code: 'policy_document_invalid', path: '$.rules[0].max_per_day.amount' })
}

async function editor(t, app) {
  const { context } = await browse(t, app)
  await context.addCookies(app.owner.split('; ').map(pair => {
    const at = pair.indexOf('=')
    return { name: pair.slice(0, at), value: pair.slice(at + 1), url: app.origin }
  }))
  const page = await context.newPage()
  await page.goto(app.origin + '/agents')
  await page.locator('[data-policy-editor] summary').click()
  return async source => {
    await page.locator('#policy-document').fill(source)
    const [response] = await Promise.all([
      page.waitForResponse(r => r.url() === app.origin + local && r.request().method() === 'PUT'),
      page.getByRole('button', { name: 'Save policy document' }).click(),
    ])
    assert.deepEqual(response.request().postDataBuffer(), Buffer.from(wrap(source)))
    return response
  }
}

export async function exactLimits(t, paired, signer) {
  const app = await installation()
  t.after(() => app.close())
  await app.addSite()
  const save = source => app.request(local, { method: 'PUT', body: wrap(source),
    headers: { cookie: app.owner, origin: app.origin, 'content-type': 'application/json' } })
  const deliver = policy => paired.post(delivery, { policy })
  const state = () => Promise.all([snapshot(app), snapshot(paired)])
  const edit = await editor(t, app)
  let revision = (await ownerRead(app, local)).revision
  for (const field of ['max', 'max_per_day']) {
    const source = token => sourceFor(field, '"amount": ' + token)
    for (const token of ['250e-1', '0', '1', '8589934592']) {
      const raw = source(token), document = JSON.parse(raw)
      const saved = await save(raw)
      assert.equal(saved.status, 200)
      assert.equal((await saved.json()).revision, ++revision)
      assert.deepEqual(await ownerRead(app, local), { document, revision, complete: true })
      if (token === '250e-1') {
        const equivalent = await save(source('25'))
        assert.equal(equivalent.status, 200)
        assert.equal((await equivalent.json()).revision, revision)
      }
      const compact = await signed(paired, signer, raw)
      const adopted = await deliver(compact)
      assert.equal(adopted.status, 200)
      assert.equal(adopted.headers.get(receipt), digest(compact))
      const stored = await head(paired)
      assert.equal(stored.receipt_sha256, digest(compact))
      assert.deepEqual(stored.document, document)
      const evidence = (await ownerRead(paired, local + '/head')).head
      assert.equal(evidence.policy_sha256, digest(compact))
      assert.equal(evidence.seq, stored.seq)
      assert.equal(evidence.revision, stored.revision)
    }
    const before = await state()
    for (const raw of [source('1e-400'), source('1.0000000000000000001'), source('8589934591.9999999'),
      sourceFor(field, '"amou\\u006et": 24, "amount": 25')]) {
      for (const send of [save, async text => deliver(await signed(paired, signer, text))]) {
        const response = await send(raw)
        assert.equal(response.status, 400)
        assert.equal(response.headers.get(receipt), null)
        assert.deepEqual(await response.json(), { code: 'policy_document_invalid', path: '$.rules[0].' + field + '.amount' })
        assert.deepEqual(await state(), before)
      }
      const response = await edit(raw)
      assert.equal(response.status(), 400)
      assert.equal((await response.json()).code, 'policy_document_invalid')
      assert.deepEqual(await state(), before)
    }
  }
  assert.equal((await edit(sourceFor('max', '"amount": 250e-1'))).status(), 200)
  assert.equal((await ownerRead(app, local)).document.rules[0].max.amount, 25)
  assert.deepEqual(app.egress, [])
}
