import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { installation } from '../../tests/harness.mjs'

test('Northwind Freight uses its brand, reporting time zone and reviewed site categories', async t => {
  const app = await installation({ setup: false })
  t.after(() => app.close())
  const owner = { headers: { cookie: app.owner } }
  const read = async (path, options = owner) => {
    const response = await app.request(path, options)
    assert.equal(response.status, 200, path)
    return response.text()
  }
  const approveLatest = async () => {
    const [proposal] = JSON.parse(await read('/api/vane/proposals'))
    const response = await app.form({ operation: 'proposal.approve', id: proposal.id }, app.owner)
    assert.equal(response.status, 303)
    return JSON.parse(proposal.payload_json).siteId
  }

  assert.match(await read('/', {}), /Northwind Freight/)
  assert.match(await read('/signin', {}), /Northwind Freight/)
  assert.match(await read('/setup'), /Northwind Freight/)
  assert.match(await read('/vane-brand.css', {}), /--rer-accent:#176354/)
  const setup = await app.request('/setup', {
    method: 'POST',
    headers: { cookie: app.owner, origin: app.origin, 'content-type': 'application/x-www-form-urlencoded' },
    body: 'confirm=yes',
  })
  assert.equal(setup.status, 303)
  const sitesPage = await read('/app')
  assert.match(sitesPage, /Northwind Freight sites/)
  assert.match(sitesPage, /Compare activity on your freight quote/)
  assert.match(sitesPage, /Business area<select name="siteCategory" aria-label="Business area">/)
  assert.match(sitesPage, /name="timeZone" value="America\/New_York"/)
  assert.doesNotMatch(sitesPage, /data-browser-zone/)

  const input = { name: 'Careers', origin: 'https://careers.northwindfreight.example' }
  for (const siteCategory of ['Out of catalog', null]) {
    const invalid = await app.post('/api/vane/commands', { command: 'site.create', input: { ...input, siteCategory } }, app.owner)
    assert.equal(invalid.status, 400)
    assert.equal((await invalid.json()).error, 'site_category')
  }

  const prepared = await app.form({ ...input, operation: 'site.prepare', siteCategory: 'Driver recruiting', public_totals: 'on' }, app.owner)
  assert.equal(prepared.status, 303)
  assert.match(await read('/app?section=approvals'), /<dt>Business area<\/dt><dd>Driver recruiting<\/dd>/)
  assert.doesNotMatch(await read('/app?q=recruiting'), /data-site=/)
  const id = await approveLatest()

  const quote = await app.addSite({ name: 'Quote desk', origin: 'https://quote.northwindfreight.example', timeZone: 'America/Chicago' })
  const sites = JSON.parse(await read('/api/vane/sites'))
  assert.equal(sites.find(site => site.id === id).config.timeZone, 'America/New_York')
  assert.equal(sites.find(site => site.id === quote).config.timeZone, 'America/Chicago')
  assert.match(await read(`/stats/${id}`, {}), /Northwind Freight uses website activity/)
  const shared = await app.form({ operation: 'share.create', siteId: id, label: 'Recruiting report', share_totals: 'on' }, app.owner)
  assert.equal(shared.status, 200)
  const sharePath = (await shared.text()).match(/\/share\/vane_s_[0-9a-f]{64}/)?.[0]
  assert.ok(sharePath)
  assert.match(await read(sharePath, {}), /Northwind Freight uses website activity/)
  const matches = await read('/app?q=RECRUITING')
  assert.match(matches, /Business area · Driver recruiting/)
  assert.doesNotMatch(matches, new RegExp(`data-site="${quote}"`))
  assert.match(matches, /<form action="\/api\/vane\/sites\?format=csv" method="post"><input type="hidden" name="q" value="recruiting">/)
  assert.match(matches, /Download matching sites as CSV/)

  const csvPath = '/api/vane/sites?format=csv'
  const download = (q, cookie = app.owner, origin = app.origin) => app.request(csvPath, {
    method: 'POST',
    headers: { cookie, origin, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ q }),
  })
  const csv = await download('recruiting')
  assert.equal(csv.headers.get('content-type'), 'text/csv; charset=utf-8')
  assert.equal(await csv.text(), `id,name,origin,category\r\n${id},Careers,${input.origin},Driver recruiting\r\n`)
  assert.equal(await (await download('missing')).text(), 'id,name,origin,category\r\n')
  assert.equal((await download('recruiting', '')).status, 401)
  assert.equal((await download('recruiting', app.owner, 'https://foreign.example')).status, 403)
  const viewer = await app.invite('viewer@example.test', 'member')
  assert.equal((await download('recruiting', viewer)).status, 403)
  const admin = await app.invite('admin@example.test', 'admin')
  assert.equal((await download('recruiting', admin)).status, 403)
  const exports = JSON.parse(await read('/api/vane/audit')).filter(entry => entry.action === 'site.directory.export')
  assert.deepEqual(exports.map(entry => entry.detail).sort(), ['0 rows', '1 row'])
  assert.ok(exports.every(entry => entry.subject === 'installation' && entry.actorName === 'Site owner' && entry.at > 0))

  const archive = JSON.parse(await read(`/api/vane/export?siteId=${id}`))
  assert.equal(JSON.parse(archive.payload.site.config_json).siteCategory, 'Driver recruiting')
  const destination = await installation()
  t.after(() => destination.close())
  assert.equal((await destination.post('/api/vane/site-import', { archive }, destination.owner)).status, 201)
  const restored = await destination.request('/api/vane/sites', { headers: { cookie: destination.owner } })
  assert.equal((await restored.json())[0].config_json, archive.payload.site.config_json)
  const oldArchive = JSON.parse(await read(`/api/vane/export?siteId=${quote}`))
  const oldConfig = JSON.parse(oldArchive.payload.site.config_json)
  delete oldConfig.timeZone
  oldConfig.siteCategory = 'Previous business area'
  oldArchive.payload.site.config_json = JSON.stringify(oldConfig)
  oldArchive.sha256 = createHash('sha256').update(JSON.stringify(oldArchive.payload)).digest('hex')
  assert.equal((await destination.post('/api/vane/site-import', { archive: oldArchive }, destination.owner)).status, 201)
  const legacySettings = await destination.request(`/app/sites/${quote}?section=settings`, {
    headers: { cookie: destination.owner },
  })
  assert.equal(legacySettings.status, 200)
  const legacyHtml = await legacySettings.text()
  assert.match(legacyHtml, /name="timeZone" value="UTC"/)
  assert.match(legacyHtml, /<option value="Previous business area" selected>/)
  const whole = await app.archive()
  const restoredApp = await installation()
  t.after(() => restoredApp.close())
  assert.equal((await restoredApp.post('/api/vane/restore', { archive: whole }, restoredApp.owner)).status, 200)
  const wholeRestored = await restoredApp.archive()
  const sortSites = ({ payload }) => payload.tables.vane_sites.toSorted((a, b) => a.id.localeCompare(b.id))
  assert.deepEqual(sortSites(wholeRestored), sortSites(whole))

  const settings = { ...input, operation: 'config.prepare', siteId: id }
  assert.equal((await app.form(settings, admin)).status, 303)
  await approveLatest()
  assert.match(await (await download('recruiting')).text(), /Driver recruiting/)
  assert.equal(JSON.parse(await read('/api/vane/sites')).find(site => site.id === id).config.timeZone, 'America/New_York')
  assert.equal((await app.form({ ...settings, siteCategory: '' }, app.owner)).status, 303)
  assert.match(await read('/app?section=approvals'), /<dt>Business area<\/dt><dd>Driver recruiting → None<\/dd>/)
  await approveLatest()
  assert.equal(await (await download('recruiting')).text(), 'id,name,origin,category\r\n')
})

test('client-branded public and shared reports use only that brand on their custom host', async t => {
  const app = await installation()
  t.after(() => app.close())
  const op = (operation, fields) => app.form({ operation, ...fields }, app.owner)
  const siteId = await app.addSite({ name: 'Client storefront', publicReports: ['totals'] })
  assert.equal((await op('agency.client.create', { name: 'Fern Studio' })).status, 303)
  const agency = await app.request('/api/vane/agency', { headers: { cookie: app.owner } })
  const [{ id: clientId }] = (await agency.json()).clients
  assert.equal((await op('agency.site.assign', { siteId, clientId })).status, 303)
  const domain = 'https://reports.fern.example'
  assert.equal((await op('agency.brand.save', {
    brandId: clientId, name: 'Fern Creative', accent: '#693f91', background: '#fcf9ff',
    enabled: 'on', customOrigin: domain, domainAttestation: 'on',
  })).status, 303)
  const shared = await op('share.create', { siteId, label: 'Storefront report', share_totals: 'on' })
  assert.equal(shared.status, 200)
  const sharePath = (await shared.text()).match(/\/share\/vane_s_[0-9a-f]{64}/)?.[0]
  assert.ok(sharePath)
  const clientRequest = path => app.request(path, { headers: { 'x-original-url': domain + path } })
  for (const path of [`/stats/${siteId}`, sharePath]) {
    const response = await clientRequest(path)
    assert.equal(response.status, 200)
    const html = await response.text()
    assert.match(html, /<title>Client storefront stats · Fern Creative<\/title>/)
    assert.match(html, /--rer-accent:#693f91/)
    assert.doesNotMatch(html, /Northwind Freight|vane-brand\.css/)
  }
  assert.equal((await clientRequest('/vane-brand.css')).status, 404)
})
