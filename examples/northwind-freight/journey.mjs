import assert from 'node:assert/strict'
import test from 'node:test'
import { installation } from '../../tests/harness.mjs'

test('Northwind Freight uses its brand, reporting time zone and reviewed site categories', async t => {
  const app = await installation()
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

  const sitesPage = await read('/app')
  assert.match(await read('/', {}), /Northwind Freight/)
  assert.match(await read('/signin', {}), /Northwind Freight/)
  assert.match(await read('/vane-brand.css', {}), /--rer-accent:#176354/)
  assert.match(sitesPage, /Northwind Freight sites/)
  assert.match(sitesPage, /Compare activity on your freight quote/)
  assert.match(sitesPage, /Business area<select name="siteCategory" aria-label="Business area">/)
  assert.match(sitesPage, /name="timeZone" value="America\/New_York"/)
  assert.doesNotMatch(sitesPage, /data-browser-zone/)

  const input = { name: 'Careers', origin: 'https://careers.northwindfreight.example' }
  const invalid = await app.post('/api/vane/commands', { command: 'site.create', input: { ...input, siteCategory: 'Out of catalog' } }, app.owner)
  assert.equal(invalid.status, 400)
  assert.equal((await invalid.json()).error, 'site_category')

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
  const matches = await read('/app?q=RECRUITING')
  assert.match(matches, /Business area · Driver recruiting/)
  assert.doesNotMatch(matches, new RegExp(`data-site="${quote}"`))
  assert.match(matches, /Download matching sites as CSV/)

  const csvPath = '/api/vane/sites?format=csv&q=recruiting'
  const csv = await app.request(csvPath, owner)
  assert.equal(csv.headers.get('content-type'), 'text/csv; charset=utf-8')
  assert.equal(await csv.text(), `id,name,origin,category\r\n${id},Careers,${input.origin},Driver recruiting\r\n`)
  assert.equal(await read('/api/vane/sites?format=csv&q=missing'), 'id,name,origin,category\r\n')
  assert.equal((await app.request(csvPath)).status, 401)
  const viewer = await app.invite('viewer@example.test', 'member')
  assert.equal((await app.request(csvPath, { headers: { cookie: viewer } })).status, 403)

  const archive = JSON.parse(await read(`/api/vane/export?siteId=${id}`))
  assert.equal(JSON.parse(archive.payload.site.config_json).siteCategory, 'Driver recruiting')
  const destination = await installation()
  t.after(() => destination.close())
  assert.equal((await destination.post('/api/vane/site-import', { archive }, destination.owner)).status, 201)
  const restored = await destination.request('/api/vane/sites', { headers: { cookie: destination.owner } })
  assert.equal((await restored.json())[0].config.siteCategory, 'Driver recruiting')

  const settings = { ...input, operation: 'config.prepare', siteId: id, timeZone: 'America/New_York' }
  assert.equal((await app.form(settings, app.owner)).status, 303)
  await approveLatest()
  assert.match(await read(csvPath), /Driver recruiting/)
  assert.equal((await app.form({ ...settings, siteCategory: '' }, app.owner)).status, 303)
  assert.match(await read('/app?section=approvals'), /<dt>Business area<\/dt><dd>Driver recruiting → None<\/dd>/)
  await approveLatest()
  assert.equal(await read(csvPath), 'id,name,origin,category\r\n')
})
