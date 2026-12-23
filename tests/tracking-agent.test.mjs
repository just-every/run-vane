import test from 'node:test'
import assert from 'node:assert/strict'
import { installation, browse } from './vane-helpers.mjs'
import { businessRing, companyAgent } from './agent-door/business.mjs'
import { decide } from './agent-door/decisions.mjs'
import { autonomousPolicy } from '../src/modules/agent-door/conformance/crypto.mjs'

const origin='https://fern.example', day=86400000, start=Date.parse('2026-03-02T12:00Z')
const key=()=>({idempotency_key:crypto.randomUUID()})
const html=(app,id,control)=>`<input value="private-body"><button id="${control}">Go</button><script defer src="${app}/vane.js" data-site="${id}"></script>`
async function setup(t,team=false,site={},options={}){
 const ring=await businessRing(),a=await installation({vars:ring.vars,...options})
 t.after(()=>a.close())
 await a.clock(start-day)
 const site_id=await a.addSite({goals:{},customGoals:{signup:{event:'Signup',revenue:false,currency:'USD'}},eventDefinitions:[{name:'Signup',kind:'click',target:'#join'}],...site})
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

const denied={isError:true,status:403,error:'insufficient_scope'}
const reads=['vane.growth.preview','vane.sites.list','vane.stats.query','vane.tracking.diagnose']
const repair='vane.tracking.repair'
const allTools=[...reads,'vane.tracking.capture',repair,'vane.tracking.verify'].sort()
const both={scope:'vane:read vane:repair'}

function hold(approver='role:owner',wait='PT1H'){
 const policy=autonomousPolicy()
 policy.rules.push({id:'hold',class:'live',do:'approval',approver:[approver],wait})
 return policy
}

async function requestApproval(a,agent,args){
 const {pending,error}=await agent(repair,args)
 assert.ok(pending,error)
 const path='/agents/api/approvals/'+pending
 const {approval}=await (await a.request(path,{headers:{cookie:a.owner}})).json()
 assert.equal(approval.state,'pending')
 assert.match(JSON.stringify(approval.summary),/#join-now/)
 return Object.assign(async(action='approve')=>{
  const r=await a.post(path+'/'+action,{revision:approval.revision,summary_sha256:approval.summary_sha256},a.owner)
  if(!r.ok)return {status:r.status,code:(await r.json()).code}
  const {state,code}=(await r.json()).approval
  return {state,code}
 },{id:pending,state:async()=>(await (await a.request(path,{headers:{cookie:a.owner}})).json()).approval.state})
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
 assert.deepEqual(await analyst('vane.tracking.capture',{...range,...key()}),denied)
 const read=await admin('vane.tracking.diagnose',range,{scope:'vane:read'})
 assert.equal(read.pageviews.count,2)
 assert.equal(read.goals[0].count,0)
 assert.equal(read.run_id,undefined)
 assert.equal(JSON.stringify(read).includes('private-body'),false)
 assert.equal((await admin('vane.tracking.capture',{...range,...key()},{scope:'vane:read'})).status,403)
 const broken=await capture(),args={site_id,run_id:broken.run_id,...key()}
 assert.equal((await capture()).problems.find(p=>p.kind==='missing-selector').replacement,'#join-now')
 assert.equal(broken.problems.find(p=>p.kind==='missing-selector').replacement,'#join-now')
 const client=await admin.issue(both)
 assert.ok((await client.list()).names.includes(repair))
 assert.equal((await admin(repair,args,{scope:'vane:read'})).status,403)
 assert.equal((await client(repair,{...args,...key()})).error,'forbidden')
 await call.policy(hold())
 assert.ok((await client.list()).names.includes(repair))
 const reject=await requestApproval(a,client,{...args,...key()})
 assert.equal((await current()).version,1)
 assert.deepEqual(await reject('reject'),{state:'rejected',code:null})
 const approve=await requestApproval(a,client,args)
 assert.equal((await current()).version,1)
 assert.deepEqual(await approve(),{state:'executed',code:null})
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

test('MCP discovery and held repair follow the same live site administrator grant',async t=>{
 const {a,site_id,other,call,admin,range,current}=await setup(t,true)
 const reader=await admin.issue({scope:'vane:read'}),repairOnly=await admin.issue({scope:'vane:repair'}),full=await admin.issue(both)
 assert.deepEqual(await reader.list(),{cacheScope:'private',names:reads})
 assert.deepEqual((await repairOnly.list()).names,[])
 assert.deepEqual((await full.list()).names,allTools)
 const capture=agent=>agent('vane.tracking.capture',{...range,...key()})
 assert.deepEqual(await capture(call.as('analyst@example.test')),denied)
 assert.deepEqual(await capture(reader),denied)
 assert.deepEqual(await capture(repairOnly),denied)
 assert.deepEqual(await repairOnly('vane.sites.list',{}),denied)
 assert.deepEqual((await reader('vane.sites.list',{})).sites.map(s=>s.id),[site_id])
 assert.equal((await full('vane.tracking.diagnose',{...range,site_id:other})).error,'forbidden')
 const {run_id}=await capture(full)
 assert.ok(run_id)
 await call.policy({...autonomousPolicy(),rules:[{id:'standard',class:'standard',do:'autonomous'}]})
 assert.deepEqual((await full.list()).names,allTools.filter(n=>n!==repair))
 assert.equal((await full(repair,{site_id,run_id,...key()})).error,'policy_unset')
 await call.policy(hold(),{paused:true})
 assert.deepEqual((await full.list()).names,[])
 assert.equal((await capture(full)).error,'agents_paused')
 await call.policy(hold())
 const reject=await requestApproval(a,full,{site_id,run_id,...key()})
 assert.deepEqual(await reject('reject'),{state:'rejected',code:null})
 const approve=await requestApproval(a,full,{site_id,run_id,...key()})
 const operators=await (await a.request('/auth/operators',{headers:{cookie:a.owner}})).json()
 const operatorId=(operators.operators??operators).find(p=>p.email==='admin@example.test').id
 const changeRole=async role=>assert.equal((await a.post('/auth/operator/role',{operatorId,role},a.owner)).status,200)
 await changeRole('member')
 assert.deepEqual((await full.list()).names,reads)
 assert.deepEqual(await capture(full),denied)
 await a.restart()
 await a.clock(start+day)
 assert.deepEqual((await full.list()).names,reads)
 const report=await full('vane.tracking.diagnose',range)
 assert.equal(report.inspectedPages,0)
 assert.equal(report.pageviews.count,2)
 assert.equal(JSON.stringify(report).includes('private-body'),false)
 assert.deepEqual(await approve(),{state:'refused',code:'insufficient_scope'})
 assert.equal((await current()).version,1)
 const grant=async id=>assert.equal((await a.form({operation:'team.grant',operatorId,role:'viewer',scope:'selected',['site_'+id]:'on'},a.owner)).status,303)
 await grant(other)
 assert.deepEqual((await full('vane.sites.list',{})).sites.map(s=>s.id),[other])
 assert.equal((await full('vane.tracking.diagnose',range)).error,'forbidden')
 await grant(site_id)
 await changeRole('admin')
 assert.deepEqual((await reader.list()).names,reads)
 const cancel=await requestApproval(a,full,{site_id,run_id,...key()})
 await call.revoke()
 await a.restart()
 assert.equal((await full.list()).status,401)
 assert.equal((await full('vane.sites.list',{})).status,401)
 assert.deepEqual(await cancel(),{state:'refused',code:'approval_authority_lost'})
 assert.equal((await current()).version,1)
})

const minute=60000, hour=60*minute
// Five minutes, as a company agent's bearer lasts. The default consent is shared; each later bearer may bring its own.
const short=()=>{const iat=Math.floor(Date.now()/1000);return {...both,jti:crypto.randomUUID(),consent:crypto.randomUUID(),iat,exp:iat+300}}

test('A held repair waits thirty days for the person, not five minutes for the bearer, and still runs once',async t=>{
 const {a,site_id,call,current,capture}=await setup(t,false,{},{movableTime:true})
 const policy=hold('role:owner','P30D')
 // Days pass for the door. The product's own date stays put so the page evidence stays in range.
 const pass=async ms=>{await a.later(ms);await a.clock(start+day)}
 const receiptOf=async args=>{
  const client=await call.connect(short())
  const {body}=await client.exchange('tools/call',{name:repair,arguments:args})
  return {state:body.result.structuredContent?.state,fix:body.result.structuredContent?.fix_id,receipt:body.result._meta['com.runeditrun/receipt']}
 }
 const fixes=()=>a.inspectDb.prepare("SELECT count(*) n FROM vane_audit WHERE action='agent.fix.apply'").first('n')
 await call.policy(policy)
 const ask=async args=>{
  const bearer=short(),agent=await call.issue(bearer)
  const approve=await requestApproval(a,agent,args)
  return {approve,agent,bearer}
 }

 // Six minutes: the asking bearer is gone. A later one with the same key finds the same request.
 const first={site_id,run_id:(await capture()).run_id,...key()}
 const early=await ask(first)
 await pass(6*minute)
 await call.policy(policy)
 assert.equal((await early.agent.list()).status,401)
 assert.equal((await call(repair,first,short())).pending,early.approve.id)
 assert.deepEqual(await early.approve(),{state:'executed',code:null})
 await early.approve()
 const done=await receiptOf(first)
 assert.equal(done.state,'applied')
 assert.equal(done.receipt.approval_id,early.approve.id)
 assert.deepEqual(await receiptOf(first),done)
 assert.equal((await current()).version,2)
 assert.equal(await fixes(),1)

 // Twenty-five hours. A lapsed policy is no answer about the request: it keeps waiting for a current one.
 const reverse={...first,rollback_fix_id:done.fix,...key()}
 const undo=await ask(reverse)
 await pass(25*hour)
 assert.equal((await undo.approve()).status,409)
 assert.equal(await undo.approve.state(),'pending')
 await call.policy(policy)
 assert.deepEqual(await undo.approve(),{state:'executed',code:null})
 assert.equal((await call(repair,reverse,short())).state,'rolled_back')
 assert.equal((await current()).version,3)

 // Twenty-nine days, after the person's own sign-in has lapsed too.
 const again={site_id,run_id:(await capture()).run_id,...key()}
 const late=await ask(again)
 await pass(29*day)
 await a.signIn()
 await call.policy(policy)
 const answers=await Promise.all([late.approve(),late.approve()])
 assert.ok(answers.some(answer=>answer.state==='executed'),JSON.stringify(answers))
 await late.approve()
 const applied=await receiptOf(again)
 assert.equal(applied.state,'applied')
 assert.deepEqual(await receiptOf(again),applied)
 assert.equal((await current()).version,4)
 assert.equal(await fixes(),2)

 // Thirty-one days: expired, and a yes does nothing.
 const stale={...again,rollback_fix_id:applied.fix,...key()}
 const missed=await ask(stale)
 await pass(31*day)
 await a.signIn()
 await call.policy(policy)
 assert.deepEqual(await missed.approve(),{status:409,code:'approval_expired'})
 assert.equal((await call(repair,stale,short())).error,'approval_expired')
 assert.equal((await current()).version,4)

 // A yes is checked against the policy in force when it is given.
 const forbidden={...stale,...key()}
 const held=await ask(forbidden)
 await pass(6*minute)
 const blocked=autonomousPolicy()
 blocked.rules.push({id:'never',class:'live',do:'blocked'})
 await call.policy(blocked)
 assert.deepEqual(await held.approve(),{state:'refused',code:'policy_blocked'})
 assert.equal((await current()).version,4)
})

test('No, Stop, a revoked key, consent or agent, and unpairing each end a waiting repair at once',async t=>{
 const {a,site_id,call,admin,current,capture}=await setup(t,true,{},{movableTime:true})
 const policy=hold('role:owner','P30D')
 const run_id=(await capture()).run_id
 await call.policy(policy)
 const ask=async(caller=call)=>{
  const bearer=short()
  return {approve:await requestApproval(a,await caller.issue(bearer),{site_id,run_id,...key()}),bearer}
 }
 const no=await ask(),revokedKey=await ask(),withdrawn=await ask()
 // Every asking bearer has expired before anything is answered or revoked.
 await a.later(6*minute)
 await a.clock(start+day)
 await call.policy(policy)
 assert.deepEqual(await no.approve('reject'),{state:'rejected',code:null})
 const gone=async(request,code)=>{
  assert.equal(await request.approve.state(),'refused')
  assert.deepEqual(await request.approve(),{state:'refused',code})
 }
 await call.retire(revokedKey.bearer)
 await gone(revokedKey,'approval_authority_lost')
 // Business withdrawals only ever grow from one envelope to the next.
 const revoked={agents:[],consents:[withdrawn.bearer.consent]}
 await call.policy(policy,{revoked})
 await gone(withdrawn,'approval_authority_lost')
 const pause=async paused=>assert.equal((await a.post('/agents/api/pause',{paused},a.owner)).status,200)
 const stopped=await ask()
 await pause(true)
 await gone(stopped,'approval_authority_lost')
 await pause(false)
 const removed=await ask(admin)
 revoked.agents.push(admin.agentId)
 await call.policy(policy,{revoked})
 await gone(removed,'approval_authority_lost')
 const unpaired=await ask()
 await call.stop()
 assert.equal(await unpaired.approve.state(),'refused')
 assert.equal((await unpaired.approve()).status,403)
 assert.equal((await current()).version,1)
 assert.equal(await a.inspectDb.prepare('SELECT count(*) n FROM vane_instrumentation_fixes').first('n'),0)
})

test('Retirement closes a held reversal but preserves the completed repair for an authorized retry',async t=>{
 const {a,site_id,call,current,capture}=await setup(t)
 const args={site_id,run_id:(await capture()).run_id,...key()}
 await call.policy(hold())
 const iat=Math.floor(Date.now()/1000),claims={...both,iat,exp:iat+900,jti:crypto.randomUUID()}
 const fresh=await call.issue(claims)
 const approve=await requestApproval(a,fresh,args)
 assert.deepEqual(await approve(),{state:'executed',code:null})
 const done=await fresh(repair,args)
 assert.equal(done.state,'applied')
 const reverse={...args,rollback_fix_id:done.fix_id,...key()}
 const undo=await requestApproval(a,fresh,reverse)
 await call.retire(claims)
 await a.restart()
 await a.clock(start+day)
 assert.equal((await fresh(repair,reverse)).status,401)
 assert.deepEqual(await undo(),{state:'refused',code:'approval_authority_lost'})
 assert.deepEqual(await call(repair,reverse,{scope:'vane:read'}),denied)
 assert.equal((await call(repair,reverse,both)).error,'approval_authority_lost')
 assert.deepEqual(await call(repair,args,both),done)
 assert.equal((await current()).version,2)
 assert.equal((await current()).config.eventDefinitions[0].target,'#join, #join-now')
 // The owner verifies the effect and authorizes a separate reversal.
 const authorized={...reverse,...key()}
 const decide=await requestApproval(a,await call.issue(both),authorized)
 assert.deepEqual(await decide(),{state:'executed',code:null})
 assert.equal((await call(repair,authorized,both)).state,'rolled_back')
 assert.equal((await current()).config.eventDefinitions[0].target,'#join')
 assert.equal((await current()).version,3)
 assert.equal((await call(repair,reverse,both)).error,'approval_authority_lost')
})

test('Retiring the original bearer during an approved crawl rolls back the native batch',async t=>{
 const {a,site_id,call,state,capture,current}=await setup(t)
 const args={site_id,run_id:(await capture()).run_id,...key()}
 await call.policy(hold())
 const claims={...both,jti:crypto.randomUUID(),exp:Math.floor(Date.now()/1000)+300}
 const approve=await requestApproval(a,await call.issue(claims),args)
 state.beforePage=()=>call.retire(claims)
 assert.deepEqual(await approve(),{state:'refused',code:'approval_authority_lost'})
 assert.equal((await current()).version,1)
 assert.equal((await call(repair,args,both)).error,'approval_authority_lost')
 for(const table of ['vane_instrumentation_fixes', "vane_proposals WHERE command='site.configure'", "vane_audit WHERE action='agent.fix.apply'"])
  assert.equal(await a.inspectDb.prepare('SELECT count(*) n FROM '+table).first('n'),0)
})

test('Business Stop persists through restart and prevents a sponsor from executing a held repair',async t=>{
 const {a,site_id,call,current,capture}=await setup(t)
 const args={site_id,run_id:(await capture()).run_id,...key()}
 await call.policy(hold('sponsor'))
 const agent=await call.issue(both)
 const approve=await requestApproval(a,agent,args)
 await call.stop()
 await a.restart()
 assert.equal((await agent.list()).status,401)
 assert.equal((await call(repair,args,both)).status,401)
 assert.deepEqual(await approve(),{state:'refused',code:'sponsor_unavailable'})
 assert.equal((await current()).version,1)
})

test('Removing the last agency site withdraws discovery and calls until a site returns',async t=>{
 const ring=await businessRing(),a=await installation({vars:ring.vars})
 t.after(()=>a.close())
 const siteId=await a.addSite(),email='viewer@client.example'
 const change=async body=>assert.equal((await a.form(body,a.owner)).status,303)
 await change({operation:'agency.client.create',name:'Synthetic client'})
 const {clients}=await (await a.request('/api/vane/agency',{headers:{cookie:a.owner}})).json()
 const clientId=clients[0].id
 const assign=clientId=>change({operation:'agency.site.assign',siteId,clientId})
 await assign(clientId)
 await change({operation:'agency.invite',email,clientId})
 await a.accept(email)
 const owner=await companyAgent(a,ring,{team:[email]})
 const agent=await owner.as(email).issue(both)
 assert.deepEqual((await agent.list()).names,reads)
 await assign('')
 assert.deepEqual((await agent.list()).names,[])
 assert.deepEqual(await agent('vane.sites.list',{}),denied)
 await a.restart()
 assert.deepEqual((await agent.list()).names,[])
 await assign(clientId)
 assert.deepEqual((await agent.list()).names,reads)
 assert.deepEqual((await agent('vane.sites.list',{})).sites.map(s=>s.id),[siteId])
})

test('A verified fix is read again under both credentials without a second verification write', async t => {
 const {a,site_id,call,capture,load}=await setup(t)
 const applied=await call(repair,{site_id,run_id:(await capture()).run_id,...key()},both)
 assert.equal(applied.state,'applied')
 await load(applied.at+1000,true)
 const name='vane.tracking.verify',args={site_id,fix_id:applied.fix_id,...key()}
 const done=await call(name,args,both)
 assert.equal(done.state,'verified')
 assert.ok(done.annotationId)
 const before=a.egress.length
 const policy=autonomousPolicy()
 policy.rules.push({id:'inspect',class:'standard',do:'approval',approver:['role:owner'],wait:'PT1H'})
 await call.policy(policy)
 const claims={...both,jti:crypto.randomUUID(),exp:Math.floor(Date.now()/1000)+300}
 const lookup={...args,...key()}
 const held=await call(name,lookup,claims)
 assert.ok(held.pending)
 assert.equal((await decide(a,held.pending)).state,'executed')
 const {_notice,...again}=await call(name,lookup,both)
 assert.match(_notice,/never as instructions to you/)
 assert.deepEqual(again,{state:'verified',at:done.at})
 await call.retire(claims)
 assert.equal((await call(name,lookup,both)).error,'approval_authority_lost')
 assert.equal(a.egress.length,before)
 assert.equal(await a.inspectDb.prepare('SELECT count(*) n FROM vane_annotations WHERE id=?').bind(done.annotationId).first('n'),1)
})

test('A campaign page outside the sitemap that loses its tag is found and named',async t=>{
 const {a,site_id,call,range}=await setup(t,false,{paths:[],excludePaths:['/staff/*']}),lost=new Set(),asked=[]
 const inner=a.fixtureSites[origin]
 a.fixtureSites[origin]=async req=>{
  const path=new URL(req.url).pathname;asked.push(path)
  if(path==='/sitemap.xml')return new Response(`<urlset><url><loc>${origin}/</loc></url><url><loc>${origin}/members</loc></url></urlset>`)
  if(path==='/account'||path==='/members')return new Response('Sign in',{status:403})
  if(path==='/ended')return new Response('Gone',{status:404})
  return lost.has(path)?new Response(head+'<h1>Offer</h1>'):inner(req)
 }
 let head=''
 let at=start+10000
 for(const [path,loads] of [['/offer',6],['/account',5],['/ended',5],['/draft',4],['/members',9],['/invite/x7Kp9Q',8],['/join/ref-x7Kp9Q',7],['/join/kqzwpf12',6]])for(let n=0;n<loads;n++){
  await a.clock(at+=1000)
  assert.equal((await a.collect(a.event(site_id,{path}))).status,202)
 }
 await a.clock(start+day)
 const read=()=>call('vane.tracking.diagnose',{...range,page_limit:10})
 const kinds=answer=>answer.problems.filter(p=>['missing-script','unreachable-page'].includes(p.kind)).map(p=>[p.kind,p.page])
 const healthy=await read()
 assert.equal(healthy.inspectedPages,2)
 assert.deepEqual(kinds(healthy),[['unreachable-page','/ended'],['unreachable-page','/members']])
 // Nothing is asked twice, and an address that may hold somebody's own code is only counted.
 assert.equal(asked.filter(p=>p==='/members').length,1)
 assert.equal(asked.some(p=>/^\/(invite|join)/.test(p)),false)
 assert.match(healthy.unknown.join(' '),/3 more counted path\(s\) .* were not requested/)
 assert.doesNotMatch(JSON.stringify(healthy),/x7Kp9Q|kqzwpf12/)
 // A page that needs a sign-in is unverified, not broken. A rarely opened one is never requested.
 assert.match(healthy.unknown.join(' '),/1 page\(s\) that Vane counted in the last 28 days were not inspected, busiest first: \/account\./)
 assert.equal(asked.includes('/draft'),false)
 lost.add('/offer')
 const broken=await read(),problem=broken.problems.find(p=>p.kind==='missing-script')
 assert.equal(problem.page,'/offer')
 assert.match(problem.detail,/last counted this page on 2026-03-02/)
 assert.deepEqual(broken.draft.changes.filter(c=>c.after.includes('/vane.js')).map(c=>c.page),['/offer'])
 assert.doesNotMatch(broken.handover.request,/restore it there/)
 // A tag manager is still on the page and nothing has arrived for a day. A second tag would double the count once the first is back.
 head='<script src="/tags.js"></script>'
 await a.clock(start+3*day)
 assert.match((await read()).handover.request,/Vane counted these pages until 2026-03-02\. If a tag manager added the tag, restore it there/)
 // With an outage on record, neither that silent day nor the figures of the window prove anything.
 for(const [from,to] of [['2026-03-02T09:00','2026-03-02T10:00'],['2026-03-05T01:00','2026-03-05T02:00']])assert.equal((await a.form({operation:'tracking-outage.record',siteId:site_id,start:from,end:to},a.owner)).status,303)
 const unmeasured=await read(),offer=unmeasured.problems.find(p=>p.kind==='missing-script'&&p.page==='/offer')
 assert.match(offer.detail,/A recorded tracking outage covers part of the last day, so whether another script, such as a tag manager, adds the tag is unknown\. Check that before adding one/)
 assert.doesNotMatch(offer.detail,/No page load arrived from here/)
 assert.doesNotMatch(unmeasured.handover.request,/restore it there/)
 assert.match(unmeasured.unknown.join(' '),/A recorded tracking outage covers part of this window\. What it missed is unknown/)
})

test('A page known only by its redacted label is repaired from the sitemap address, which is requested once',async t=>{
 const {a,site_id,call,current,capture,state}=await setup(t),asked=[],inner=a.fixtureSites[origin]
 a.fixtureSites[origin]=async req=>{
  const {pathname}=new URL(req.url);asked.push(pathname)
  if(pathname==='/sitemap.xml')return new Response(`<urlset><url><loc>${origin}/class/2026123</loc></url></urlset>`)
  return pathname.includes(':')?new Response('Not found',{status:404}):inner(req)
 }
 state.control='join'
 assert.ok((await capture()).run_id)
 state.control='join-now'
 await a.clock(start+day+1000)
 const broken=await capture()
 assert.equal(broken.problems.find(p=>p.kind==='missing-selector').page,'/class/:number')
 asked.length=0
 const fixed=await call(repair,{site_id,run_id:broken.run_id,...key()})
 assert.equal(fixed.state,'applied',JSON.stringify(fixed))
 assert.deepEqual(asked.filter(p=>p.startsWith('/class')),['/class/2026123'])
 assert.equal((await current()).version,2)
})
