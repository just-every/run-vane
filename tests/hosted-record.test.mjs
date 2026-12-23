import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { copyFailure, hostedDatabase } from '../scripts/installer/hosted-record.mjs'

const ACCOUNT = 'a'.repeat(32), ONE = '11111111-2222-4333-8444-555555555555', TWO = '66666666-7777-4888-8999-aaaaaaaaaaaa'
const record = (environment, id, status = 'created') => JSON.stringify({ kind: 'rer-deploy-owner-state', environment, accountId: ACCOUNT, owned: { d1: { [`vane-${environment}-db`]: { status, id } } } })
async function deployed(t, files) {
  const root = await mkdtemp(join(tmpdir(), 'vane-record-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await mkdir(join(root, '.rer/deploy'), { recursive: true })
  for (const [name, text] of Object.entries(files)) await writeFile(join(root, '.rer/deploy', name), text)
  return root
}

test('a hosted backup finds the record of its deployment under any name, and names only a secrets file that holds the secret', async t => {
  const business = await deployed(t, { 'rerb4f1c2d.json': record('rerb4f1c2d', ONE), 'notes.json': '{"owned":null}', 'broken.json': '{', 'pending.json': record('pending', TWO, 'pending') })
  assert.deepEqual(await hostedDatabase(business), { account: ACCOUNT, id: ONE, name: 'vane-rerb4f1c2d-db', record: '.rer/deploy/rerb4f1c2d.json', secrets: undefined })
  const own = await deployed(t, { 'production.json': record('production', ONE), 'production.secrets.env': 'MAIL_FROM=fixture\nSESSION_SECRET=fixture\n' })
  assert.deepEqual(await hostedDatabase(own), { account: ACCOUNT, id: ONE, name: 'vane-production-db', record: '.rer/deploy/production.json', secrets: '.rer/deploy/production.secrets.env' })
  const unsaved = await deployed(t, { 'production.json': record('production', ONE), 'production.secrets.env': 'MAIL_FROM=fixture\nSESSION_SECRET=\n' })
  assert.equal((await hostedDatabase(unsaved)).secrets, undefined, 'a file without the secret is not named as holding it')
})

test('with several records a hosted backup copies nothing until the owner says which database, and without one it says where the id is', async t => {
  const root = await deployed(t, { 'production.json': record('production', ONE), 'rerb4f1c2d.json': record('rerb4f1c2d', TWO) })
  await assert.rejects(hostedDatabase(root), error => [ONE, TWO, 'production.json', 'rerb4f1c2d.json', 'VANE_REMOTE_DATABASE_ID'].every(word => error.message.includes(word)))
  assert.equal((await hostedDatabase(root, { VANE_REMOTE_DATABASE_ID: TWO })).record, '.rer/deploy/rerb4f1c2d.json')
  assert.equal((await hostedDatabase(root, {}, 'rerb4f1c2d')).id, TWO)
  const empty = await mkdtemp(join(tmpdir(), 'vane-record-'))
  t.after(() => rm(empty, { recursive: true, force: true }))
  await assert.rejects(hostedDatabase(empty), /no record of the hosted database[\s\S]*owned\.d1[\s\S]*wrangler d1 list/)
  assert.equal((await hostedDatabase(empty, { CLOUDFLARE_ACCOUNT_ID: ACCOUNT, VANE_REMOTE_DATABASE_ID: ONE })).record, undefined)
  const ran = spawnSync(process.execPath, [resolve('scripts/installer/hosted-export.mjs'), '--remote', '--environment', 'production', '--out', 'copy.rer'], { cwd: root, encoding: 'utf8', env: { PATH: process.env.PATH } })
  assert.equal(ran.status, 4, ran.stderr)
  assert.match(ran.stderr, /holds the records of 2 hosted databases, so nothing was copied/)
})

test('a failed copy asks for more rights only when Cloudflare refused them', () => {
  const refused = copyFailure('A request to the Cloudflare API (/accounts/x/d1/database/y/export) failed.\n  The given account is not valid or is not authorized to access this service [code: 7403]')
  assert.match(refused, /Cloudflare refused this token or connection/)
  const other = copyFailure('fetch failed, see https://example.test/copy.sql?signature=private')
  assert.doesNotMatch(other, /refused|permission|D1: Edit|signature/)
  assert.match(other, /Wrangler said: fetch failed, see \[link\]/)
  assert.match(copyFailure(''), /Wrangler said: nothing/)
})
