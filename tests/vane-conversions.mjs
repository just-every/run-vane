import test from 'node:test'
import { businessRing, companyAgent } from './agent-door/business.mjs'
import { mkdir } from 'node:fs/promises'
import { assert, readFile, createHash, createHmac, crc32, createRequire, installation, appsScript, fixture, unlinked, withApp, DESKTOP_CHROME, browse, movein } from './vane-helpers.mjs'

test('CONV-005 the funnel product → cart → checkout → purchase counts entrants, conversion, drop-off and median time per step against the compared day, the hostname filter recomputes it, and a drop-off opens the journeys',async t=>{
 const a=await withApp(t),owner={headers:{cookie:a.owner}},id=await a.addSite({paths:[],origins:['https://shop.fern.example'],goals:{purchase:'/thanks'},funnels:'checkout=/product/* > /cart > /checkout > goal:purchase'})
 assert.equal((await a.post('/api/vane/commands',{command:'site.configure',input:{siteId:id,name:'Fern Studio',origin:'https://fern.example',paths:[],goals:{purchase:'/thanks'},consent:'not-required',funnels:'short=/cart'}},a.owner)).status,400,'a funnel has 2 to 8 steps')
 const visit=async(n,start,steps,origin='https://fern.example')=>{let at=Date.parse(start);for(const [path,after] of steps){at+=after*1000;await a.clock(at);assert.equal((await a.post('/api/vane/collect',a.event(id,{path,source:undefined,campaign:undefined}),'',{origin,'cf-connecting-ip':'203.0.113.'+n,'user-agent':'Synthetic Browser 5'})).status,202)}}
 const d='2026-03-03T10:00:00Z'
 await visit(1,d,[['/product/a',0],['/cart',30],['/checkout',90],['/thanks',60]]);await visit(2,d,[['/product/b',0],['/cart',40],['/checkout',30],['/thanks',120]])
 await visit(3,d,[['/product/a',0],['/cart',50],['/checkout',60]]);await visit(4,d,[['/product/a',0],['/cart',60]]);await visit(5,d,[['/product/c',0]])
 await visit(6,d,[['/cart',0],['/product/a',30]]);await visit(7,d,[['/product/a',0],['/cart',20]],'https://shop.fern.example');await visit(8,'2026-03-02T10:00:00Z',[['/product/a',0],['/cart',45]])
 const funnel=async extra=>(await (await a.request(`/api/vane/summary?siteId=${id}&from=2026-03-03&to=2026-03-04${extra??''}`,owner)).json()).funnels[0]
 const f=await funnel();assert.equal(f.entrants,7)
 assert.deepEqual(f.steps.map(s=>[s.label,s.visits,s.conversionRate,s.stepRate,s.dropOff,s.medianSeconds,s.previous]),[['/product/*',7,100,null,2,null,1],['/cart',5,71.4,71.4,2,40,1],['/checkout',3,42.9,60,1,60,0],['goal:purchase',2,28.6,66.7,null,90,0]])
 const shop=await funnel('&host=shop.fern.example');assert.deepEqual(shop.steps.map(s=>s.visits),[1,1,0,0],'the hostname filter recomputes the funnel')
 const html=await (await a.request(`/app/sites/${id}?section=report&from=2026-03-03&to=2026-03-04`,owner)).text()
 assert.ok(html.includes('<caption>checkout: 7 visits entered</caption>')&&html.includes('<th scope="row">2. /cart</th><td class="vane-number">5</td><td class="vane-number">71.4%</td><td class="vane-number">71.4%</td>'))
 const link=html.match(/<a href="([^"]+)" aria-label="Journeys onward from \/cart">2<\/a>/)[1].replaceAll('&amp;','&');assert.match(link,/journey=%2Fcart/)
 assert.ok((await (await a.request(`/app/sites/${id}${link}`,owner)).text()).includes('passed through /cart'),'the drop-off opens the journeys through /cart')
})
test('CONV-005 a manager compares ordered signup steps and goal visits by entry device', async t => {
 const ring = await businessRing(), a = await installation({vars:ring.vars})
 t.after(() => a.close())
 await a.clock(Date.parse('2026-03-01T12:00Z'))
 const steps = ['/start','/details','/review','goal:signup']
 const site_id = await a.addSite({paths:[], goals:{}, timeZone:'America/New_York', consentedVisitors:true,
  excludeIps:'198.51.100.0/24', customGoals:{signup:{event:'Signup', revenue:false, currency:'USD'}},
  funnels:[{name:'join', steps}]})
 const origin = 'https://fern.example', mobile = 'Mozilla/5.0 (iPhone) Mobile/15E148 Safari/604.1'
 const grant = () => ({id:crypto.randomUUID(), createdAt:Date.parse('2026-03-02T10:00Z')})
 const first = grant(), returning = grant()
 let time = Date.parse('2026-03-02T12:00Z')
 const collect = (event, agent, ip) => a.post('/api/vane/collect',event,'',{origin,'user-agent':agent,'cf-connecting-ip':ip})
 const sendSteps = async (n, agent, paths, consented, campaign='none') => {
  const consent = consented ? 'granted' : 'not-required'
  let page
  for (const path of paths) {
   await a.clock(time += 10000)
   if (path === 'signup') {
    const signup = {id:crypto.randomUUID(),siteId:site_id,page,name:'Signup',consent}
    const send = () => a.post('/api/vane/custom',signup,'',{origin})
    assert.equal((await send()).status,202)
    assert.equal((await send()).status,200)
   } else {
    const event = a.event(site_id,{path,consent,consented,campaign,source:'direct'})
    assert.equal((await collect(event,agent,'203.0.113.'+n)).status,202)
    page = event.id
   }
  }
 }
 const complete = ['/start','/details','/review','signup']
 // The first visit switches device and campaign before step one. Two actions, one completion.
 await sendSteps(1,mobile,['/offer'],first,'winter')
 await sendSteps(1,DESKTOP_CHROME,[...complete,'signup'],first)
 await sendSteps(2,mobile,['/start','/details','signup','/review'])
 for (let n=3;n<=7;n++) await sendSteps(n,mobile,['/start'])
 for (let n=9;n<=11;n++) await sendSteps(n,DESKTOP_CHROME,complete)
 await sendSteps(12,DESKTOP_CHROME,['/start','/details'],undefined,'winter')
 await sendSteps(13,DESKTOP_CHROME,['/start'])
 assert.equal((await collect(a.event(site_id,{path:'/start'}),mobile,'198.51.100.7')).status,403)
 // Local midnight splits two visits only seconds apart. Only the linked series can finish.
 time = Date.parse('2026-03-03T04:59:45Z')
 await sendSteps(8,mobile,['/start'],returning)
 await sendSteps(8,DESKTOP_CHROME,complete.slice(1),returning)
 await a.clock(Date.parse('2026-03-04T12:00Z'))
 await movein(a,site_id,{data:[{...fixture.data[0],urlPath:'/start',createdAt:'2026-03-01T12:00:00Z'}],count:1,page:1,pageSize:1})

 const range = {site_id,from:'2026-03-01',to:'2026-03-04'}
 const summary = async (filter='') => (await a.request(`/api/vane/summary?siteId=${site_id}&from=${range.from}&to=${range.to}&filter=${filter}`,{headers:{cookie:a.owner}})).json()
 const all = await summary()
 assert.deepEqual([all.unknownCoverage,all.exclusions],[1,[{reason:'excluded-ip',count:1}]])
 const call = await companyAgent(a,ring)
 const query = args => call('vane.stats.query',{...range,...args})
 const funnel = {dimension:'funnel',steps}, goal = {goal:'signup',unit:'visits'}
 const counts = f => f.steps.map(s => s.count)
 const cases = [
  {device:'mobile', ordered:[8,2,2,1], converted:2, visits:8, rate:0.25},
  {device:'desktop', ordered:[5,4,3,3], converted:4, visits:6, rate:0.6667},
 ]
 assert.deepEqual((await query(funnel)).funnels.map(counts),[[13,6,5,4],[2,2,2,2]])
 for (const {device,ordered,converted,visits,rate} of cases) {
  const filters = ['device:is:'+device], report = await summary(filters[0])
  const flow = await query({...funnel,filters}), outcome = await query({...goal,filters})
  assert.deepEqual(flow.filters,filters)
  assert.deepEqual(flow.funnels.map(f => f.unit),['visits','consented_visitors'])
  assert.deepEqual(report.funnels[0].steps.map(s => s.visits),ordered)
  assert.deepEqual(counts(flow.funnels[0]),ordered)
  assert.deepEqual(counts(flow.funnels[1]),device === 'mobile' ? [2,2,2,2] : [0,0,0,0])
  assert.deepEqual([report.converters,report.visits],[converted,visits])
  assert.deepEqual([outcome.filters,outcome.numerator,outcome.denominator,outcome.rate],[filters,converted,visits,rate])
  assert.equal(outcome.status,'partial')
  assert.deepEqual(outcome.reasons.map(r => r.code),['rule_started','collection_started'])
 }
 const filters = ['device:is_not:desktop','utm_campaign:is:winter']
 const events = await query({goal:'signup',filters,dimension:'consentedAttribution'})
 assert.deepEqual([events.value,events.denominator,events.attribution.attributed_visits],[2,1,1])
 assert.deepEqual(counts((await query({...funnel,filters})).funnels[0]),[1,1,1,1])
 const empty = await query({...goal,filters:['device:is:tablet']})
 assert.deepEqual([empty.value,empty.denominator,empty.rate],[0,0,null])
 assert.equal((await query({...goal,filters:['device:is:phone']})).error,'filter')
 assert.equal((await query({...funnel,filters:['device:contains:mob']})).error,'filter')
 assert.equal((await query({...goal,dimension:'device',filters})).error,'dimension')
 assert.equal((await query({...funnel,unit:'visits',filters})).error,'funnels')

 // Reopen the saved funnel on a fresh Worker using the public archive and restore doors.
 const archive = await a.archive()
 await a.close()
 const b = await installation({vars:ring.vars})
 t.after(() => b.close())
 await b.clock(Date.parse('2026-03-04T13:00Z'))
 assert.equal((await b.post('/api/vane/restore',{archive},b.owner)).status,200)
 const reopened = await companyAgent(b,ring)
 for (const {device,ordered,converted,visits,rate} of cases) {
  const args = {...range,filters:['device:is:'+device]}
  const saved = await reopened('vane.stats.query',{...args,dimension:'funnel'})
  const outcome = await reopened('vane.stats.query',{...args,...goal})
  assert.deepEqual(saved.funnels.map(counts),[ordered])
  assert.deepEqual([outcome.numerator,outcome.denominator,outcome.rate],[converted,visits,rate])
 }
})

test('PERF-001 in a browser a page whose hero image arrives 3 seconds late reports an LCP p75 above 2.5 s on that page only, per page and device class, with no identifier in the report',async t=>{
 const a=await withApp(t),owner={headers:{cookie:a.owner}},id=await a.addSite({paths:[]}),{deflateSync,crc32}=await import('node:zlib'),{randomBytes}=await import('node:crypto')
 // A 160×120 noise PNG: high entropy, so Chrome counts it as a contentful image.
 const chunk=(type,data)=>{const head=Buffer.alloc(8);head.writeUInt32BE(data.length);head.write(type,4);const crc=Buffer.alloc(4);crc.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type),data])));return Buffer.concat([head,data,crc])},ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(160);ihdr.writeUInt32BE(120,4);ihdr[8]=8;ihdr[9]=2
 const png=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',ihdr),chunk('IDAT',deflateSync(Buffer.concat(Array.from({length:120},()=>Buffer.concat([Buffer.from([0]),randomBytes(480)]))))),chunk('IEND',Buffer.alloc(0))])
 const script=`<script src="${a.origin}/vane.js" data-site="${id}"></script>`
 const {context}=await browse(t,a,{'https://fern.example/slow':`<!doctype html><title>Slow</title><img src="https://fern.example/hero.png" width="640" height="480" alt="">${script}`,'https://fern.example/fast':`<!doctype html><title>Fast</title><h1>Fast page</h1><p>Plain text renders at once.</p>${script}`})
 await context.route('https://fern.example/hero.png',async route=>{await new Promise(resolve=>setTimeout(resolve,3000));await route.fulfill({contentType:'image/png',body:png})})
 const tab=await context.newPage(),hide=()=>tab.evaluate(()=>{Object.defineProperty(document,'visibilityState',{value:'hidden',configurable:true});document.dispatchEvent(new Event('visibilitychange'))})
 const measure=async path=>{const collected=tab.waitForResponse(r=>new URL(r.url()).pathname==='/api/vane/collect');await tab.goto('https://fern.example'+path,{waitUntil:'load'});assert.equal((await collected).status(),202);await tab.waitForTimeout(300);const sent=tab.waitForRequest(r=>new URL(r.url()).pathname==='/api/vane/perf');await hide();const request=await sent;assert.equal((await request.response()).status(),202);return JSON.parse(request.postData())}
 const slow=await measure('/slow'),fast=await measure('/fast')
 for(const body of [slow,fast])assert.ok(Object.keys(body).every(k=>['siteId','id','lcp','inp','cls','load'].includes(k)),'only the IDs and figures are sent')
 assert.ok(slow.lcp>2500&&slow.load>2500,`slow page LCP ${slow.lcp} ms`);assert.ok(fast.lcp<2500,`fast page LCP ${fast.lcp} ms`)
 const summary=await (await a.request('/api/vane/summary?siteId='+id,owner)).json(),pages=Object.fromEntries(summary.perf.pages.map(r=>[r.label,r]))
 assert.ok(pages['/slow'].lcp>2500&&pages['/fast'].lcp<2500,'LCP p75 is above 2.5 s on the slow page only');assert.deepEqual(summary.perf.devices.map(r=>[r.label,r.measured,r.lcp]),[['desktop',2,pages['/slow'].lcp]],'with two loads, nearest-rank p75 is the slower one')
 const html=unlinked(await (await a.request(`/app/sites/${id}?section=report`,owner)).text());assert.ok(html.includes(`<th scope="row">/slow</th><td class="vane-number">1</td><td class="vane-number" data-lcp="${pages['/slow'].lcp}">${(pages['/slow'].lcp/1000).toFixed(1)} s</td>`))
 assert.equal((await a.post('/api/vane/perf',{siteId:id,id:slow.id,lcp:100,url:'https://fern.example/slow'},'',{origin:'https://fern.example'})).status,400,'a report carries no other field')
 assert.equal((await a.post('/api/vane/perf',{siteId:id,id:crypto.randomUUID(),lcp:100},'',{origin:'https://fern.example'})).status,404,'a report names an existing page load')
 await context.close()
})
test('DASH-007 filtering the report by Organic Search, mobile and not /blog/* keeps hand-counted whole visits, saves a team segment that reopens in the report and the API and recomputes a funnel, and each comparison filters by visit',async t=>{
 const a=await withApp(t),owner={headers:{cookie:a.owner}},id=await a.addSite({paths:[],goals:{signup:'/thanks'},funnels:'buy=/ > /pricing'})
 const desktop='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36',iphone='Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1'
 const start=Date.parse('2026-03-03T10:00:00Z'),google={referrer:'https://www.google.com/'},email={campaign:'spring',utm:{source:'newsletter',medium:'email'}}
 const visit=async(n,agent,first,paths,day=start)=>{for(const [i,path] of paths.entries()){await a.clock(day+n*600000+i*60000);assert.equal((await a.post('/api/vane/collect',a.event(id,{source:undefined,campaign:undefined,...(i?{}:first),path}),'',{origin:'https://fern.example','cf-connecting-ip':'203.0.113.'+n,'user-agent':agent})).status,202)}}
 // Organic Search + mobile + not /blog/* keeps visits 1, 5 and 6: 2 has /blog/a, 3 is desktop, 4 came from email, and /blog/* (one segment) does not match /blog/deep/post.
 await visit(1,iphone,google,['/','/pricing','/thanks']);await visit(2,iphone,google,['/blog/a','/pricing']);await visit(3,desktop,google,['/','/thanks'])
 await visit(4,iphone,email,['/','/pricing']);await visit(5,iphone,google,['/pricing']);await visit(6,iphone,google,['/','/blog/deep/post'])
 const range='from=2026-03-03&to=2026-03-04',summary=async query=>(await a.request(`/api/vane/summary?siteId=${id}&${range}&${query}`,owner)).json(),totals=r=>[r.visits,r.pageviews,r.goals,r.visitors]
 const all=await summary('');assert.deepEqual(totals(all),[6,12,2,6]);assert.deepEqual(all.funnels[0].steps.map(s=>s.visits),[4,2])
 // Each comparison keeps whole visits: acquisition and device by the first page load, page and goal by any page load (or none).
 for(const [filter,visits] of [['channel:is:Organic Search',5],['source:is:Google',5],['utm_medium:is:email',1],['device:is_not:desktop',5],['entry:is:/pricing',1],['page:contains:BLOG',2],['page:not_contains:blog',4],['page:matches:^/blog/[a-z]+$',1],['page:is:/blog/**',2],['goal:is:signup',2],['hostname:is:fern.example',6],['browser_version:matches:^Chrome ',1],['os_version:contains:ios',5]])assert.equal((await summary('filter='+encodeURIComponent(filter))).visits,visits,filter)
 assert.equal((await a.request(`/api/vane/summary?siteId=${id}&filter=${encodeURIComponent('page:matches:(')}`,owner)).status,400,'an invalid regular expression is refused')
 // A filtered report finds its kept visits once and deletes them when it returns.
 assert.deepEqual((await a.dump()).vane_report_kept,[],'no kept-visit rows outlive their report')
 // In the browser: click Organic Search in the channel table, add the device and page filters, and save the segment.
 const {context}=await browse(t,a,{},{viewport:{width:1440,height:900}});await context.addCookies(a.owner.split('; ').map(pair=>{const [name,...value]=pair.split('=');return {name,value:value.join('='),url:a.origin}}))
 const tab=await context.newPage();await tab.goto(`${a.origin}/app/sites/${id}?section=report&${range}`)
 await Promise.all([tab.waitForURL(/filter=channel/),tab.getByRole('link',{name:'Organic Search',exact:true}).first().click()])
 for(const [dimension,op,value] of [['device','is','mobile'],['page','is_not','/blog/*']]){await tab.getByLabel('Filter dimension').selectOption(dimension);await tab.getByLabel('Filter comparison').selectOption(op);await tab.getByLabel('Filter value').fill(value);await Promise.all([tab.waitForURL(u=>new URL(u).searchParams.get('filterValue')===value),tab.getByRole('button',{name:'Add filter'}).click()])}
 assert.deepEqual(await tab.locator('[data-active-filters] li').allTextContents(),['Channel is Organic Search Remove','Device is mobile Remove','Page is not /blog/* Remove'])
 assert.equal(await tab.locator('.vane-metrics .vane-metric').nth(1).textContent(),'3','visits 1, 5 and 6')
 // The save answers 303 to the report with the segment applied (the routed browser does not follow a fulfilled redirect).
 await tab.getByLabel('Segment name').fill('Organic mobile');const [saved]=await Promise.all([tab.waitForResponse(r=>r.request().method()==='POST'),tab.getByRole('button',{name:'Save as segment'}).click()])
 assert.equal(saved.status(),303);const segment=new URL(saved.headers().location,a.origin).searchParams.get('segment');assert.ok(segment)
 await tab.setViewportSize({width:390,height:844});await tab.goto(`${a.origin}/app/sites/${id}?section=report&${range}&segment=${segment}`)
 assert.equal(await tab.locator('[data-segment-applied]').textContent(),'Segment: Organic mobile.');assert.ok(await tab.locator('#filters').evaluate(e=>e.scrollWidth<=e.clientWidth),'the filters panel fits 390 px')
 // Reopened in the report and the API, the segment's totals, tables and funnel equal the hand count.
 const kept=await summary('segment='+segment);assert.deepEqual(totals(kept),[3,6,1,3]);assert.deepEqual(kept.channels.map(r=>[r.label,r.visits]),[['Organic Search',3]]);assert.deepEqual(kept.devices.map(r=>r.label),['mobile'])
 assert.deepEqual(kept.funnels[0].steps.map(s=>s.visits),[2,1],'the funnel counts visits 1 and 6 entering and visit 1 reaching /pricing')
 assert.deepEqual(totals(await summary(`segment=${segment}&filter=${encodeURIComponent('page:is:/pricing')}`)),[2,4,1,2],'an added filter narrows the segment')

 // On the next day, visit 7 matches both selections, 8 matches only the segment, and 9 matches only the page filter.
 const nextDay=Date.parse('2026-03-04T10:00:00Z')
 await visit(7,iphone,google,['/pricing','/thanks'],nextDay)
 await visit(8,iphone,google,['/'],nextDay)
 await visit(9,iphone,email,['/pricing'],nextDay)
 await a.clock(Date.parse('2026-03-05T12:00:00Z'))
 await tab.goto(`${a.origin}/app/sites/${id}?section=report&${range}#filters`)
 await tab.getByLabel('Saved segment').selectOption({label:'Organic mobile'})
 await Promise.all([tab.waitForURL(url=>url.searchParams.get('segment')===segment),tab.getByRole('button',{name:'Apply segment'}).click()])
 await tab.getByLabel('Filter dimension').selectOption('page')
 await tab.getByLabel('Filter comparison').selectOption('is')
 await tab.getByLabel('Filter value').fill('/pricing')
 await Promise.all([tab.waitForURL(url=>url.searchParams.get('filterValue')==='/pricing'),tab.getByRole('button',{name:'Add filter'}).click()])

 const reportForm=tab.getByRole('form',{name:'Reporting period'}),more=reportForm.getByText('More options',{exact:true}),update=reportForm.getByRole('button',{name:'Update report'})
 const visits=tab.locator('.vane-kpi').filter({has:tab.getByRole('heading',{name:'Visits',exact:true})})
 const assertFilteredReport=async()=>{
  const chips=tab.locator('.vane-chips')
  assert.ok(await chips.getByText('Segment: Organic mobile',{exact:true}).isVisible(),'the saved segment is visible after updating the report')
  assert.ok(await chips.getByRole('link',{name:/^Page is \/pricing/}).isVisible(),'the added page filter is visible after updating the report')
  assert.equal(await visits.locator('.vane-metric').textContent(),'1','only visit 7 matches both filters in the new range')
  assert.equal(await tab.locator('.vane-metrics-more .vane-metric').first().textContent(),'2','the two pageviews of visit 7 count')
 }
 await more.click()
 await reportForm.getByLabel('From',{exact:true}).fill('2026-03-04')
 await reportForm.getByLabel('Until (exclusive)',{exact:true}).fill('2026-03-05')
 await Promise.all([tab.waitForURL(url=>url.searchParams.get('from')==='2026-03-04'&&url.searchParams.get('to')==='2026-03-05'),update.click()])
 await assertFilteredReport()

 await reportForm.getByLabel('Compare with').selectOption('custom')
 await more.click()
 await reportForm.getByLabel('Compared from').fill('2026-03-03')
 await reportForm.getByLabel('Compared until (exclusive)').fill('2026-03-04')
 await Promise.all([tab.waitForURL(url=>url.searchParams.get('compare')==='custom'),update.click()])
 await assertFilteredReport()
 assert.match(await visits.locator('.vane-delta').textContent(),/compared with the custom period \(2\)/,'only visits 1 and 5 match both filters in the compared range')

 // Members apply saved segments; only the owner and administrators save or delete them, and each change is audited.
 assert.equal((await a.form({operation:'team.invite',email:'viewer@example.test',role:'viewer',scope:'all'},a.owner)).status,303);const viewer=await a.accept('viewer@example.test')
 assert.equal((await (await a.request(`/api/vane/summary?siteId=${id}&${range}&segment=${segment}`,{headers:{cookie:viewer}})).json()).visits,3)
 assert.equal((await a.form({operation:'segment.save',siteId:id,name:'Mine',filters:'channel:is:Email'},viewer)).status,403)
 assert.ok((await (await a.request('/api/vane/audit',owner)).json()).some(e=>e.action==='segment.save'&&e.detail.includes('Organic mobile')))
 assert.equal((await a.form({operation:'segment.delete',siteId:id,id:segment},a.owner)).status,303);assert.equal((await a.request(`/api/vane/summary?siteId=${id}&segment=${segment}`,owner)).status,404)
})
test('INSTALL-007 a TanStack React Router app and a hash-routed one each record four views with their paths and no duplicates, and manual pageviews replace automatic ones',async t=>{
 const a=await withApp(t),id=await a.addSite({paths:[]})
 const {build}=await import('esbuild'),bundle=(await build({entryPoints:[new URL('./fixtures/spa-router.jsx',import.meta.url).pathname],bundle:true,write:false,format:'iife',jsx:'automatic',minify:true,define:{'process.env.NODE_ENV':'"production"'},logLevel:'silent'})).outputFiles[0].text.replaceAll('</script','<\\/script')
 const app=(hashed,attrs='')=>`<!doctype html><title>Fern app</title><div id="app"></div><script>${hashed?'window.FIXTURE_HASH=true;':''}${bundle}</script><script src="${a.origin}/vane.js" data-site="${id}"${attrs}></script>`
 const manual=`<!doctype html><title>Fern manual</title><script>window.vane=window.vane||function(){(vane.q=vane.q||[]).push(arguments)};vane('pageview')</script><script src="${a.origin}/vane.js" data-site="${id}" data-manual></script>`
 const {context}=await browse(t,a,{'https://fern.example/':app(false),'https://fern.example/app/':app(true,' data-hash'),'https://fern.example/manual':manual})
 const paths=async()=>(await a.dump()).vane_events.filter(e=>e.kind==='pageview').map(e=>e.path).sort()
 const collected=tab=>tab.waitForResponse(r=>new URL(r.url()).pathname==='/api/vane/collect'&&r.status()===202)
 const tour=async(url,expected)=>{const tab=await context.newPage(),first=collected(tab);await tab.goto(url);await first
  for(const to of ['/pricing','/docs','/about']){const sent=collected(tab);await tab.getByRole('link',{name:'Go '+to,exact:true}).click();await tab.getByRole('heading',{name:'View '+to}).waitFor();await sent}
  // Clicking the current view again and replacing its history entry are not new pageviews.
  await tab.getByRole('link',{name:'Go /about',exact:true}).click();await tab.evaluate(()=>history.pushState({},'',location.href));await tab.waitForTimeout(500)
  assert.deepEqual(await paths(),expected);await tab.close()}
 await tour('https://fern.example/',['/','/about','/docs','/pricing'])
 await tour('https://fern.example/app/',['/','/about','/app/','/app/about','/app/docs','/app/pricing','/docs','/pricing'])
 // Manual mode: the queued call and vane('pageview', {url}) are recorded; History API navigation is not.
 const tab=await context.newPage(),first=collected(tab);await tab.goto('https://fern.example/manual');await first
 const second=collected(tab);await tab.evaluate(()=>{history.pushState({},'','/manual/step-1');vane('pageview',{url:'/manual/step-2?utm_source=newsletter'})});await second;await tab.waitForTimeout(500)
 const rows=(await a.dump()).vane_events.filter(e=>e.kind==='pageview'&&e.path.startsWith('/manual'));assert.deepEqual(rows.map(e=>[e.path,e.utm_source]).sort(),[['/manual',null],['/manual/step-2','newsletter']])
 const settings=await (await a.request(`/app/sites/${id}?section=settings`,{headers:{cookie:a.owner}})).text();assert.ok(settings.includes('data-spa-help')&&settings.includes('data-hash')&&settings.includes('data-manual'))
})
test('Tracker startup reports readiness before queued views and never links withdrawn calls to a new grant',async t=>{
 const app=await withApp(t),id=await app.addSite({paths:[],consentedVisitors:true})
 const url='https://fern.example/pricing'
 const {context}=await browse(t,app,{[url]:`<!doctype html><title>Plans</title>
  <script>window.vaneConsent=true;window.signals=[];
   addEventListener('vane:ready',()=>signals.push(performance.now()))</script>
  <script defer src="${app.origin}/vane.js" data-site="${id}" data-manual></script>`})
 const page=await context.newPage(),release=Promise.withResolvers(),sent=[]
 await page.route('**/api/vane/config/*',async route=>{await release.promise;await route.fallback()})
 page.on('request',request=>{
  if(request.method()==='POST')sent.push(request.postDataJSON())
 })
 const accepted=page.waitForResponse(r=>r.url().endsWith('/custom')&&r.request().postDataJSON().name==='Choose')
 try{
  await page.goto(url)
  await page.evaluate(()=>{
   vane('pageview',{url:'/previous'});vane('Previous')
   vane('consent',false)
   vane('pageview',{url:'/between'});vane('Between')
   window.vaneConsent=true // banner updates its public flag before notifying the tracker
   vane('consent',true)
   vane('pageview');vane('Choose')
  })
  assert.deepEqual(await page.evaluate(()=>signals),[])
 }finally{release.resolve()}
 assert.equal((await accepted).status(),202)
 assert.deepEqual(sent.map(p=>p.path||p.name),['/pricing','Choose'])
 assert.ok(sent[0].consented)
 assert.equal(sent[1].page,sent[0].id)
 const {signals,first}=await page.evaluate(()=>({signals,first:performance.getEntriesByType('resource').find(e=>e.name.endsWith('/collect')).startTime}))
 assert.equal(signals.length,1)
 assert.ok(signals[0]<=first)
})
test('Tracker startup orders ready navigation and a returning receipt across consent changes',async t=>{
 const app=await withApp(t),id=await app.addSite({paths:[],consentedVisitors:true})
 const pages={},{context}=await browse(t,app,pages)
 const visit=async(path,manual,setup,pending)=>{
  const page=await context.newPage(),url='https://fern.example'+path,release=Promise.withResolvers()
  pages[url]=`<!doctype html><script>${setup}</script>
   <script defer src="${app.origin}/vane.js" data-site="${id}" ${manual?'data-manual':''}></script>`
  await page.route('**/api/vane/config/*',async route=>{await release.promise;await route.fallback()})
  const accepted=page.waitForResponse(r=>r.url().endsWith('/custom')&&r.request().method()==='POST'&&r.request().postDataJSON().name!=='Between')
  try{
   await page.goto(url)
   await page.evaluate(pending)
  }finally{release.resolve()}
  assert.equal((await accepted).status(),202)
 }
 await visit('/start',false,`
  window.vaneConsent=true
  addEventListener('vane:ready',()=>{
   dispatchEvent(new CustomEvent('vane:consent',{detail:true}))
   history.pushState({},'', '/fresh')
   vane('Choose')
  })`,()=>{
  vane('consent',false)
  vane('pageview',{url:'/between'});vane('Between')
  window.vaneConsent=true
 })
 await visit('/receipt',true,'window.dataLayer=[]',()=>{
  vane('pageview',{url:'/unknown'});vane('Between')
  dataLayer.push(['consent','default',{analytics_storage:'granted'}])
  vane('pageview');vane('Purchase',{items:[{sku:'MUG',name:'Fern mug',quantity:2,price:25}],currency:'USD'})
  vane('consent',true)
 })
 const db=await app.dump(),views=db.vane_events.filter(e=>e.kind==='pageview')
 assert.deepEqual(views.map(e=>e.path).sort(),['/fresh','/receipt'])
 const fresh=views.find(e=>e.path==='/fresh'),receipt=views.find(e=>e.path==='/receipt')
 assert.ok(fresh.consented_visitor)
 assert.equal(receipt.consented_visitor,fresh.consented_visitor)
 assert.deepEqual(db.vane_custom_events.map(e=>[e.name,e.page_id]).sort(),[['Choose',fresh.id],['Purchase',receipt.id]])
})
test('Tracker startup keeps a returning purchase on reaffirmation and anonymous routes on ordinary tag activity',async t=>{
 const app=await withApp(t),id=await app.addSite({paths:[],consentedVisitors:true,consentAdapter:'cookiebot'})
 const pages={},{context}=await browse(t,app,pages)
 const visit=async(path,calls,endpoint)=>{
  const page=await context.newPage(),url='https://fern.example'+path
  pages[url]=`<!doctype html><script>
   window.Cookiebot={hasResponse:true,consent:{statistics:true}}
   window.vane=function(){(vane.q=vane.q||[]).push(arguments)}
   ${calls}
  </script><script defer src="${app.origin}/vane.js" data-site="${id}" data-manual></script>`
  const accepted=page.waitForResponse(r=>r.url().endsWith(endpoint)&&r.request().method()==='POST')
  await page.goto(url)
  assert.equal((await accepted).status(),202)
 }
 await visit('/shop',"vane('pageview')",'/collect')
 await visit('/receipt',`vane('pageview');vane('Purchase',{items:[{sku:'MUG',name:'Fern mug',quantity:1,price:25}],currency:'USD'});vane('consent',true)`,'/custom')
 await visit('/offers',`
  window.dataLayer=[['consent','default',{analytics_storage:'denied'}]]
  addEventListener('vane:ready',()=>dataLayer.push({event:'cart_open'}))
  vane('pageview');vane('pageview',{url:'/cart'});vane('Checkout')
 `,'/custom')
 const db=await app.dump(),views=db.vane_events.filter(e=>e.kind==='pageview')
 const byPath=path=>views.find(e=>e.path===path)
 assert.deepEqual(views.map(e=>e.path).sort(),['/cart','/offers','/receipt','/shop'])
 assert.ok(byPath('/shop').consented_visitor)
 assert.equal(byPath('/receipt').consented_visitor,byPath('/shop').consented_visitor)
 for(const path of ['/offers','/cart'])assert.equal(byPath(path).consented_visitor,null)
 assert.equal(db.vane_custom_events.find(e=>e.name==='Purchase').page_id,byPath('/receipt').id)
 assert.equal(db.vane_custom_events.find(e=>e.name==='Checkout').page_id,byPath('/cart').id)
})
test('Manual view acceptance enables only later clicks on the accepted page, including on return',async t=>{
 const app=await withApp(t),site=await app.addSite({paths:['/plans','/details'],goals:{},consent:'required'})
 const url='https://fern.example/plans'
 const {context}=await browse(t,app,{[url]:`<!doctype html><button id="choose">Choose plan</button>
  <script>
   window.vaneConsent=true
   window.vane=function(){(vane.q=vane.q||[]).push(arguments)}
   const button=document.querySelector('#choose'),accepted=[]
   const count=()=>vane('Choose')
   function showPage(){
    const path=location.pathname
    button.removeEventListener('click',count)
    window.pending=vane('pageview',{url:location.href,onAccepted(...args){
     accepted.push([path,args.length])
     button.addEventListener('click',count)
    }})
   }
   addEventListener('popstate',showPage)
   showPage()
  </script><script defer src="${app.origin}/vane.js" data-site="${site}" data-manual></script>`})
 const page=await context.newPage(),button=page.getByRole('button',{name:'Choose plan'})
 const views=[],events=[]
 page.on('request',r=>{
  if(r.method()==='POST'&&r.url().endsWith('/collect'))views.push(r.postDataJSON())
  if(r.method()==='POST'&&r.url().endsWith('/custom'))events.push(r.postDataJSON())
 })
 // Hold the real Worker's response after admission, before the tracker sees it.
 const delayed=async(start,during)=>{
  const held=Promise.withResolvers(),release=Promise.withResolvers()
  await page.route('**/api/vane/collect',async route=>{
   const request=route.request()
   const response=await app.request('/api/vane/collect',{method:request.method(),headers:request.headers(),body:request.postDataBuffer()})
   held.resolve(response.status)
   await release.promise
   await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:Buffer.from(await response.arrayBuffer())})
  },{times:1})
  try{
   await Promise.all([page.waitForRequest('**/api/vane/collect'),start()])
   assert.equal(await held.promise,202)
   await button.click()
   await during?.()
  }finally{release.resolve()}
  await page.evaluate(()=>window.pending)
 }
 const choose=async()=>{
  const saved=page.waitForResponse(r=>r.url().endsWith('/custom')&&r.request().postDataJSON().name==='Choose')
  await button.click()
  assert.equal((await saved).status(),202)
 }
 await delayed(()=>page.goto(url))
 await page.evaluate(()=>vane('pageview',{onAccepted:()=>accepted.push('duplicate')}))
 assert.deepEqual(await page.evaluate(()=>accepted),[['/plans',0]])
 await choose()
 const refused=page.waitForResponse(r=>r.url().endsWith('/collect')&&r.request().postDataJSON().path==='/private')
 await delayed(()=>page.evaluate(()=>{history.pushState({},'','/details');showPage()}),()=>page.evaluate(()=>{
  // A new manual route can supersede the pending view without changing location.
  vane('Queued')
  window.pending=vane('pageview',{url:'/private',onAccepted:()=>accepted.push('refused')})
 }))
 assert.equal((await refused).status(),403)
 await button.click()
 await delayed(()=>page.evaluate(()=>showPage()),()=>page.evaluate(()=>{vane('consent',false);vane('consent',true)}))
 await button.click()
 await delayed(()=>page.goBack())
 await choose()
 assert.deepEqual(await page.evaluate(()=>accepted),[['/plans',0],['/plans',0]])
 assert.deepEqual(views.map(v=>v.path),['/plans','/details','/private','/details','/plans'])
 assert.deepEqual(events.map(e=>[e.name,e.page]),[['Choose',views[0].id],['Queued',views[1].id],['Choose',views[4].id]])
 const db=await app.dump()
 assert.deepEqual(db.vane_custom_events.map(e=>[e.name,e.page_id]).sort(),events.map(e=>[e.name,site+':'+e.page]).sort())
})
test('CONV-002 Signup with plan=pro and plan=free through vane() and CSS classes breaks down by plan, an email property is refused, manual and attribute pageview properties break down by author, and a funnel step and a filter on plan=pro count only the pro signups',async t=>{
 const a=await withApp(t),owner={headers:{cookie:a.owner}},id=await a.addSite({paths:[],funnels:'pro=/ > event:Signup[plan=pro]',publicReports:['totals','sources','campaigns','pages','goals','devices']})
 const script=(attrs='')=>`<script src="${a.origin}/vane.js" data-site="${id}"${attrs}></script>`
 const pages={'https://fern.example/':`<!doctype html><title>Fern</title><button class="vane-event-name=Signup vane-event-plan=free">Free plan</button><form class="vane-event-name=Signup vane-event-plan=pro" action="/" onsubmit="return false"><button>Pro plan</button></form>${script()}`,
  'https://fern.example/post':`<!doctype html><title>Post</title><script>window.vane=window.vane||function(){(vane.q=vane.q||[]).push(arguments)};vane('pageview',{props:{author:'jo'}})</script>${script(' data-manual')}`,
  'https://fern.example/essay':`<!doctype html><title>Essay</title><script>window.vane=window.vane||function(){(vane.q=vane.q||[]).push(arguments)};vane('Opened')</script>${script(' data-prop-author="sam"')}`}
 const open=async(n,url)=>{const {context}=await browse(t,a,pages,{extraHTTPHeaders:{'cf-connecting-ip':'203.0.113.'+n}}),tab=await context.newPage(),loaded=tab.waitForResponse(r=>new URL(r.url()).pathname==='/api/vane/collect'&&r.status()===202);await tab.goto(url);await loaded;return tab}
 const fired=async(tab,act)=>{const sent=tab.waitForResponse(r=>new URL(r.url()).pathname==='/api/vane/custom');await act();assert.equal((await sent).status(),202)}
 // Pro and free, each once through a CSS class (a form and a button) and once through vane().
 const one=await open(1,'https://fern.example/');await fired(one,()=>one.getByRole('button',{name:'Pro plan'}).click())
 const two=await open(2,'https://fern.example/');await fired(two,()=>two.evaluate(()=>vane('Signup',{props:{plan:'free'}})))
 const three=await open(3,'https://fern.example/');await fired(three,()=>three.getByRole('button',{name:'Free plan'}).click())
 const four=await open(4,'https://fern.example/');await fired(four,()=>four.evaluate(()=>vane('Signup',{props:{plan:'pro'}})))
 await open(5,'https://fern.example/post');const early=await open(6,'https://fern.example/essay')
 // An event the page sends before Vane's own first page load waits for it.
 for(let n=0;n<50&&!(await a.dump()).vane_custom_events.some(e=>e.name==='Opened');n++)await early.waitForTimeout(100)
 // Through the public door: an email address refuses the event, a phone number is dropped and counted.
 const pageId=(await a.dump()).vane_events.find(e=>e.kind==='pageview'&&e.path==='/').id.split(':')[1],custom=body=>a.post('/api/vane/custom',{id:crypto.randomUUID(),siteId:id,page:pageId,consent:'not-required',...body},'',{origin:'https://fern.example'})
 assert.equal((await custom({name:'Signup',props:{plan:'pro',contact:'jo@example.com'}})).status,400);assert.equal((await custom({name:'jo@example.com'})).status,400)
 assert.equal((await custom({name:'Callback',props:{phone:'+1 (555) 123-4567'}})).status,202);assert.equal((await custom({name:'Signup',props:Object.fromEntries(Array.from({length:31},(_,i)=>['k'+i,'v']))})).status,400,'at most 30 properties')
 const day=(await a.dump()).vane_events[0].day,summary=async query=>(await a.request(`/api/vane/summary?siteId=${id}&from=${day}&to=${new Date(Date.parse(day)+86400000).toISOString().slice(0,10)}&${query}`,owner)).json(),all=await summary('')
 assert.deepEqual(all.customEvents.map(r=>[r.name,r.events,r.visitors]),[['Signup',4,4],['Callback',1,1],['Opened',1,1]])
 assert.deepEqual(all.eventProps.map(r=>[r.name,r.key,r.value,r.events]),[['Signup','plan','free',2],['Signup','plan','pro',2]])
 assert.deepEqual(all.pageProps.map(r=>[r.key,r.value,r.pageviews]),[['author','jo',1],['author','sam',1]])
 assert.deepEqual(all.exclusions,[{reason:'dropped-property',count:1},{reason:'refused-event',count:3}],'the three refused events above are counted');assert.ok(!JSON.stringify(await a.dump()).includes('123-4567'),'the phone number is not stored')
 // The funnel step on Signup with plan=pro, and the DASH-007 filters, count only the pro signups.
 assert.deepEqual(all.funnels[0].steps.map(s=>s.visits),[4,2])
 for(const [filter,visits] of [['prop.plan:is:pro',2],['prop.plan:is_not:pro',4],['event:is:Signup',4],['prop.author:is:jo',1]])assert.equal((await summary('filter='+encodeURIComponent(filter))).visits,visits,filter)
 const html=unlinked(await (await a.request(`/app/sites/${id}?section=report&from=${day}&to=${new Date(Date.parse(day)+86400000).toISOString().slice(0,10)}`,owner)).text())
 for(const row of ['<th scope="row">Signup</th><td class="vane-number">4</td>','<th scope="row">Signup</th><td>plan</td><td>pro</td><td class="vane-number">2</td>','<th scope="row">author</th><td>jo</td><td class="vane-number">1</td>','Dropped properties'])assert.ok(html.includes(row),row)
 assert.ok((await (await a.request('/api/vane/inventory?siteId='+id,owner)).json()).fields.some(f=>f.table==='vane_event_props'))
 const published=await (await a.request(`/stats/${id}?from=${day}&to=${new Date(Date.parse(day)+86400000).toISOString().slice(0,10)}`)).text();assert.ok(published.includes('/essay')&&!/Signup|Callback|Opened|Event properties|Page properties/.test(published),'public stats show no custom event or property')
})
test('CONV-006 USD and CAD purchases returning from Stripe Checkout total in USD at the owner-entered rate with credit to the original source, revenue joins the chart, comparisons, channel rows and roll-ups, unconverted revenue is listed apart, and the public page shows revenue only once the owner adds the revenue report',async t=>{
 const a=await withApp(t),owner={headers:{cookie:a.owner}},id=await a.addSite({paths:[],goals:{purchase:'/thanks',signup:'/signup'},rates:'CAD 0.73 from 2026-03-01',publicReports:['totals','pages','devices']}),oak=await a.addSite({name:'Oak Books',origin:'https://oak.example',paths:[]})
 const agent='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36'
 const google={source:undefined,campaign:undefined,referrer:'https://www.google.com/'},email={source:undefined,campaign:'spring',utm:{source:'newsletter',medium:'email'}},stripe={source:undefined,campaign:undefined,referrer:'https://checkout.stripe.com/c/pay/cs_test_a1'},inside={source:undefined,campaign:undefined}
 const load=async(n,at,first,path,site=id,origin='https://fern.example')=>{await a.clock(Date.parse(at));const event=a.event(site,{...first,path});assert.equal((await a.post('/api/vane/collect',event,'',{origin,'cf-connecting-ip':'203.0.113.'+n,'user-agent':agent})).status,202);return event.id}
 const pay=async(page,revenue,name='Purchase',site=id,origin='https://fern.example')=>{const r=await a.post('/api/vane/custom',{id:crypto.randomUUID(),siteId:site,page,name,revenue,consent:'not-required'},'',{origin});assert.equal(r.status,202,await r.clone().text())}
 // The day before: one USD 20 purchase, for the comparison.
 await pay(await load(9,'2026-03-09T12:00:00Z',google,'/thanks'),{amount:20,currency:'USD'})
 // A Google visitor returns from Stripe Checkout after the visit timeout (a new visit) and pays USD 100; a newsletter
 // visitor returns within the visit and pays CAD 50 (CAD 0.73 from 1 March: USD 36.50); a Google visitor signs up and
 // donates EUR 10, which no rate converts; a fourth visitor buys nothing.
 await load(1,'2026-03-10T10:00:00Z',google,'/pricing');await pay(await load(1,'2026-03-10T10:40:00Z',stripe,'/thanks'),{amount:100,currency:'USD'})
 await load(2,'2026-03-10T11:00:00Z',email,'/pricing');await pay(await load(2,'2026-03-10T11:05:00Z',stripe,'/thanks'),{amount:50,currency:'cad'})
 await load(3,'2026-03-10T12:00:00Z',google,'/');await pay(await load(3,'2026-03-10T12:02:00Z',inside,'/signup'),{amount:10,currency:'EUR'},'Donate')
 await load(4,'2026-03-10T13:00:00Z',google,'/')
 await pay(await load(5,'2026-03-10T14:00:00Z',google,'/',oak,'https://oak.example'),{amount:5,currency:'USD'},'Purchase',oak,'https://oak.example')
 for(const revenue of [{amount:-1,currency:'USD'},{amount:5,currency:'XYZ'},{amount:5},{amount:5,currency:'USD',note:'x'}])assert.equal((await a.post('/api/vane/custom',{id:crypto.randomUUID(),siteId:id,page:(await a.dump()).vane_events.find(e=>e.kind==='pageview').id.split(':')[1],name:'Purchase',revenue,consent:'not-required'},'',{origin:'https://fern.example'})).status,400,JSON.stringify(revenue))
 await a.clock(Date.parse('2026-03-10T20:00:00Z'))
 const summary=async query=>(await a.request(`/api/vane/summary?from=2026-03-10&to=2026-03-11&${query}`,owner)).json(),all=await summary('siteId='+id)
 assert.deepEqual([all.revenue.currency,all.revenue.total,all.revenue.orders,all.revenue.averageOrderValue,all.revenue.perVisitor,all.revenue.previous],['USD',136.5,2,68.25,34.13,20],'USD 100 + CAD 50 at 0.73; the compared day had USD 20')
 assert.deepEqual(all.revenue.unconverted,[{currency:'EUR',amount:10,orders:1}]);assert.deepEqual(all.revenue.rates.map(r=>[r.currency,r.rate,r.from]),[['CAD',0.73,'2026-03-01']])
 // Attribution: no Stripe source; the checkout returns keep Google and the newsletter.
 assert.ok(!JSON.stringify([all.sources,all.sourceVisits,all.referrers]).toLowerCase().includes('stripe'),'Stripe never takes credit')
 const pick=rows=>Object.fromEntries(rows.map(r=>[r.label??r.path,[r.visits,r.conversions,r.revenue]]))
 const purchase=await summary(`siteId=${id}&goal=purchase`),signup=await summary(`siteId=${id}&goal=signup`)
 assert.deepEqual(pick(purchase.channels),{'Organic Search':[4,1,100],Email:[1,1,36.5]});assert.deepEqual(pick(purchase.sourceVisits),{Google:[4,1,100],newsletter:[1,1,36.5]})
 assert.deepEqual(pick(signup.channels),{'Organic Search':[4,1,0],Email:[1,0,0]},'the signup visit carried only unconverted revenue');assert.deepEqual(pick(all.channels),{'Organic Search':[4,2,100],Email:[1,1,36.5]})
 assert.deepEqual([pick(purchase.entryPages)['/thanks'],pick(purchase.topPages)['/thanks'],purchase.devices.map(r=>[r.label,r.revenue,r.revenuePerVisitor])],[[1,1,100],[2,2,136.5],[['desktop',136.5,34.13]]])
 // DASH-002 and DASH-008: the revenue chart and its data table, with the compared day.
 const chart=await summary(`siteId=${id}&metric=revenue&interval=day`);assert.deepEqual([chart.series.map(b=>b.revenue),chart.previousSeries.map(b=>b.revenue)],[[136.5],[20]])
 const html=unlinked(await (await a.request(`/app/sites/${id}?section=report&from=2026-03-10&to=2026-03-11&goal=purchase&metric=revenue&interval=day`,owner)).text())
 for(const text of ['data-revenue>$136.50','+$116.50 against $20.00','data-aov>$68.25','data-rpv>$34.13','Exchange rates (owner-entered)','1 CAD = 0.73 USD from 2026-03-01','€10.00 from 1 event','<td class="vane-number" data-metric="revenue">$136.50</td>','<th scope="row">Organic Search</th>','<td class="vane-number">$100.00</td><td class="vane-number">$33.33</td>','href="/methodology#revenue"'])assert.ok(html.includes(text),text)
 // DASH-010: a roll-up adds revenue as an exact sum.
 const created=await a.form({operation:'rollup.create',name:'Fern and Oak',[`site_${id}`]:'on',[`site_${oak}`]:'on'},a.owner),rollupId=created.headers.get('location').match(/^\/app\/rollups\/([\w-]+)\?/)[1]
 assert.equal((await summary('rollupId='+rollupId)).revenue.total,(await summary('siteId='+id)).revenue.total+(await summary('siteId='+oak)).revenue.total);assert.equal((await summary('rollupId='+rollupId)).revenue.total,141.5)
 const methodology=await (await a.request('/methodology')).text()
 for(const rule of ['id="revenue"','an exchange rate the owner entered','never fetched','Stripe Checkout: checkout.stripe.com','adds revenue as an exact sum'])assert.ok(methodology.includes(rule),rule)
 // SHARE-002: revenue is public only once the owner adds the revenue report; the other reports' rows stay bare.
 const publicPage=async()=>(await a.request(`/stats/${id}?from=2026-03-10&to=2026-03-11`)).text()
 let shared=await publicPage();assert.ok(shared.includes('<h2>Top pages</h2>'));for(const text of ['Revenue','$136.50','CA$50.00','0.73'])assert.equal(shared.includes(text),false,`no revenue by default: ${text}`)
 const proposal=await (await a.post('/api/vane/commands',{command:'site.configure',input:{siteId:id,name:'Fern Studio',origin:'https://fern.example',paths:[],goals:{purchase:'/thanks',signup:'/signup'},consent:'not-required',sampleRate:100,retentionDays:90,rates:'CAD 0.73 from 2026-03-01',publicReports:['totals','pages','devices','revenue']}},a.owner)).json()
 assert.equal((await a.form({operation:'proposal.approve',id:proposal.id},a.owner)).status,303)
 shared=await publicPage()
 for(const text of ['data-revenue>$136.50','<li>$100.00 sent in USD by 1 event.</li>','<li>CA$50.00 sent in CAD by 1 event.</li>','<li>€10.00 sent in EUR by 1 event.</li>','Exchange rates (owner-entered)','1 CAD = 0.73 USD from 2026-03-01, entered by the owner; Vane never fetches a rate.','€10.00 from 1 event: no exchange rate for EUR is in effect','data-aov>$68.25'])assert.ok(shared.includes(text),text)
 assert.equal(shared.includes('Revenue per visitor</th>'),false,'page and device rows carry no revenue column')
})
test('CONV-007 a test purchase through the standard ecommerce events fills the ready-made ecommerce funnel and the product report with the product, quantity and revenue, and malformed or personal product lines are refused',async t=>{
 const a=await withApp(t),owner={headers:{cookie:a.owner}},id=await a.addSite({paths:[]})
 const page=title=>`<!doctype html><title>${title}</title><script src="${a.origin}/vane.js" data-site="${id}"></script>`,pages=Object.fromEntries(['product','cart','thanks'].map(p=>[`https://fern.example/${p}`,page(p)]))
 const {context}=await browse(t,a,pages),visit=async(tab,url)=>{const loaded=tab.waitForResponse(r=>new URL(r.url()).pathname==='/api/vane/collect'&&r.status()===202);await tab.goto(url);await loaded}
 const send=async(tab,name,items,currency='USD')=>{const sent=tab.waitForResponse(r=>new URL(r.url()).pathname==='/api/vane/custom');await tab.evaluate(([n,i,c])=>vane(n,{items:i,currency:c}),[name,items,currency]);assert.equal((await sent).status(),202,name)}
 const tee=(quantity=1)=>({sku:'TEE-1',name:'Fern tee',category:'Shirts',quantity,price:25}),mug={sku:'MUG-1',name:'Fern mug',category:'Kitchen',quantity:1,price:12.5}
 // One shopper buys two tees and a mug across three page loads of one visit.
 const one=await context.newPage();await visit(one,'https://fern.example/product');await send(one,'Product view',[tee()]);await send(one,'Add to cart',[tee(2)])
 await visit(one,'https://fern.example/cart');await send(one,'Add to cart',[mug]);await send(one,'Begin checkout',[tee(2),mug]);await visit(one,'https://fern.example/thanks');await send(one,'Purchase',[tee(2),mug])
 // A second shopper (another network) views and adds one tee, then stops.
 const {context:other}=await browse(t,a,pages,{extraHTTPHeaders:{'cf-connecting-ip':'198.51.100.7'}}),two=await other.newPage();await visit(two,'https://fern.example/product');await send(two,'Product view',[tee()]);await send(two,'Add to cart',[tee()])
 // Through the public door: a euro purchase keeps its own currency, rounded to its minor units; malformed or personal lines are refused.
 const pageId=(await a.dump()).vane_events.find(e=>e.kind==='pageview'&&e.path==='/thanks').id.split(':')[1],custom=body=>a.post('/api/vane/custom',{id:crypto.randomUUID(),siteId:id,page:pageId,consent:'not-required',...body},'',{origin:'https://fern.example'})
 const purchase={id:crypto.randomUUID(),name:'Purchase',items:[{...tee(),price:19.999}],currency:'eur'}
 assert.equal((await custom(purchase)).status,202)
 const retriedPage=(await a.dump()).vane_events.find(e=>e.kind==='pageview'&&e.path==='/cart').id.split(':')[1]
 const replay=await custom({...purchase,page:retriedPage})
 assert.equal(replay.status,200)
 assert.deepEqual(await replay.json(),{accepted:true,duplicate:true},'another page load can retry the same purchase')
 for(const [body,why] of [[{name:'Signup',items:[tee()],currency:'USD'},'only the standard events carry lines'],[{name:'Purchase',items:[{...tee(),name:'jo@example.com'}],currency:'USD'},'an email address refuses the event'],[{name:'Purchase',items:[tee(0)],currency:'USD'},'a quantity is at least 1'],[{name:'Purchase',items:[tee()],currency:'XYZ'},'an unknown currency'],[{name:'Purchase',items:[tee()]},'lines need a currency'],[{name:'Purchase',items:[{...tee(),email:'x'}],currency:'USD'},'only the declared line fields'],[{name:'Purchase',items:Array.from({length:51},tee),currency:'USD'},'at most 50 lines']])assert.equal((await custom(body)).status,400,why)
 assert.ok(!JSON.stringify(await a.dump()).includes('jo@example.com'),'the refused line is not stored')
 const day=(await a.dump()).vane_events[0].day,to=new Date(Date.parse(day)+86400000).toISOString().slice(0,10),summary=await (await a.request(`/api/vane/summary?siteId=${id}&from=${day}&to=${to}`,owner)).json()
 assert.deepEqual(summary.products.map(r=>[r.sku,r.currency,r.views,r.added,r.checkouts,r.purchased,r.revenue]),[['TEE-1','USD',2,3,2,2,50],['TEE-1','EUR',0,0,0,1,20],['MUG-1','USD',0,1,1,1,12.5]])
 const funnel=summary.funnels.find(f=>f.name==='Ecommerce');assert.deepEqual(funnel.steps.map(s=>[s.label,s.visits]),[['event:Product view',2],['event:Add to cart',2],['event:Begin checkout',1],['event:Purchase',1]])
 const html=unlinked(await (await a.request(`/app/sites/${id}?section=report&from=${day}&to=${to}`,owner)).text())
 for(const row of ['<th scope="row">Fern tee</th><td>TEE-1</td><td>Shirts</td><td class="vane-number">2</td>','$50.00','€20.00','$12.50','data-funnel="Ecommerce"','<th scope="row">4. event:Purchase</th><td class="vane-number">1</td>'])assert.ok(html.includes(row),row)
 assert.ok((await (await a.request('/api/vane/inventory?siteId='+id,owner)).json()).fields.some(f=>f.table==='vane_ecommerce_lines'))
 const concurrentId=crypto.randomUUID()
 const attempts=Array.from({length:8},(_,i)=>({
  id:concurrentId,page:i%2?pageId:retriedPage,name:'Purchase',currency:'USD',
  items:i%2?[tee(),mug]:[tee()],props:{['attempt-'+i]:'checkout',discarded:'https://example.test'},
 }))
 const results=await Promise.all(attempts.map(custom))
 assert.deepEqual(results.map(r=>r.status).sort(),[200,200,200,200,200,200,200,202])
 const winner=results.findIndex(r=>r.status===202),stored=await a.dump(),eventId=id+':'+concurrentId
 assert.equal(stored.vane_custom_events.find(e=>e.id===eventId).page_id,id+':'+attempts[winner].page)
 assert.deepEqual(stored.vane_event_props.filter(p=>p.event_id===eventId).map(p=>p.key),['attempt-'+winner])
 assert.deepEqual(stored.vane_ecommerce_lines.filter(l=>l.event_id===eventId).map(l=>l.sku).sort(),attempts[winner].items.map(l=>l.sku).sort())
 assert.equal(stored.vane_exclusions.find(e=>e.site_id===id&&e.reason==='dropped-property').count,1)
})
test('EXPERIMENT-001 a seeded 20% lift reaches significance with the expected interval once powered, a null test never does, a skewed exposure split triggers the mismatch warning, and the script applies and reports its variant',async t=>{
 const a=await withApp(t),owner={headers:{cookie:a.owner}},id=await a.addSite({paths:[],goals:{signup:'/signup',demo:'/demo'},experiments:'lift = /pricing > signup : control, cheaper\nnull = /pricing > demo : a, b\nskew = /pricing > signup : left, right'})
 const agent='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36'
 const visit=async(i,path)=>{const event=a.event(id,{path,source:undefined,campaign:undefined}),r=await a.post('/api/vane/collect',event,'',{origin:'https://fern.example','cf-connecting-ip':`198.18.${i>>8}.${i&255}`,'user-agent':agent});assert.equal(r.status,202);return {page:event.id,body:await r.json()}}
 const expose=async(page,experiment)=>{const r=await a.post('/api/vane/exposure',{page,siteId:id,experiment,consent:'not-required'},'',{origin:'https://fern.example'});assert.equal(r.status,202,await r.clone().text());return (await r.json()).variant}
 const tests=async()=>Object.fromEntries((await (await a.request(`/api/vane/summary?siteId=${id}&period=today`,owner)).json()).experiments.map(x=>[x.name,x]))
 // Control converts 7 in 10 visitors (70%), cheaper 21 in 25 (84%: a 20% lift); the null test's arms both convert 7 in 10.
 // Visitors arrive eight at a time; the skew test loses 60% of its right-hand exposures.
 const arms={lift:{control:[],cheaper:[]},null:{a:[],b:[]}};let right=0
 const one=async i=>{
  const {page,body}=await visit(i,'/pricing'),v=body.experiments
  assert.equal(await expose(page,'lift'),v.lift,'the exposure door recomputes the assigned variant');await expose(page,'null')
  if(v.skew==='left'||right++%10<4)await expose(page,'skew')
  const k=arms.lift[v.lift].push(i)-1,m=arms.null[v.null].push(i)-1
  if(v.lift==='control'?k%10<7:k%25<21)await visit(i,'/signup')
  if(m%10<7)await visit(i,'/demo')
 }
 for(let b=0;b<360;b+=8){await Promise.all(Array.from({length:8},(_,j)=>one(b+j)));if(b===88){const early=await tests();assert.ok(early.lift.underpowered&&early.lift.variants[1].verdict==='underpowered','no result is called while underpowered')}}
 const r=await tests(),[control,cheaper]=r.lift.variants,n=[arms.lift.control.length,arms.lift.cheaper.length],c=[Math.floor(n[0]/10)*7+Math.min(n[0]%10,7),Math.floor(n[1]/25)*21+Math.min(n[1]%25,21)]
 assert.deepEqual([control.visitors,control.conversions,cheaper.visitors,cheaper.conversions],[n[0],c[0],n[1],c[1]])
 const z=1.959964,pc=c[0]/n[0],pv=c[1]/n[1],d=pv-pc,se=Math.sqrt(pc*(1-pc)/n[0]+pv*(1-pv)/n[1]),round=x=>Math.round(x*1e4)/1e4
 assert.deepEqual(cheaper.differenceInterval,[round(d-z*se),round(d+z*se)],'the difference interval');assert.ok(cheaper.differenceInterval[0]>0&&cheaper.differenceInterval[0]<0.14&&cheaper.differenceInterval[1]>0.14,'the interval holds the seeded 14-point lift')
 const den=1+z*z/n[0],mid=(pc+z*z/(2*n[0]))/den,half=z*Math.sqrt(pc*(1-pc)/n[0]+z*z/(4*n[0]*n[0]))/den;assert.deepEqual(control.interval,[round(mid-half),round(mid+half)],'the control’s Wilson interval')
 assert.equal(r.lift.underpowered,false);assert.equal(cheaper.verdict,'beats control');assert.ok(cheaper.probabilityBeatsControl>0.99)
 assert.equal(r.null.underpowered,false);assert.equal(r.null.variants[1].verdict,'no difference','the null test never reaches significance')
 assert.equal(r.skew.sampleRatioMismatch,true);assert.ok(r.skew.sampleRatioP<0.01)
 const html=await (await a.request(`/app/sites/${id}?section=report&period=today`,owner)).text()
 for(const text of ['data-experiment="lift"','data-variant="cheaper" data-verdict="beats control"','data-variant="b" data-verdict="no difference"','data-srm'])assert.ok(html.includes(text),text)
 // The script: vane('experiment', ...) calls back with the page load's variant after its pageview, and reports the exposure.
 const {context}=await browse(t,a,{'https://fern.example/pricing':`<!doctype html><title>Pricing</title><script>window.vane=window.vane||function(){(vane.q=vane.q||[]).push(arguments)};vane('experiment','lift',v=>{document.body.dataset.variant=v})</script><script src="${a.origin}/vane.js" data-site="${id}"></script>`}),tab=await context.newPage()
 const exposed=tab.waitForResponse(r=>new URL(r.url()).pathname==='/api/vane/exposure');await tab.goto('https://fern.example/pricing');const response=await exposed
 assert.equal(response.status(),202);const page=JSON.parse(response.request().postData()).page,stored=(await a.dump()).vane_exposures.find(x=>x.page_id===id+':'+page&&x.experiment==='lift');assert.equal(await tab.evaluate(()=>document.body.dataset.variant),stored.variant,'the page shows the variant the server recorded')
 assert.equal((await a.post('/api/vane/exposure',{page:crypto.randomUUID(),siteId:id,experiment:'lift',consent:'not-required'},'',{origin:'https://fern.example'})).status,404)
 assert.equal((await a.post('/api/vane/exposure',{page:crypto.randomUUID(),siteId:id,experiment:'lift',variant:'cheaper',consent:'not-required'},'',{origin:'https://fern.example'})).status,400,'the variant is never taken from the request')
})
test('CONV-009 a click on #book-demo, a contact form, a visible pricing table and a docs pageview defined in the app, previewed against the live page and approved, arrive as custom events with no site code change',async t=>{
 const a=await withApp(t),owner={headers:{cookie:a.owner}},id=await a.addSite({paths:[]})
 const html=`<!doctype html><title>Fern</title><button id="book-demo" class="cta">Book a demo</button><form class="contact" action="/" onsubmit="return false"><button>Send</button></form><div style="height:3000px"></div><section id="pricing">Pricing</section><script src="${a.origin}/vane.js" data-site="${id}"></script>`
 a.fixtureSites['https://fern.example']=()=>new Response(html,{headers:{'content-type':'text/html'}})
 // Preview: the selector is run over the live page; nothing is stored, and only owners and administrators preview.
 const preview=await a.form({operation:'event.preview',siteId:id,selector:'#book-demo',path:'/'},a.owner),shown=await preview.text()
 assert.equal(preview.status,200);assert.ok(shown.includes('data-preview-total="1"')&&shown.includes('<code>&lt;button id="book-demo" class="cta"&gt;</code> Book a demo'),'the matched element is shown')
 assert.ok((await (await a.form({operation:'event.preview',siteId:id,selector:'.missing',path:'/'},a.owner)).text()).includes('data-preview-total="0"'))
 assert.equal((await a.form({operation:'event.preview',siteId:id,selector:'#x{}',path:'/'},a.owner)).status,400,'an invalid selector is refused')
 assert.equal((await a.form({operation:'team.invite',email:'viewer@example.test',role:'viewer',scope:'all'},a.owner)).status,303);assert.equal((await a.form({operation:'event.preview',siteId:id,selector:'#book-demo',path:'/'},await a.accept('viewer@example.test'))).status,403)
 // Defined in the settings and applied only once the owner approves (APPROVE-001).
 const input={siteId:id,name:'Fern Studio',origin:'https://fern.example',paths:[],goals:{},consent:'not-required',eventDefinitions:'Book demo = click #book-demo\nLead = submit form.contact\nPricing seen = visible #pricing\nDocs = pageview /docs/**'}
 assert.equal((await a.post('/api/vane/commands',{command:'site.configure',input:{...input,eventDefinitions:'Book demo = hover #book-demo'}},a.owner)).status,400)
 const proposed=await (await a.post('/api/vane/commands',{command:'site.configure',input},a.owner)).json(),config=async()=>(await a.request('/api/vane/config/'+id,{headers:{origin:'https://fern.example'}})).json()
 assert.deepEqual((await config()).eventDefinitions,[],'nothing is live before approval')
 assert.equal((await a.form({operation:'proposal.approve',id:proposed.id},a.owner)).status,303);assert.equal((await config()).eventDefinitions.length,4)
 // The live page, unchanged: each interaction arrives as its custom event.
 const {context}=await browse(t,a,{'https://fern.example/':html}),tab=await context.newPage(),names=[]
 tab.on('request',r=>{if(new URL(r.url()).pathname==='/api/vane/custom')names.push(JSON.parse(r.postData()).name)})
 const custom=()=>tab.waitForResponse(r=>new URL(r.url()).pathname==='/api/vane/custom'&&r.status()===202),loaded=tab.waitForResponse(r=>new URL(r.url()).pathname==='/api/vane/collect');await tab.goto('https://fern.example/');await loaded
 for(const act of [()=>tab.getByRole('button',{name:'Book a demo'}).click(),()=>tab.getByRole('button',{name:'Send'}).click(),()=>tab.locator('#pricing').scrollIntoViewIfNeeded(),()=>tab.evaluate(()=>history.pushState({},'','/docs/intro'))]){const sent=custom();await act();await sent}
 // The pushState to /docs/intro is a new pageview, so the still-visible pricing table counts once more for it.
 for(let i=0;i<50&&names.length<5;i++)await tab.waitForTimeout(100);await tab.waitForTimeout(300);assert.deepEqual(names,['Book demo','Lead','Pricing seen','Docs','Pricing seen'])
 const day=(await a.dump()).vane_events[0].day,summary=await (await a.request(`/api/vane/summary?siteId=${id}&from=${day}&to=${new Date(Date.parse(day)+86400000).toISOString().slice(0,10)}`,owner)).json()
 assert.deepEqual(summary.customEvents.map(r=>[r.name,r.events]).sort(),[['Book demo',1],['Docs',1],['Lead',1],['Pricing seen',2]])
 assert.ok((await (await a.request(`/app/sites/${id}?section=settings`,owner)).text()).includes('Book demo = click #book-demo'))
})
test('the event selector preview loads only pages on the site\'s registered origins',async t=>{
 const a=await withApp(t),id=await a.addSite({paths:[]})
 a.fixtureSites['https://fern.example']=()=>new Response('<p id="note">Fern page</p>',{headers:{'content-type':'text/html'}})
 a.fixtureSites['https://unregistered.example']=()=>new Response('<p id="note">Unregistered page</p>',{headers:{'content-type':'text/html'}})
 const preview=path=>a.form({operation:'event.preview',siteId:id,selector:'#note',path},a.owner)
 const own=await preview('/pricing');assert.equal(own.status,200);assert.ok((await own.text()).includes('Fern page'))
 for(const path of ['//unregistered.example/private','/\\unregistered.example/private','/\\/unregistered.example/private']){const r=await preview(path);assert.equal(r.status,400,path);assert.ok(!(await r.text()).includes('Unregistered page'),path)}
 assert.ok(a.egress.every(url=>new URL(url).hostname!=='unregistered.example'),'no request leaves for another host')
})
test('DASH-007 restricted matches refuse unsupported patterns visibly at every filter door and keep whole visits',async t=>{
 const a=await withApp(t),owner={headers:{cookie:a.owner}},id=await a.addSite({paths:[]})
 for(const [n,path] of ['/'+'a'.repeat(40)+'!','/aaaaa','/blog/a1'].entries())assert.equal((await a.post('/api/vane/collect',a.event(id,{path}),'',{origin:'https://fern.example','cf-connecting-ip':'203.0.113.'+(n+1),'user-agent':DESKTOP_CHROME})).status,202)
 // A backtracking engine takes exponential time on the long path for the first pattern and each long wildcard; each request is bounded.
 const summary=filter=>a.request(`/api/vane/summary?siteId=${id}&filter=${encodeURIComponent(filter)}`,{...owner,signal:AbortSignal.timeout(10000)})
 for(const [filter,visits] of [['page:matches:^/(a+)+$',1],['page:matches:^/(a|aa)+!$',1],['page:matches:^/a{2,}',2],['page:matches:/blog/[a-z]\\d$',1],['page:matches:(?:a|b)1',1],['page:matches:^/$',0],['page:is:/aa*',2],['page:is:/*a*a*a*a*a*a*a*a*a*a*b',0],['page:is_not:/*a*a*a*a*a*a*a*a*a*a*b',3],['page:is:/**a**a**a**a**a**a**a**a**a**a**b',0]]){const r=await summary(filter).catch(error=>assert.fail(`${filter} gave no answer within 10 s (${error.name})`));assert.equal(r.status,200,filter);assert.equal((await r.json()).visits,visits,filter)}
 const reason='Write matches as a valid regular expression without backreferences or lookaround, such as ^/blog/.'
 const valid='page:matches:^/(a+)+$',{context}=await browse(t,a)
 await context.addCookies(a.owner.split('; ').map(pair=>{const i=pair.indexOf('=');return {name:pair.slice(0,i),value:pair.slice(i+1),url:a.origin}}))
 const tab=await context.newPage(),report=`${a.origin}/app/sites/${id}?section=report`
 // A matching page keeps the other page of its visit, not merely matching rows.
 assert.equal((await a.post('/api/vane/collect',a.event(id,{path:'/kept-companion'}),'',{origin:'https://fern.example','cf-connecting-ip':'203.0.113.2','user-agent':DESKTOP_CHROME})).status,202)
 assert.deepEqual(await (await summary(valid)).json().then(r=>[r.visits,r.pageviews,r.pages.map(p=>p.label).sort()]),[1,2,['/aaaaa','/kept-companion']])
 for(const width of [1440,390]){
  await tab.setViewportSize({width,height:960})
  for(const [name,pattern] of [['backreference','^/(a)\\1'],['lookaround','^/a(?=a)']]){
   const filter='page:matches:'+pattern,api=await summary(filter)
   assert.equal(api.status,400);assert.equal((await api.json()).message,reason)
   const before=await a.archive()
   await tab.goto(report)
   await tab.getByLabel('Filter dimension').selectOption('page');await tab.getByLabel('Filter comparison').selectOption('matches');await tab.getByLabel('Filter value').fill(pattern)
   const [refused]=await Promise.all([tab.waitForResponse(r=>r.request().isNavigationRequest()),tab.getByRole('button',{name:'Add filter',exact:true}).click()])
   assert.equal(refused.status(),400);assert.equal(await tab.getByRole('alert').textContent(),reason)
   if(process.env.VANE_SCREEN_DIR){await mkdir(process.env.VANE_SCREEN_DIR,{recursive:true});await tab.screenshot({path:`${process.env.VANE_SCREEN_DIR}/filter-${name}-${width}.png`})}
   await tab.goto(report+'&filter='+encodeURIComponent(valid))
   await tab.getByLabel('Segment name').fill('Refused pattern')
   // Submit the real save form with an unsupported value, as a stale client could.
   await tab.locator('form:has(button:text-is("Save as segment")) input[name="filters"]').evaluate((input,value)=>{input.value=value},filter)
   const [save]=await Promise.all([tab.waitForResponse(r=>r.request().method()==='POST'),tab.getByRole('button',{name:'Save as segment',exact:true}).click()])
   assert.equal(save.status(),400);assert.equal(await tab.getByRole('alert').textContent(),reason)
   assert.deepEqual((await a.archive()).payload.tables.vane_segments,before.payload.tables.vane_segments,'refusal saves no segment')
   if(process.env.VANE_SCREEN_DIR)await tab.screenshot({path:`${process.env.VANE_SCREEN_DIR}/segment-${name}-${width}.png`})
  }
  await tab.goto(report+'&filter='+encodeURIComponent(valid))
  await tab.getByLabel('Segment name').fill('Linear whole visits')
  const [saved]=await Promise.all([tab.waitForResponse(r=>r.request().method()==='POST'),tab.getByRole('button',{name:'Save as segment',exact:true}).click()])
  assert.equal(saved.status(),303)
  const segment=new URL(saved.headers().location,a.origin).searchParams.get('segment')
  const r=await (await a.request(`/api/vane/summary?siteId=${id}&segment=${segment}`,owner)).json()
  assert.deepEqual([r.visits,r.pageviews],[1,2])
  await tab.goto(report+'&segment='+segment)
  assert.equal(await tab.locator('[data-segment-applied]').textContent(),'Segment: Linear whole visits.')
  assert.equal(await tab.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
  if(width===390){const menu=tab.locator('summary[aria-label="Menu"]'),tip=tab.locator('#vane-menu-tip')
   await menu.focus();assert.equal(await tip.isVisible(),true)
   await menu.evaluate(e=>e.blur());await tab.mouse.move(0,0);await menu.hover();await tab.waitForTimeout(350);assert.equal(await tip.isVisible(),true)
  }
  if(process.env.VANE_SCREEN_DIR)await tab.screenshot({path:`${process.env.VANE_SCREEN_DIR}/filter-linear-${width}.png`})
 }

})
test('CONV-016 a goal written /thanks converts on /thanks/ as a statically hosted site serves it, and a site with no visit yet shows its script on the report',async t=>{
 const a=await withApp(t),owner={headers:{cookie:a.owner}},id=await a.addSite({paths:[],goals:{contact:'/contact'}})
 const before=await (await a.request(`/app/sites/${id}?section=report`,owner)).text()
 assert.ok(before.includes('data-install-hint')&&before.includes('/vane.js')&&before.includes(id),'the report of a site awaiting its first visit shows the script')
 for(const path of ['/contact/','/about/'])assert.equal((await a.post('/api/vane/collect',a.event(id,{path,source:undefined,campaign:undefined}),'',{origin:'https://fern.example','cf-connecting-ip':'203.0.113.9','user-agent':'Synthetic Browser 5'})).status,202)
 assert.equal((await (await a.request(`/api/vane/summary?siteId=${id}`,owner)).json()).goals,1,'one visit to /contact/ converts the goal')
 assert.ok(!(await (await a.request(`/app/sites/${id}?section=report`,owner)).text()).includes('data-install-hint'),'the script hint goes once a visit arrives')
})
test('SITE-002 a marketer adds a site by typing its domain: the name defaults, www counts too, and approving opens the report with the script',async t=>{
 const a=await withApp(t),owner={headers:{cookie:a.owner}}
 const prepared=await a.form({operation:'site.prepare',name:'',origin:'Justevery.example/',goals:'contact=/contact',consent:'not-required'},a.owner)
 assert.equal(prepared.status,303,await prepared.text())
 const proposal=(await (await a.request('/api/vane/proposals',owner)).json()).find(p=>p.state==='pending'&&p.command==='site.create')
 const payload=JSON.parse(proposal.payload_json)
 assert.deepEqual([payload.name,payload.origin,payload.config.origins],['justevery.example','https://justevery.example',['https://www.justevery.example']])
 assert.ok((await (await a.request('/app',owner)).text()).includes('Review proposed changes (1)'),'only the pending change is counted')
 assert.match(await (await a.request('/app?section=approvals',owner)).text(),/Counted paths<\/dt><dd>Every page</,'an empty include list reads as every page')
 const approved=await a.form({operation:'proposal.approve',id:proposal.id},a.owner)
 const location=approved.headers.get('location')
 assert.ok(location.includes(`/app/sites/${payload.siteId}`)&&!location.includes('section=approvals'),location)
 assert.ok((await (await a.request(location,owner)).text()).includes('data-install-hint'),'the new site opens on its report with the script to install')
 assert.ok(!(await (await a.request('/app',owner)).text()).includes('Review proposed changes'),'decided changes are not counted as waiting')
 // Beside every approve button the owner reads what a change takes away and where the site's address moves.
 const {origins:_,...rest}=payload.config
 assert.equal((await a.post('/api/vane/commands',{command:'site.configure',input:{siteId:payload.siteId,name:payload.name,origin:'https://just.example',config:rest}},await a.invite('admin@example.test','admin'))).status,201)
 for(const path of ['/app?section=approvals',`/app/sites/${payload.siteId}`]){const page=await (await a.request(path,owner)).text();assert.match(page,/Address<\/dt><dd>https:\/\/justevery\.example → https:\/\/just\.example</,path);assert.match(page,/Extra allowed addresses<\/dt><dd>https:\/\/www\.justevery\.example → None</,path)}
})
