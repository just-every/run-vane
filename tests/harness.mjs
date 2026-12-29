import { localWorker } from './local-worker.mjs'
import { readFile, readdir } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { createRequire } from 'node:module'
import { randomBytes } from 'node:crypto'
import assert from 'node:assert/strict'
const require=createRequire(import.meta.url),{unstable_splitSqlQuery:split}=require('wrangler')
export async function installation({initialRoot='.',setup=true,vars:extra={},origin='http://127.0.0.1:8787',meter=false,afterAudit,movableTime=false,fixedTime=null}={}) {
 const build=async dist=>{
  const root=resolve(dist,'server'),config=JSON.parse(await readFile(join(root,'wrangler.json'),'utf8'))
  const paths=await readdir(root,{recursive:true})
  const entry=join(root,config.main)
  const modules=[entry,...paths.filter(p=>p.endsWith('.js')&&join(root,p)!==entry).map(p=>join(root,p))].map(path=>({type:'ESModule',path}))
  // A sign-in request is answered before its mail goes out. Here the answer waits for that mail, so that a test can read it.
  modules.unshift({type:'ESModule',path:join(root,'mail-sent.mjs'),contents:`
 import app from './index.js'; export * from './index.js';
 export default {...app,async fetch(request,env,ctx){
  if(!new URL(request.url).pathname.startsWith('/auth/'))return app.fetch(request,env,ctx)
  const work=[],response=await app.fetch(request,env,new Proxy(ctx,{get:(from,name)=>name==='waitUntil'?promise=>{work.push(promise);from.waitUntil(promise)}:typeof from[name]==='function'?from[name].bind(from):from[name]}))
  await Promise.allSettled(work)
  return response
 }};`})
  return {modules,modulesRoot:root,compatibilityDate:config.compatibility_date,compatibilityFlags:config.compatibility_flags,
    assets:{directory:resolve(dist,'client'),binding:'ASSETS',routerConfig:{has_user_worker:true,invoke_user_worker_ahead_of_assets:true}}}
 }
 const application={name:'app',...await build(resolve(initialRoot,'dist'))}
 const {modules,modulesRoot:root}=application
 // Optional observation of real D1 results for the hosting measurement; no data or answers are replaced.
 if(afterAudit)application.serviceBindings={AUDIT_OBSERVER:async()=>{await afterAudit();return new Response(null)}}
 if(meter||afterAudit)modules.unshift({type:'ESModule',path:join(root,'hosting-meter.mjs'),contents:`
 import app from './mail-sent.mjs'; export * from './index.js';
 let usage={requests:0,rowsRead:0,rowsWritten:0,elapsedMs:0};
 const record=result=>{usage.rowsRead+=result.meta?.rows_read??0;usage.rowsWritten+=result.meta?.rows_written??0;return result};
 export default {...app,async fetch(request,env,ctx){
  if(new URL(request.url).pathname==='/__test/hosting-usage'){const result={...usage};if(request.method==='POST')usage={requests:0,rowsRead:0,rowsWritten:0,elapsedMs:0};return Response.json(result)}
  const originals=new WeakMap(),wrap=(statement,sql)=>{const wrapped={
   bind:(...args)=>wrap(statement.bind(...args),sql),
   all:async(...args)=>record(await statement.all(...args)),run:async(...args)=>{
    const result=record(await statement.run(...args))
    // Synchronize with the network edge only after D1 persisted the audit.
    if(env.AUDIT_OBSERVER&&sql.startsWith('INSERT INTO agent_door_audit(')&&sql.includes('ON CONFLICT(id)'))
     await env.AUDIT_OBSERVER.fetch('https://audit.invalid/')
    return result
   },
   first:async column=>{const result=record(await statement.all()),row=result.results[0];return row?(column===undefined?row:row[column]):null},
   raw:(...args)=>statement.raw(...args)
  };originals.set(wrapped,statement);return wrapped};
  const db={prepare:sql=>wrap(env.DB.prepare(sql),sql),batch:async statements=>(await env.DB.batch(statements.map(s=>originals.get(s)??s))).map(record)};
  const start=performance.now();usage.requests++;try{return await app.fetch(request,{...env,DB:db},ctx)}finally{usage.elapsedMs+=performance.now()-start}
 }};`})
 // The agent door keeps real time, not the product's dev clock. A test that needs days to pass moves Date in the whole
 // built Worker, and in its own process, so that nobody waits. Imports run in order: Date moves before the app loads.
 // An archive stamps its export with Date.now(). Fix the Worker's wall time too for a dated restore fixture.
 if(movableTime||fixedTime!==null)modules.unshift({type:'ESModule',path:join(root,'test-time.mjs'),contents:`
 import './test-date.mjs'; import app from './mail-sent.mjs'; export * from './index.js';
 export default {...app,async fetch(request,env,ctx){
  if(new URL(request.url).pathname==='/__test/ahead'){globalThis.__ahead=(await request.json()).ahead;return new Response(null)}
  return app.fetch(request,env,ctx)
 }};`},{type:'ESModule',path:join(root,'test-date.mjs'),contents:`
 const Real=Date,fixedTime=${JSON.stringify(fixedTime)};globalThis.__ahead=0;
 globalThis.Date=class extends Real{constructor(...args){super(...(args.length?args:[Date.now()]))}static now(){return (fixedTime??Real.now())+globalThis.__ahead}};`})
 const vars={AUTH_LOCAL:'true',AUTH_ORIGIN:origin,OWNER_EMAIL:'owner@example.test',SESSION_SECRET:randomBytes(32).toString('hex'),SETUP_TOKEN:randomBytes(32).toString('hex'),RER_DEV_KEY:randomBytes(32).toString('hex'),MAIL_PROVIDER:'resend',MAIL_API_KEY:'test-only-network-edge',MAIL_FROM:'auth@localhost.test',...extra}
 const sentMail=[],egress=[],fixtureSites={}
 // The ingress passes the request's cf fields (bot score, ASN, as Cloudflare's edge sets them) through to the app.
 // Every outbound request from the Worker is recorded; only the fake mail edge and fixture websites answer.
 const mailEdge=async request=>{egress.push(request.url);const site=fixtureSites[new URL(request.url).origin];if(site)return site(request);if(new URL(request.url).hostname!=='api.resend.com')throw new Error('Unexpected test egress');sentMail.push(await request.json());return Response.json({id:crypto.randomUUID()})}
 Object.assign(application,{outboundService:mailEdge,bindings:vars,d1Databases:{DB:'test-vane'}})
 // Reload only the built application. Keep D1, bindings, network boundary and native sessions.
 const edge={isolated:false}
 const restart=async({installationId,sessionSecret}={})=>{
  if(sessionSecret)vars.SESSION_SECRET=sessionSecret
  if(installationId)vars.RER_OWNER_CLAIM_INSTALLATION_ID=installationId
  await worker.restart()
  db=await mf.getD1Database('DB','app')
  if(ahead)await sendAhead()
 }
 let ahead=0
 const realNow=Date.now
 const sendAhead=async()=>assert.equal((await mf.dispatchFetch(origin+'/__test/ahead',{method:'POST',headers:{'x-original-url':origin+'/__test/ahead'},body:JSON.stringify({ahead})})).status,200)
 // Forward only, with movableTime: the database's own clock stays behind, and the door takes the later of the two.
 const later=async ms=>{
  assert.ok(movableTime&&ms>0)
  ahead+=ms
  Date.now=()=>realNow()+ahead
  await sendAhead()
 }
 const switchBuild=async (dist,{isolated=false}={})=>{
  edge.isolated=isolated
  Object.assign(application,await build(dist))
  await restart()
 }
 const worker=localWorker({host:'127.0.0.1',port:0,cf:false,workers:[{name:'ingress',modules:true,bindings:edge,script:`export default {fetch(request,env){const url=new URL(request.headers.get('x-original-url')),headers=new Headers(request.headers);if(env.isolated&&(request.method!=='GET'||url.pathname!=='/api/vane/sites'))return new Response(null,{status:503});
 headers.delete('x-original-url');headers.set('host',url.host);if(headers.has('x-original-navigation')){headers.delete('x-original-navigation');headers.set('sec-fetch-mode','navigate');headers.set('sec-fetch-dest','document')}return env.APP.fetch(new Request(url,{method:request.method,headers,redirect:'manual',cf:request.cf,...(!['GET','HEAD'].includes(request.method)?{body:request.body}:{})}))}}`,serviceBindings:{APP:'app'}},application]}),mf=worker.mf
 let db
 try {
 await worker.ready()
 db=await worker.step('opening the D1 database',()=>mf.getD1Database('DB','app'))
 // One batch per migration file, as D1 applies a file: a statement per round trip took minutes on a busy computer.
 const directory=resolve(initialRoot,'migrations/core')
 const files=(await readdir(directory)).filter(p=>p.endsWith('.sql')).sort()
 for(const [n,file] of files.entries()){const statements=split(await readFile(join(directory,file),'utf8'));if(statements.length)await worker.step(`applying migrations/core/${file} (${n+1} of ${files.length})`,()=>db.batch(statements.map(sql=>db.prepare(sql))))}
 // Workerd reads its CF blob header as UTF-8. Keep the fixture wire ASCII so
 // Node's Latin-1 HTTP headers cannot corrupt non-ASCII platform place names.
 const request=(path,options={})=>{const {cf,...init}=options;return mf.dispatchFetch(origin+path,{redirect:'manual',...init,headers:{'x-original-url':origin+path,...options.headers,...(cf===undefined?{}:{'MF-CF-Blob':JSON.stringify(cf).replace(/[^\x00-\x7f]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'))})}})}
 const post=(path,body,cookie='',extra={})=>request(path,{method:'POST',headers:{origin,'content-type':'application/json',cookie,...extra},body:JSON.stringify(body)})
 const form=(body,cookie)=>request('/app/action',{method:'POST',headers:{origin,'content-type':'application/x-www-form-urlencoded',cookie},body:new URLSearchParams(body).toString()})
 const bootstrap=await worker.step('signing in the owner (/auth/bootstrap)',()=>post('/auth/bootstrap',{token:vars.SETUP_TOKEN,displayName:'Site owner'}))
 assert.equal(bootstrap.status,303,await bootstrap.clone().text())
 const cookieOf=response=>response.headers.getSetCookie().map(line=>line.split(';')[0]).join('; ')
 let owner=cookieOf(bootstrap)
 // A sign-in lasts thirty days.
 const signIn=async()=>{
  assert.equal((await post('/auth/magic-link',{email:vars.OWNER_EMAIL})).status,202)
  owner=await accept(vars.OWNER_EMAIL)
 }
 if(setup)await worker.step('finishing first-run setup (/setup)',()=>request('/setup',{method:'POST',headers:{origin,'content-type':'application/x-www-form-urlencoded',cookie:owner},body:'confirm=yes'}))
 worker.done()
 async function invite(email,role) {
  const response=await post('/auth/invite',{email,role,displayName:role},owner);assert.equal(response.status,202,await response.text())
  return accept(email)
 }
 // Follows the newest emailed sign-in or invitation link for an address and returns the session cookie.
 async function accept(email) {
  const message=sentMail.findLast(message=>JSON.stringify(message.to).includes(email))
  const link=(message?.html??'').match(/href="([^"]*\/auth\/confirm\?token=[^"]+)"/)?.[1]
  if(link){const token=new URL(link.replaceAll('&amp;','&'),origin).searchParams.get('token');const confirmed=await post('/auth/confirm',{token});assert.equal(confirmed.status,303);return cookieOf(confirmed)}
  throw new Error('Invitation not found in local outbox')
 }
 async function addSite(overrides={}) {
  const input={name:'Fern Studio',origin:'https://fern.example',paths:['/','/thanks'],goals:{signup:'/thanks'},consent:'not-required',sampleRate:100,retentionDays:90,...overrides}
  const proposed=await post('/api/vane/commands',{command:'site.create',input},owner);assert.equal(proposed.status,201,await proposed.clone().text());const p=await proposed.json()
  const approval=await form({operation:'proposal.approve',id:p.id},owner);assert.equal(approval.status,303,await approval.clone().text());return p.payload.siteId
 }
 const event=(siteId,extra={})=>({siteId,id:crypto.randomUUID(),path:'/',source:'search.example',campaign:'launch',consent:'not-required',...extra})
 const collect=(value,siteOrigin='https://fern.example')=>post('/api/vane/collect',value,'',{origin:siteOrigin})
 // Absence checks inspect every row of every table. Batch the reads to keep
 // the number of D1 requests down and bound the size of each response.
 const dump = async () => {
  const { results: tables } = await db.prepare("SELECT name FROM sqlite_master WHERE (type='table' OR (type='view' AND name='vane_events')) AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'").all()
  const result = {}
  const batchSize = 20
  for (let start = 0; start < tables.length; start += batchSize) {
   const group = tables.slice(start, start + batchSize)
   const rows = await db.batch(group.map(({ name }) => db.prepare(`SELECT * FROM "${name}"`)))
   for (const [index, { name }] of group.entries()) result[name] = rows[index].results
  }
  for (const record of result.vane_events ?? []) delete record._raw_id
  return result
 }
 const scheduled=async()=>(await mf.getWorker('app')).scheduled({cron:'*/5 * * * *'})
 // The product clock, moved through the local dev-key door so tests can prove gaps of minutes without waiting.
 const clock=async at=>{const r=await request('/__dev/clock',{method:'POST',headers:{'x-rer-dev-key':vars.RER_DEV_KEY,'content-type':'application/json'},body:JSON.stringify({at})});assert.equal(r.status,200,await r.clone().text())}
 const archive=async()=>{const r=await request('/api/vane/export',{headers:{cookie:owner}});assert.equal(r.status,200);return r.json()}
 const cleanup = []
 let closing
 const close = () => closing ??= (async () => {
  try {
   const results = await Promise.allSettled(cleanup.map(async run => run()))
   const failure = results.find(result => result.status === 'rejected')
   if (failure) throw failure.reason
  } finally {
   Date.now=realNow
   await mf.dispose()
  }
 })()
 return {restart,switchBuild,get inspectDb(){return db},dump,scheduled,clock,origin,cookieOf,request,post,form,get owner(){return owner},signIn,later,invite,accept,sentMail,egress,fixtureSites,addSite,event,collect,archive,beforeClose:run=>cleanup.push(run),close}
 } catch(error) {throw await worker.failure(error)}
}
