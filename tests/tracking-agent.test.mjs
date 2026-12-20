import test from 'node:test'
import assert from 'node:assert/strict'
import { installation, browse } from './vane-helpers.mjs'
import { businessRing, companyAgent } from './agent-door/business.mjs'
import { autonomousPolicy } from '../src/modules/agent-door/conformance/crypto.mjs'

const origin='https://fern.example', day=86400000, start=Date.parse('2026-03-02T12:00Z')
const key=()=>({idempotency_key:crypto.randomUUID()})
const html=(app,id,control)=>`<input value="private-body"><button id="${control}">Go</button><script defer src="${app}/vane.js" data-site="${id}"></script>`
async function setup(t,team=false){
 const ring=await businessRing(),a=await installation({vars:ring.vars})
 t.after(()=>a.close())
 await a.clock(start-day)
 const site_id=await a.addSite({goals:{},customGoals:{signup:{event:'Signup',revenue:false,currency:'USD'}},eventDefinitions:[{name:'Signup',kind:'click',target:'#join'}]})
 const other=await a.addSite({origin:'https://other.example'})
 const email='admin@example.test',reader='analyst@example.test'
 if(team){
  assert.equal((await a.form({operation:'team.invite',email,role:'admin',scope:'selected',['site_'+site_id]:'on'},a.owner)).status,303)
  await a.accept(email)
  assert.equal((await a.form({operation:'team.invite',email:reader,role:'analyst',scope:'selected',['site_'+site_id]:'on'},a.owner)).status,303)
  await a.accept(reader)
 }
 const call=await companyAgent(a,ring,{team:team?[email,reader]:[]}),admin=team?call.as(email):call
 const state={control:'join'}
 a.fixtureSites[origin]=async req=>{
  const path=new URL(req.url).pathname
  if(path==='/robots.txt')return new Response('User-agent: *')
  if(path==='/sitemap.xml')return new Response(`<urlset><url><loc>${origin}/</loc></url></urlset>`)
  await state.beforePage?.()
  return new Response(html(a.origin,site_id,state.control))
 }
 const range={site_id,from:'2026-03-02',to:'2026-03-03',page_limit:1}
 const current=async()=> (await (await a.request('/api/vane/sites',{headers:{cookie:a.owner}})).json()).find(s=>s.id===site_id)
 const load=async(at,click=false)=>{
  await a.clock(at)
  const event=a.event(site_id)
  assert.equal((await a.collect(event)).status,202)
  if(click)assert.equal((await a.post('/api/vane/custom',{id:crypto.randomUUID(),siteId:site_id,page:event.id,name:'Signup',consent:'not-required'},'',{origin})).status,202)
 }
 const capture=()=>admin('vane.tracking.capture',{...range,...key()})
 await a.clock(start)
 const baseline=await capture()
 assert.ok(baseline.run_id,baseline.error)
 assert.equal(baseline.goals[0].count,null)
 state.control='join-now'
 await load(start+1000)
 await load(start+2000)
 await a.clock(start+day)
 return {a,site_id,other,call,admin,range,current,load,capture,state}
}

test('Scoped Business diagnosis, explicit repair authority, reviewed recovery across restart and exact reversal',async t=>{
 const {a,site_id,other,admin,call,current,range,load,capture}=await setup(t,true)
 assert.deepEqual((await admin('vane.sites.list',{})).sites.map(s=>s.id),[site_id])
 assert.equal((await admin('vane.tracking.diagnose',{...range,site_id:other})).error,'forbidden')
 const analyst=call.as('analyst@example.test'),before=a.egress.length
 const local=await analyst('vane.tracking.diagnose',range,{scope:'vane:read'})
 assert.equal(local.inspectedPages,0)
 assert.equal(local.pageviews.count,2)
 assert.equal(a.egress.length,before)
 assert.equal((await analyst('vane.tracking.capture',{...range,...key()})).error,'forbidden')
 const read=await admin('vane.tracking.diagnose',range,{scope:'vane:read'})
 assert.equal(read.pageviews.count,2)
 assert.equal(read.goals[0].count,0)
 assert.equal(read.run_id,undefined)
 assert.equal(JSON.stringify(read).includes('private-body'),false)
 assert.equal((await admin('vane.tracking.capture',{...range,...key()},{scope:'vane:read'})).status,403)
 const broken=await capture(),args={site_id,run_id:broken.run_id,...key()}
 assert.equal((await capture()).problems.find(p=>p.kind==='missing-selector').replacement,'#join-now')
 assert.equal(broken.problems.find(p=>p.kind==='missing-selector').replacement,'#join-now')
 const repair='vane.tracking.repair'
 const client=await admin.connect({scope:'vane:read vane:repair'})
 const listed=async()=> (await client.rpc('tools/list')).tools.map(tool=>tool.name)
 assert.ok((await listed()).includes(repair))
 assert.equal((await admin(repair,args,{scope:'vane:read'})).status,403)
 assert.equal((await client.call(repair,{...args,...key()})).error,'forbidden')
 const policy=autonomousPolicy()
 policy.rules.push({id:'hold',class:'live',do:'approval',approver:['role:owner'],wait:'PT1H'})
 await call.policy(policy)
 assert.ok((await listed()).includes(repair),'an admin can request an owner decision')
 const decide=async(args,action)=>{
  const {pending,error}=await client.call(repair,args)
  assert.ok(pending,error)
  const path='/agents/api/approvals/'+pending
  const {approval}=await (await a.request(path,{headers:{cookie:a.owner}})).json()
  assert.match(JSON.stringify(approval.summary),/#join-now/)
  assert.equal((await current()).version,1)
  const r=await a.post(path+'/'+action,{revision:approval.revision,summary_sha256:approval.summary_sha256},a.owner)
  assert.ok(r.ok,await r.text())
 }
 await decide({...args,...key()},'reject')
 await decide(args,'approve')
 const done=await admin(repair,args)
 assert.equal(done.state,'applied',done.error)
 // A slow approval can take more than a second. Keep new browser evidence
 // strictly after the recorded repair when the Worker clock restarts.
 assert.ok(done.at>=start+day)
 await a.restart()
 await a.clock(done.at+1000)
 assert.deepEqual(await admin(repair,args),done)
 assert.equal((await current()).config.eventDefinitions[0].target,'#join, #join-now')
 const verify=()=>admin('vane.tracking.verify',{site_id,fix_id:done.fix_id,...key()})
 assert.equal((await verify()).state,'unverified')
 // Exercise the served tracker, including its actual delegated selector, in a fresh browser.
 const {context}=await browse(t,a,{[origin+'/']:html(a.origin,site_id,'join-now')})
 const page=await context.newPage()
 const collected=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/vane/collect')
 await page.goto(origin+'/')
 assert.equal((await collected).status(),202)
 const clicked=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/vane/custom'&&r.request().postDataJSON().name==='Signup')
 await page.getByRole('button',{name:'Go'}).click()
 assert.equal((await clicked).status(),202)
 assert.equal((await verify()).state,'verified')
 assert.equal((await verify()).state,'verified')
 await load(start+7*day,true)
 await a.clock(start+8*day)
 const stats=await admin('vane.stats.query',{site_id,from:'2026-03-09',to:'2026-03-10',imported:'off',metrics:['pageviews'],filters:['goal:is:signup']})
 assert.equal(stats.results.pageviews,1)
 const preview=await admin('vane.growth.preview',{site_id,to:'2026-03-10'},{scope:'vane:read'})
 assert.equal(preview.eligibleCount,0)
 const measurement=await admin('vane.tracking.diagnose',{site_id,fix_id:done.fix_id,from:'2026-03-09',to:'2026-03-10',compared_from:range.from,compared_to:range.to},{scope:'vane:read'})
 assert.deepEqual(measurement.conversion,{before:{visitors:1,conversions:0},after:{visitors:1,conversions:1},difference:1})
 assert.equal(measurement.verdict,'inconclusive because of sample size')
 await call.policy(autonomousPolicy())
 assert.equal((await call(repair,{...args,...key()})).error,'stale')
 const review=autonomousPolicy()
 review.rules.push({id:'inspect',class:'live',do:'review'})
 review.reviewers=['sponsor']
 await call.policy(review)
 const reverse={...args,rollback_fix_id:done.fix_id,...key()}
 assert.equal((await call(repair,reverse)).state,'rolled_back')
 assert.equal((await current()).config.eventDefinitions[0].target,'#join')
 const {reviews}=await (await a.request('/agents/api/reviews',{headers:{cookie:a.owner}})).json()
 assert.ok(reviews.some(r=>r.tool===repair&&r.summary.items.some(i=>i.includes('Reverse Signup'))))
 assert.equal((await verify()).error,'stale')
 assert.equal((await call(repair,{...reverse,...key()})).error,'stale')
})

test('Autonomous repair respects policy, expiry, changed consent, revocation and Stop',async t=>{
 const {a,site_id,call,current,capture,range,state}=await setup(t)
 const broken=await capture(),args={site_id,run_id:broken.run_id}
 const repair=(claims)=>call('vane.tracking.repair',{...args,...key()},claims)
 const policy=autonomousPolicy()
 policy.rules.push({id:'never',class:'live',do:'blocked'})
 await call.policy(policy)
 assert.equal((await repair()).error,'policy_blocked')
 await call.policy(autonomousPolicy())
 const now=Math.floor(Date.now()/1000)
 assert.equal((await repair({iat:now-10,exp:now-1})).status,401)
 let reached=false
 const exp=now+2
 state.beforePage=async()=>{reached=true;await new Promise(resolve=>setTimeout(resolve,exp*1000-Date.now()+100))}
 assert.equal((await repair({iat:now,exp})).isError,true)
 assert.equal(reached,true)
 assert.equal((await current()).version,1)
 state.beforePage=undefined
 state.control='changed-again'
 assert.equal((await repair()).error,'stale')
 state.control='join-now'
 const applied=await repair()
 assert.equal(applied.state,'applied')
 const s=await current()
 const proposed=await a.post('/api/vane/commands',{command:'site.configure',input:{siteId:site_id,name:s.name,origin:s.origin,config:{...s.config,consent:'required'}}},a.owner)
 assert.equal(proposed.status,201)
 assert.equal((await a.form({operation:'proposal.approve',id:(await proposed.json()).id},a.owner)).status,303)
 assert.equal((await repair()).error,'stale')
 assert.equal((await call('vane.tracking.verify',{site_id,fix_id:applied.fix_id,...key()})).error,'stale')
 assert.equal((await call('vane.tracking.repair',{...args,rollback_fix_id:applied.fix_id,...key()})).error,'stale')
 assert.equal((await current()).config.consent,'required')
 await call.revoke()
 assert.equal((await repair()).status,401)
 await call.stop()
 assert.equal((await call('vane.tracking.diagnose',range)).status,401)
})

test('A Stop during a public recheck prevents an already admitted live change',async t=>{
 const {a,site_id,call,state,capture,current}=await setup(t)
 const broken=await capture()
 const client=await call.connect()
 assert.ok((await client.rpc('tools/list')).tools.some(tool=>tool.name==='vane.tracking.repair'))
 state.beforePage=()=>call.stop()
 const result=await client.call('vane.tracking.repair',{site_id,run_id:broken.run_id,...key()})
 assert.equal(result.isError,true)
 assert.equal((await current()).version,1)
 assert.equal((await call('vane.sites.list',{})).status,401)
 await a.restart()
 assert.equal((await client.rpc('tools/list')).status,401)
 assert.equal((await client.call('vane.sites.list',{})).status,401)
})
