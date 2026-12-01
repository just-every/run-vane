import test from 'node:test'
import { assert, withApp } from './vane-helpers.mjs'

test('ADS-001 owners can record, replace and remove daily USD spend for one site in Settings', async t => {
 const app = await withApp(t)
 const siteId = await app.addSite()
 const other = await app.addSite({origin:'https://oak.example'})
 const viewer = await app.invite('viewer@example.test', 'member')
 const getSettings = (id, cookie) => app.request(`/app/sites/${id}?section=settings`, {headers:{cookie}})
 const input = {operation:'campaign-spend.save', siteId, day:'2026-03-09', campaign:'Juniper Spring', usd:'12.34'}

 const settings = await getSettings(siteId, app.owner)
 assert.equal(settings.status, 200)
 assert.match(await settings.text(), /name="operation" value="campaign-spend.save"/)
 assert.doesNotMatch(await (await getSettings(siteId, viewer)).text(), /name="operation" value="campaign-spend.save"/)
 assert.equal((await app.form(input, viewer)).status, 403)
 assert.equal((await app.form(input, '')).status, 401)

 for (const invalid of [{day:'2026-02-30'}, {campaign:'private@example.test'}, {campaign:'none'}, {usd:'-1'}, {usd:'12.345'}]) {
  assert.equal((await app.form({...input, ...invalid}, app.owner)).status, 400, JSON.stringify(invalid))
 }
 assert.equal((await app.form(input, app.owner)).status, 303)
 assert.equal((await app.form({...input, usd:'24.5'}, app.owner)).status, 303)
 assert.equal((await app.form({...input, siteId:other, usd:'5'}, app.owner)).status, 303)
 const saved = await (await getSettings(siteId, app.owner)).text()
 assert.match(saved, /2026-03-09 · Juniper Spring · \$24\.50/)
 assert.doesNotMatch(saved, /\$12\.34|\$5\.00/)

 assert.equal((await app.form({...input, operation:'campaign-spend.remove', usd:''}, app.owner)).status, 303)
 assert.doesNotMatch(await (await getSettings(siteId, app.owner)).text(), /2026-03-09 · Juniper Spring/)
 assert.match(await (await getSettings(other, app.owner)).text(), /2026-03-09 · Juniper Spring · \$5\.00/)
})
