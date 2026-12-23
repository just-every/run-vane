import test from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'
import { installation } from './harness.mjs'

// Published call specifications, not an inferred Fathom export schema:
// https://usefathom.com/docs/script/script-advanced
// https://plausible.io/docs/script-extensions
// https://plausible.io/docs/custom-props/for-pageviews
// https://plausible.io/docs/file-downloads-tracking
const eventually=async check=>{let error;for(let i=0;i<80;i++){try{return await check()}catch(e){error=e;await new Promise(r=>setTimeout(r,50))}}throw error}

const cutover=async(t,a,id,scripts)=>{
 const browser=await chromium.launch({headless:true,args:['--use-mock-keychain','--password-store=basic']});t.after(()=>browser.close())
 const context=await browser.newContext({userAgent:'Mozilla/5.0 (Macintosh; Intel Mac OS X) AppleWebKit/537.36 (KHTML, like Gecko) Safari/537.36'}),page=await context.newPage()
 await context.route('**/*',async route=>{
  const request=route.request(),url=new URL(request.url())
  if(url.origin==='https://cutover.example')return route.fulfill({contentType:'text/html',body:`<!doctype html><title>Switch</title>${scripts}<script defer data-site="${id}" src="${a.origin}/vane.js"></script><h1>Switch</h1>`})
  if(url.origin!==a.origin)return route.abort()
  const r=await a.request(url.pathname+url.search,{method:request.method(),headers:request.headers(),body:['GET','HEAD'].includes(request.method())?undefined:request.postDataBuffer()??undefined});return route.fulfill({status:r.status,headers:Object.fromEntries(r.headers),body:Buffer.from(await r.arrayBuffer())})
 })
 await page.goto('https://cutover.example/');await page.waitForFunction(()=>window.plausible?.vane===true)
 return {page,summary:async()=>(await a.request('/api/vane/summary?siteId='+id+'&from=2026-10-01&to=2026-10-02',{headers:{cookie:a.owner}})).json()}
}

test('IMPORT-008 init properties and extension replacement precede collection; queued and live Fathom cents, routing options and privacy use native doors',async t=>{
 const a=await installation();t.after(()=>a.close());await a.clock(Date.parse('2026-10-01T12:00:00Z'))
 const id=await a.addSite({origin:'https://cutover.example',paths:[],goals:{},incumbentCompatibility:true}),owner={headers:{cookie:a.owner}}
 const browser=await chromium.launch({headless:true,args:['--use-mock-keychain','--password-store=basic']});t.after(()=>browser.close())
 const context=await browser.newContext({userAgent:'Mozilla/5.0 (Macintosh; Intel Mac OS X) AppleWebKit/537.36 (KHTML, like Gecko) Safari/537.36'}),page=await context.newPage(),responses=[];let mode='object'
 const options=()=>mode==='manual'?"{autoCapturePageviews:false,hashBasedRouting:true}":mode==='function'?"{customProperties:eventName=>({author:eventName==='pageview'?'lee':'sam'}),hashBasedRouting:true}":"{customProperties:{author:'jo'},fileDownloads:{fileExtensions:['dwg']},outboundLinks:true,formSubmissions:true}"
 await context.route('**/*',async route=>{
  const request=route.request(),url=new URL(request.url())
  if(url.origin==='https://cutover.example')return route.fulfill({contentType:'text/html',body:`<!doctype html><title>Design studio</title><script>window.plausible=function(){(plausible.q=plausible.q||[]).push(arguments)};plausible.init=o=>plausible.o=o;plausible.init(${options()});</script><script defer event-category="design" data-site="${id}" src="${a.origin}/vane.js"></script><h1>Design plans</h1><a href="/plan.dwg" onclick="event.preventDefault()">Drawing</a><a href="/plan.pdf" onclick="event.preventDefault()">PDF</a><a href="https://other.example/" onclick="event.preventDefault()">Partner</a><form id="contact" onsubmit="event.preventDefault()"><button>Contact</button></form>`})
  if(url.origin!==a.origin)return route.abort()
  const r=await a.request(url.pathname+url.search,{method:request.method(),headers:request.headers(),body:['GET','HEAD'].includes(request.method())?undefined:request.postDataBuffer()??undefined});responses.push([url.pathname,r.status]);return route.fulfill({status:r.status,headers:Object.fromEntries(r.headers),body:Buffer.from(await r.arrayBuffer())})
 })
 const summary=async()=>(await a.request('/api/vane/summary?siteId='+id+'&from=2026-10-01&to=2026-10-02',owner)).json()
 await page.goto('https://cutover.example/plans');await page.waitForFunction(()=>window.plausible?.vane===true)
 await eventually(async()=>{const r=await summary();assert.ok(r.pageProps.some(p=>p.key==='author'&&p.value==='jo'));assert.ok(r.pageProps.some(p=>p.key==='category'&&p.value==='design'))})
 await page.getByRole('link',{name:'Drawing',exact:true}).click();await page.getByRole('link',{name:'PDF',exact:true}).click();await page.getByRole('link',{name:'Partner',exact:true}).click();await page.getByRole('button',{name:'Contact',exact:true}).click()
 await page.evaluate(async()=>{await fathom.trackEvent('Purchase',{_value:4999});await plausible('Invalid',{props:{email:'person@example.com'}})})
 await eventually(async()=>{const r=await summary();assert.equal(r.revenue.total,49.99);assert.deepEqual(r.automaticEvents.map(e=>[e.kind,e.label]),[['download','https://cutover.example/plan.dwg'],['form','contact'],['outbound','https://other.example/']]);assert.equal(r.customEvents.some(e=>e.name==='Invalid'),false);assert.ok(responses.some(([path,status])=>path==='/api/vane/custom'&&status===400))})
 // Per-event functions run on subsequent navigation and custom calls, not once at initialization.
 mode='function';await page.goto('https://cutover.example/blog#/first');await page.waitForFunction(()=>window.plausible?.vane===true)
 await page.evaluate(async()=>{await plausible('Signup');history.pushState({},'', '#/second')})
 await eventually(async()=>{const r=await summary();assert.ok(r.topPages.some(p=>p.path==='/blog/second'));assert.ok(r.pageProps.some(p=>p.key==='author'&&p.value==='lee'));assert.ok(r.eventProps.some(p=>p.key==='author'&&p.value==='sam'))})
 mode='manual';await page.goto('https://cutover.example/manual#/one');await page.waitForFunction(()=>window.plausible?.vane===true)
 const before=(await summary()).pageviews;await page.evaluate(()=>fathom.trackPageview());await eventually(async()=>assert.equal((await summary()).pageviews,before+1))
 await page.evaluate(()=>history.pushState({},'','#/two'));assert.equal((await summary()).pageviews,before+1)
 await page.evaluate(()=>fathom.trackPageview());await eventually(async()=>assert.ok((await summary()).topPages.some(p=>p.path==='/manual/two')))
})

test('IMPORT-009 goals keep counting when their Plausible properties are named and typed as Plausible allows, and tagged revenue arrives',async t=>{
 const a=await installation();t.after(()=>a.close());await a.clock(Date.parse('2026-10-01T12:00:00Z'))
 const id=await a.addSite({origin:'https://cutover.example',paths:[],goals:{},currency:'EUR',incumbentCompatibility:true}),{page,summary}=await cutover(t,a,id,'')
 await page.evaluate(async()=>{
  await plausible('Signup',{props:{plan:'team',billingCycle:'yearly',trial:true,referral:null}})
  await plausible('Demo Request',{props:{'Team Size':'1-5',brief:'x'.repeat(400)}})
  await plausible('Invalid',{props:{Note:'person@example.com '+'x'.repeat(400)}})
  document.body.insertAdjacentHTML('beforeend','<button class="plausible-event-name=Purchase plausible-revenue-amount=10.29 plausible-revenue-currency=EUR">Buy</button>')
 })
 await page.getByRole('button',{name:'Buy',exact:true}).click()
 await eventually(async()=>{const r=await summary();assert.deepEqual(r.customEvents.map(e=>e.name).sort(),['Demo Request','Purchase','Signup']);assert.equal(r.revenue.total,10.29)
  assert.deepEqual(r.eventProps.map(p=>p.key+'='+p.value).sort(),['billingcycle=yearly','plan=team','team_size=1-5','trial=true']);assert.deepEqual(r.exclusions,[{reason:'refused-event',count:1}],'a refused goal is counted, not silent')})
 // Whoever leaves takes properties and money along.
 const zip=Buffer.from(await(await a.request('/api/vane/site-zip?siteId='+id,{headers:{cookie:a.owner}})).arrayBuffer()).toString()
 for(const line of ['2026-10-01,team_size,1-5,1,1','2026-10-01,Purchase,/,,EUR,1,10.29'])assert.ok(zip.replaceAll('"','').includes(line),line)
})

// The two moments of Plausible's published script that matter here: it replays window.plausible.q, then takes window.plausible.
// https://github.com/plausible/analytics/blob/master/tracker/src/plausible.js
const incumbentScript="const track=(name,options)=>{(window.heard=window.heard||[]).push(name);if(options&&options.callback)options.callback()};for(const args of (window.plausible&&window.plausible.q)||[])track(...args);window.plausible=track;window.plausible.l=true;"
test('CONV-002 a signup called before the script loads counts once, on the automatic first view',async t=>{
 const a=await installation();t.after(()=>a.close());await a.clock(Date.parse('2026-10-01T12:00:00Z'))
 const id=await a.addSite({origin:'https://cutover.example',paths:[],goals:{},incumbentCompatibility:true})
 const {page,summary}=await cutover(t,a,id,"<script>window.vane=function(){(vane.q=vane.q||[]).push(arguments)};vane('Signup',{props:{plan:'team'}});vane('Welcome')</script>")
 await page.evaluate(()=>vane('Later'))
 await eventually(async()=>{const r=await summary();assert.deepEqual(r.customEvents.map(e=>[e.name,e.events]).sort(),[['Later',1],['Signup',1],['Welcome',1]]);assert.deepEqual(r.eventProps.map(p=>p.key+'='+p.value),['plan=team']);assert.equal(r.pageviews,1)})
})

test('IMPORT-009 while both scripts are on the page every goal reaches both products once, whichever loads first',async t=>{
 // An older published script does not mark itself with .l, and a stub nobody has called yet has no queue.
 const unmarked=incumbentScript.replace('window.plausible.l=true;',''),stub='window.plausible=window.plausible||function(){(window.plausible.q=window.plausible.q||[]).push(arguments)};'
 for(const first of ['Plausible','an older Plausible','a stub','Vane']){
  const a=await installation();t.after(()=>a.close());await a.clock(Date.parse('2026-10-01T12:00:00Z'))
  const id=await a.addSite({origin:'https://cutover.example',paths:[],goals:{},incumbentCompatibility:true})
  const {page,summary}=await cutover(t,a,id,first==='Vane'?'':`<script>${first==='Plausible'?incumbentScript:first==='a stub'?stub:unmarked}</script>`)
  await page.evaluate(()=>{window.done=0;return plausible('Signup',{callback:()=>{window.done++}})})
  if(first==='Vane'||first==='a stub')await page.evaluate(source=>{const s=document.createElement('script');s.textContent=`{${source}}`;document.head.append(s)},incumbentScript)
  await page.evaluate(()=>plausible('Upgrade'))
  await eventually(async()=>assert.deepEqual((await summary()).customEvents.map(e=>[e.name,e.events]).sort(),[['Signup',1],['Upgrade',1]],first))
  await eventually(async()=>assert.deepEqual(await page.evaluate(()=>[window.heard,window.done]),[['Signup','Upgrade'],1],first))
 }
})
