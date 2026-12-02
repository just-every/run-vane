import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cp, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { after, before, test } from 'node:test'
import { installation } from './harness.mjs'

const company = {
  name: 'Meadowline Cycles',
  website: 'https://meadowline.example/workshop',
  timeZone: 'America/Toronto',
  currency: 'CAD',
  goals: { signup: '/thanks' },
}
let scratch, build

before(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'vane-first-run-'))
  const checkout = join(scratch, 'company')
  await cp('src', join(checkout, 'src'), { recursive: true })
  for (const file of ['deploy-site.json', 'package.json', 'tsconfig.json', 'vite.config.ts', 'wrangler.jsonc']) {
    await cp(file, join(checkout, file))
  }
  for (const directory of ['node_modules', 'public']) await symlink(resolve(directory), join(checkout, directory))
  const path = join(checkout, 'src/first-run.json')
  const declaration = JSON.parse(await readFile(path, 'utf8'))
  await writeFile(path, JSON.stringify({ ...declaration, content: company }))
  const vite = spawnSync(process.execPath, [resolve('node_modules/vite/bin/vite.js'), 'build'], {
    cwd: checkout, encoding: 'utf8', timeout: 60_000,
  })
  if (vite.error) throw vite.error
  assert.equal(vite.status, 0, vite.stderr)
  build = join(checkout, 'dist')
})
after(async () => { if (scratch) await rm(scratch, { recursive: true, force: true }) })

test('claiming the first owner registers the company before the claim returns', async t => {
  const app = await installation({ build, setup: false })
  t.after(() => app.close())
  // No page fetch between the bootstrap response and these durable reads.
  const site = await app.inspectDb.prepare('SELECT * FROM vane_sites').first()
  assert.ok(site, 'the owner claim must leave a registered site')
  assert.equal(site.name, company.name)
  assert.equal(site.origin, new URL(company.website).origin)
  const config = JSON.parse(site.config_json)
  assert.equal(config.timeZone, company.timeZone)
  assert.equal(config.currency, company.currency)
  assert.deepEqual(config.goals, company.goals)
  assert.equal(config.consent, 'required')
  assert.equal(config.publicReports, undefined)
  const complete = await app.inspectDb.prepare('SELECT f.completed_by FROM oa_first_run f JOIN oa_bootstrap b ON f.completed_by=b.claim_id').first()
  assert.ok(complete, 'the claimant must have a durable setup completion')
  assert.equal((await app.inspectDb.prepare("SELECT COUNT(*) AS n FROM vane_audit WHERE action='site.first-run' AND subject=?").bind(site.id).first()).n, 1)
  assert.equal((await app.request('/app', { headers: { cookie: app.owner } })).status, 200)
  assert.equal((await app.request('/app')).status, 303)
  assert.equal((await app.request('/stats/' + site.id)).status, 404)
  assert.equal((await app.collect(app.event(site.id, { path: '/thanks', consent: 'denied' }), site.origin)).status, 403)
  assert.equal((await app.collect(app.event(site.id, { path: '/thanks', consent: 'granted' }), site.origin)).status, 202)
  const member = await app.invite('member@example.test', 'member')
  assert.equal((await app.request('/app/sites/' + site.id, { headers: { cookie: member } })).status, 200)
})

test('reopening an installation without company answers preserves its original public website', async () => {
  const resourcePersistencePath = join(scratch, 'state')
  const installed = await installation({ build, resourcePersistencePath, setup: false })
  try {
    const lobby = await installed.request('/')
    assert.equal(lobby.status, 200)
    assert.ok((await lobby.text()).includes('href="' + company.website + '"'))
  } finally { await installed.close() }

  // The regular verification build has the tracked declaration, with no company content.
  const reopened = await installation({ resourcePersistencePath, reopen: true })
  try {
    const lobby = await reopened.request('/')
    assert.equal(lobby.status, 200)
    assert.ok((await lobby.text()).includes('href="' + company.website + '"'), 'the registered company website should survive reopening')
    assert.equal((await reopened.inspectDb.prepare('SELECT COUNT(*) AS n FROM vane_sites').first()).n, 1)
  } finally { await reopened.close() }
})
