import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { installation } from '../../tests/harness.mjs'

test('Northwind branding, reviewed categories, and new-site retention reach the installed app and archives', async t => {
  const app = await installation()
  t.after(() => app.close())
  const owner = { headers: { cookie: app.owner } }
  const get = async (path, options = owner) => {
    const response = await app.request(path, options)
    assert.equal(response.status, 200, path)
    return response
  }

  for (const path of ['/', '/signin', '/app']) {
    assert.match(await (await get(path, path === '/signin' ? {} : owner)).text(), /Northwind Freight/)
  }
  const manifest = JSON.parse(await readFile('dist/client/manifest.webmanifest', 'utf8'))
  assert.equal(manifest.name, 'Northwind Freight')
  const entry = await (await get('/app')).text()
  assert.match(entry, /--rer-brand-accent:#0B6155/)
  assert.match(entry, /Track freight quote requests, driver applications/)
  assert.match(entry, /Website role<select name="siteCategory"/)
  assert.match(entry, /<option value="30" selected>30 days/)

  const name = 'Careers microsite'
  const origin = 'https://careers.northwind-freight.example'
  const goalPath = '/drivers/application/thanks'
  const admin = await app.invite('analytics-admin@example.test', 'admin')
  const invalid = await app.post('/api/vane/commands',
    { command: 'site.create', input: { name, origin, siteCategory: 'Payroll' } }, admin)
  assert.equal(invalid.status, 400)
  const prepared = await app.form({
    operation: 'site.prepare', name, origin, siteCategory: 'Driver recruiting',
    timeZone: 'America/New_York', goals: 'driver-application=' + goalPath,
  }, admin)
  assert.equal(prepared.status, 303)
  assert.deepEqual(await (await get('/api/vane/sites')).json(), [])
  const approvals = await (await get('/app?section=approvals')).text()
  assert.match(approvals, /<dt>Website role<\/dt><dd>Driver recruiting<\/dd>/)
  assert.match(approvals, /<dt>Retention<\/dt><dd>30 days<\/dd>/)
  const [proposal] = await (await get('/api/vane/proposals')).json()
  assert.equal((await app.form({ operation: 'proposal.approve', id: proposal.id }, app.owner)).status, 303)

  const otherId = await app.addSite()
  const sites = await (await get('/api/vane/sites')).json()
  const site = sites.find(site => site.origin === origin)
  const other = sites.find(site => site.id === otherId)
  const { siteCategory, retentionDays, ...config } = site.config
  assert.equal(siteCategory, 'Driver recruiting')
  assert.equal(retentionDays, 30)
  assert.equal(site.config.timeZone, 'America/New_York')
  assert.equal(other.config.retentionDays, 90)
  const publicConfig = await (await get('/api/vane/config/' + site.id, { headers: { origin } })).json()
  assert.deepEqual(Object.keys(publicConfig).sort(), ['autoEvents', 'consent', 'eventDefinitions', 'queryKeys', 'sampleRate'])
  const listing = await (await get('/app?q=RECRUITING')).text()
  assert.match(listing, /Careers microsite/)
  assert.match(listing, /Website role · Driver recruiting/)
  assert.ok(!listing.includes(`data-site="${otherId}"`))

  assert.equal((await app.collect(app.event(site.id, { path: goalPath, consent: 'granted' }), origin)).status, 202)
  const summary = await (await get('/api/vane/summary?siteId=' + site.id)).json()
  assert.equal(summary.goals, 1)

  const updated = await app.post('/api/vane/commands',
    { command: 'site.configure', input: { siteId: site.id, name, origin, config } }, admin)
  assert.equal(updated.status, 201)
  const update = await updated.json()
  assert.equal(update.payload.config.siteCategory, 'Driver recruiting')
  assert.equal(update.payload.config.retentionDays, 30)
  assert.equal((await app.form({ operation: 'proposal.approve', id: update.id }, app.owner)).status, 303)

  const siteArchive = await (await get('/api/vane/export?siteId=' + site.id)).json()
  const exportedConfig = JSON.parse(siteArchive.payload.site.config_json)
  assert.equal(exportedConfig.siteCategory, 'Driver recruiting')
  assert.equal(exportedConfig.retentionDays, 30)
  const archive = await app.archive()
  const archivedSite = archive.payload.tables.vane_sites.find(row => row.id === site.id)
  assert.equal(archivedSite.config_json, siteArchive.payload.site.config_json)

  for (const [path, input, status] of [
    ['/api/vane/site-import', siteArchive, 201],
    ['/api/vane/restore', archive, 200],
  ]) {
    const destination = await installation()
    try {
      assert.equal((await destination.post(path, { archive: input }, destination.owner)).status, status)
      const restoredHistory = await destination.archive()
      const restored = restoredHistory.payload.tables.vane_sites.find(row => row.id === site.id)
      assert.deepEqual(restored, archivedSite)
      if (path === '/api/vane/site-import') {
        const response = await destination.request('/api/vane/export?siteId=' + site.id, { headers: { cookie: destination.owner } })
        assert.equal(response.status, 200)
        const transferred = await response.json()
        assert.deepEqual(transferred.payload.tables, siteArchive.payload.tables)
      } else {
        assert.deepEqual(restoredHistory.payload.tables.vane_events, archive.payload.tables.vane_events)
      }
    } finally {
      await destination.close()
    }
  }
})
