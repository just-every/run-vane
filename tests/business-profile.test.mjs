import test from 'node:test'
import { assert, browse, withApp } from './vane-helpers.mjs'

test('site categories are approved, searchable, scoped in CSV and restored with events', async t => {
 const a = await withApp(t)
 const wholesaleOrigin = 'https://cafe.kettle.example'
 const wholesale = await a.addSite({name:'Café enquiries', origin:wholesaleOrigin, category:' Wholesale '})
 const retail = await a.addSite({name:'Shop and pickup', origin:'https://shop.kettle.example', category:'Retail', excludePaths:[]})
 const headers = {cookie:a.owner}
 const team = await (await a.request('/app?section=team',{headers})).text()
 assert.match(team,/value="chosen" checked/)
 assert.doesNotMatch(team,/value="all" checked/)
 const email = 'coordinator@kettle.example'
 assert.equal((await a.form({operation:'team.invite',email,role:'viewer',scope:'chosen'},a.owner)).status,400)
 assert.equal((await a.form({operation:'team.invite',email,role:'viewer',scope:'chosen',['site_'+wholesale]:'on'},a.owner)).status,303)
 const viewer = {headers:{cookie:await a.accept(email)}}
 const listing = await (await a.request('/app?q=WHOLESALE',{headers})).text()
 assert.match(listing,new RegExp('data-site="'+wholesale+'"'))
 assert.doesNotMatch(listing,new RegExp('data-site="'+retail+'"'))
 assert.match(listing,/placeholder="Name, origin or category"|placeholder="Name, origin or sales channel"/)
 const csv = async (suffix,session) => (await a.request('/api/vane/sites.csv'+suffix,session)).text()
 assert.equal((await a.request('/api/vane/sites.csv')).status,401)
 assert.match(await csv('?q=wholesale',{headers}),/Café enquiries,https:\/\/cafe\.kettle\.example,Wholesale/)
 assert.match(await csv('',viewer),/Café enquiries/)
 assert.doesNotMatch(await csv('',viewer),/Retail|shop\.kettle/)
 assert.equal(await csv('?q=retail',viewer),'id,name,origin,category\r\n')
 assert.equal((await a.request('/app/sites/'+wholesale,viewer)).status,200)
 assert.equal((await a.request('/app/sites/'+retail,viewer)).status,403)
 assert.equal((await a.request('/api/vane/export',viewer)).status,403)

 assert.equal((await a.collect(a.event(wholesale,{path:'/thanks'}),wholesaleOrigin)).status,202)
 const archive = await a.archive()
 const b = await withApp(t)
 assert.equal((await b.post('/api/vane/restore',{archive},b.owner)).status,200)
 const restored = await b.archive()
 assert.deepEqual(restored.payload.tables.vane_sites,archive.payload.tables.vane_sites)
 assert.deepEqual(restored.payload.tables.vane_events,archive.payload.tables.vane_events)
 assert.doesNotMatch(await (await b.request('/app?section=team',{headers:{cookie:b.owner}})).text(),/coordinator@kettle\.example/)
})

test('the example profile applies copy, brand and new-site exclusions', {
 skip: process.env.VANE_PROFILE_SMOKE !== 'kettle-and-crumb',
},async t => {
 const a = await withApp(t)
 const headers = {cookie:a.owner}
 const {context} = await browse(t,a)
 const browser = await context.newPage()
 for (const path of ['/','/signin']) {
  assert.equal((await browser.goto(a.origin+path)).status(),200)
  assert.equal(await browser.locator('title').textContent().then(title=>title.includes('Kettle & Crumb')),true)
  assert.equal(await browser.evaluate(()=>getComputedStyle(document.documentElement).getPropertyValue('--rer-accent').trim()),'#8A3C28')
 }
 await context.addCookies(a.owner.split('; ').map(pair=>{
  const [name,...value]=pair.split('=')
  return {name,value:value.join('='),url:a.origin}
 }))
 assert.equal((await browser.goto(a.origin+'/app')).status(),200)
 assert.equal(await browser.evaluate(()=>getComputedStyle(document.documentElement).getPropertyValue('--rer-accent').trim()),'#8A3C28')
 const page = await (await a.request('/app',{headers})).text()
 assert.match(page,/cafés reach the wholesale team/)
 assert.match(page,/Sales channel/)
 assert.match(page,/\/staff\/\*\*/)
 assert.match(await (await a.request('/vane-profile.css')).text(),/--rer-accent:#8A3C28/)
 const create = async (origin, config) => {
  const response = await a.post('/api/vane/commands',{command:'site.create',input:{name:'Kettle',origin,config}},a.owner)
  assert.equal(response.status,201)
  return response.json()
 }
 const origin = 'https://kettle.example'
 const defaults = await create(origin,{consent:'not-required'})
 const exclusions = ['/account','/account/**','/staff','/staff/**']
 assert.deepEqual(defaults.payload.config.excludePaths,exclusions)
 const override = await create('https://shop.kettle.example',{excludePaths:[]})
 assert.equal(override.payload.config.excludePaths,undefined)
 assert.equal((await a.form({operation:'proposal.approve',id:defaults.id},a.owner)).status,303)
 const siteId = defaults.payload.siteId
 for (const path of ['/staff','/staff/orders','/account','/account/orders/2026']) {
  assert.equal((await a.collect(a.event(siteId,{path}),origin)).status,403,path)
 }
 assert.equal((await a.collect(a.event(siteId,{path:'/'}),origin)).status,202)

 await browser.getByRole('textbox',{name:'Site name',exact:true}).fill('Pickup orders')
 await browser.getByRole('textbox',{name:'Website origin',exact:true}).fill('https://pickup.kettle.example')
 await browser.getByRole('textbox',{name:'Sales channel',exact:true}).fill('Retail')
 assert.equal(await browser.getByRole('textbox',{name:'Exclude paths',exact:true}).inputValue(),exclusions.join('\n'))
 await browser.getByRole('button',{name:'Prepare site',exact:true}).click()
 const proposals = await (await a.request('/api/vane/proposals',{headers})).json()
 const pickup = proposals.map(p=>JSON.parse(p.payload_json)).find(p=>p.name==='Pickup orders')
 assert.equal(pickup?.config.category,'Retail')
 assert.deepEqual(pickup.config.excludePaths,exclusions)

 const update = await a.post('/api/vane/commands',{command:'site.configure',input:{
  siteId,name:'Kettle',origin,config:{consent:'not-required',excludePaths:[]},
 }},a.owner)
 assert.equal(update.status,201)
 const change = await update.json()
 const review = await (await a.request('/app?section=approvals',{headers})).text()
 assert.match(review,/<dt>Excluded paths<\/dt><dd>\/account, \/account\/\*\*, \/staff, \/staff\/\*\* → None<\/dd>/)
 assert.equal((await a.collect(a.event(siteId,{path:'/staff/orders'}),origin)).status,403)
 assert.equal((await a.form({operation:'proposal.approve',id:change.id},a.owner)).status,303)
 assert.equal((await a.collect(a.event(siteId,{path:'/staff/orders'}),origin)).status,202)
})
