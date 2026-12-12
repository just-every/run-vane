import test from 'node:test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { assert, installation, browse } from './vane-helpers.mjs'
async function json(response,status=200){assert.equal(response.status,status,await response.clone().text());return response.json()}
const draft=(siteId)=>({siteId,from:'2026-10-05',to:'2026-10-12',title:'Review pricing CTA',effect:'Improve native signup conversion',guardrail:'Keep page loading and consent stable',measurement:'An experiment with a confidence interval',target:'pane'})
test('Agent drafts preserve the review plan and refuse every unavailable shipping destination and unauthorized caller',async t=>{
 const a=await installation();t.after(()=>a.close());const id=await a.addSite(),viewer=await a.invite('synthetic-vane-1@example.test','member')
 const made=await json(await a.post('/api/vane/agent/draft',draft(id),a.owner),201)
 assert.equal(made.state,'draft-only');assert.equal(made.guardrail,draft(id).guardrail)
 const list=await json(await a.request('/api/vane/agent/work?'+new URLSearchParams({siteId:id,id:made.id}),{headers:{cookie:a.owner}}));assert.equal(list[0].measurement,draft(id).measurement)
 for(const target of ['pane','github','ads','webflow','mango']){const r=await json(await a.post('/api/vane/agent/ship',{siteId:id,id:made.id,target,approved:true},a.owner),409);assert.equal(r.error,'grant_unavailable')}
 assert.equal((await a.post('/api/vane/agent/draft',draft(id),viewer)).status,403)
 assert.equal((await a.post('/api/vane/agent/draft',draft(id))).status,401)
 assert.equal((await a.request('/api/vane/agent/work?siteId='+id,{headers:{cookie:viewer}})).status,403)
 assert.equal((await a.post('/api/vane/agent/draft',{...draft(id),token:'synthetic-vane-2'},a.owner)).status,400)
 assert.equal(a.egress.filter(u=>!u.startsWith('https://api.resend.com')).length,0)
})
test('Redirect authority stays revoked after the primary origin or owner changes and returns', async t => {
 const a = await installation()
 t.after(() => a.close())
 const [origin, source, destination] = ['https://fern.example', '/pricng', '/pricing']
 const from = '2026-10-05', to = '2026-10-06'
 await a.clock(Date.parse(from + 'T12:00:00Z'))
 const siteId = await a.addSite({ autoEvents: ['404'] })
 for (let i = 0; i < 2; i++) {
  const recorded = await a.post('/api/vane/event', {
   siteId, id: crypto.randomUUID(), kind: '404', prop: source, consent: 'not-required',
  }, '', { origin })
  assert.equal(recorded.status, 202, await recorded.text())
 }
 a.fixtureSites[origin] = request => {
  assert.equal(request.method, 'GET')
  assert.equal(request.headers.has('authorization'), false)
  assert.equal(request.headers.has('cookie'), false)
  const path = new URL(request.url).pathname
  assert.ok([source, destination].includes(path))
  return new Response(null, { status: path === source ? 404 : 200 })
 }
 const { connection, credential } = await json(await a.post('/api/vane/proxy-connections', {
  operation: 'proxy.create', siteId, hostname: 'fern.example', mode: 'external',
 }, a.owner))
 const prepare = async () => json(await a.post('/api/vane/agent/draft', {
  siteId, source, destination, connectionId: connection.id, target: 'nextjs', from, to,
 }, a.owner), 201)
 const approve = (draft, session = a.owner) => a.post('/api/vane/agent/ship', {
  siteId, id: draft.id, target: 'nextjs', approved: true,
 }, session)
 const original = await prepare()
 await json(await approve(original))
 const rules = async () => json(await a.request('/api/vane/proxy/' + connection.id + '/redirects', {
  headers: { authorization: 'Bearer ' + credential },
 }))
 assert.deepEqual(await rules(), [{ source, destination }])
 const [site] = await json(await a.request('/api/vane/sites', { headers: { cookie: a.owner } }))
 const changeOrigin = async origin => {
  const proposal = await json(await a.post('/api/vane/commands', {
   command: 'site.configure', input: { siteId, name: site.name, origin, config: site.config },
  }, a.owner), 201)
  assert.equal((await a.form({ operation: 'proposal.approve', id: proposal.id }, a.owner)).status, 303)
 }
 await changeOrigin('https://moved.example')
 assert.deepEqual(await rules(), [])
 await changeOrigin(origin)
 assert.deepEqual(await rules(), [], 'Restoring the original hostname must not restore its approvals')
 const draft = await prepare()
 await json(await approve(draft))
 assert.deepEqual(await rules(), [{ source, destination }])

 const nextEmail = 'redirect-owner@example.test', formerEmail = 'owner@example.test'
 await a.invite(nextEmail, 'admin')
 const people = new Map((await a.dump()).oa_operators.map(person => [person.email, person.id]))
 const transfer = async (session, fromEmail, toEmail) => {
  assert.equal((await a.post('/auth/step-up', { action: 'owner:transfer', returnTo: '/app?section=team' }, session)).status, 202)
  const message = a.sentMail.findLast(mail => JSON.stringify(mail.to).includes(fromEmail))
  const proof = message.html.match(/href="([^"]*\/auth\/confirm\?token=[^"]+)"/)[1]
  const token = new URL(proof.replaceAll('&amp;', '&'), a.origin).searchParams.get('token')
  assert.equal((await a.post('/auth/confirm', { token }, session)).status, 303)
  assert.equal((await a.form({ operation: 'team.transfer', operatorId: people.get(toEmail), confirm: toEmail }, session)).status, 303)
  assert.equal((await a.post('/auth/magic-link', { email: toEmail })).status, 202)
  return a.accept(toEmail)
 }
 const newOwner = await transfer(a.owner, formerEmail, nextEmail)
 assert.deepEqual(await rules(), [])
 const returningOwner = await transfer(newOwner, nextEmail, formerEmail)
 assert.deepEqual(await rules(), [], 'Returning owners must approve a fresh draft')
 const work = await json(await a.request('/api/vane/agent/work?' + new URLSearchParams({ siteId, id: draft.id }), {
  headers: { cookie: returningOwner },
 }))
 assert.equal(work[0].state, 'revoked')
 assert.equal((await approve(draft, returningOwner)).status, 409)
})
test('Weekly local opportunities cite exact native figures and linked drafts and suppress dismissed types next week',async t=>{
 const a=await installation();t.after(()=>a.close());const id=await a.addSite({paths:['/','/pricing','/guide','/thanks']})
 for(const day of ['2026-10-06','2026-10-13'])for(const path of ['/','/pricing','/guide'])for(let i=0;i<5;i++){
  await a.clock(Date.parse(day+'T12:00:00Z')+i*60000)
  assert.equal((await a.post('/api/vane/collect',a.event(id,{path}),'',{'origin':'https://fern.example','cf-connecting-ip':`198.51.100.${i+1+['/','/pricing','/guide'].indexOf(path)*5}`})).status,202)
 }
 await a.clock(Date.parse('2026-10-20T12:00:00Z'))
 const requestBrief=()=>a.post('/api/vane/agent/brief',{siteId:id,to:'2026-10-12'},a.owner).then(response=>json(response))
 const [r,concurrent]=await Promise.all([requestBrief(),requestBrief()])
 assert.equal(concurrent.id,r.id)
 assert.equal(r.opportunities.length,3);assert.equal(r.shortfall,null)
 for(const o of r.opportunities){assert.equal(o.type,'entry-exit');assert.deepEqual(o.figures,{entries:5,exits:5});const linked=await json(await a.request(o.draft,{headers:{cookie:a.owner}}));assert.equal(linked[0].id,o.draftId);assert.equal(linked[0].state,'draft-only')}
 const repeat=await requestBrief()
 assert.equal(repeat.id,r.id);assert.equal(repeat.siteId,id)
 assert.deepEqual(repeat.opportunities,r.opportunities)
 await json(await a.post('/api/vane/agent/dismiss',{siteId:id,type:'entry-exit'},a.owner))
 const dismissed=await requestBrief()
 assert.equal(dismissed.id,r.id);assert.deepEqual(dismissed.opportunities,[])
 for(const o of r.opportunities)assert.ok(!JSON.stringify(dismissed).includes(o.draftId))
 const next=await json(await a.post('/api/vane/agent/brief',{siteId:id,to:'2026-10-19'},a.owner));assert.equal(next.opportunities.length,0);assert.match(next.shortfall,/Fewer than three/)
 const archive=await a.archive();assert.equal(archive.payload.tables.vane_agent_dismissals.length,1);assert.ok(archive.payload.tables.vane_agent_work.length>=5)
 const erased=await json(await a.post('/api/vane/commands',{command:'history.erase',input:{siteId:id}},a.owner),201);assert.equal((await a.form({operation:'proposal.approve',id:erased.id},a.owner)).status,303)
 assert.equal((await a.dump()).vane_agent_work.length,0);assert.equal((await a.dump()).vane_agent_dismissals.length,1)
})
test('Result assessment refuses local drafts as shipped changes',async t=>{
 const a=await installation();t.after(()=>a.close());const id=await a.addSite();await a.clock(Date.parse('2026-10-20T12:00:00Z'))
 const made=await json(await a.post('/api/vane/agent/draft',draft(id),a.owner),201)
 const r=await json(await a.post('/api/vane/agent/measure',{siteId:id,fixId:made.id,from:'2026-10-12',to:'2026-10-19',comparedFrom:'2026-10-05',comparedTo:'2026-10-12'},a.owner),409);assert.equal(r.error,'change')
})

test('A tagged newsletter above its site average produces one local resend draft linked from the owner’s weekly report',async t=>{
 const a=await installation();t.after(()=>a.close())
 const id=await a.addSite({paths:[],timeZone:'America/New_York'}),otherSite=await a.addSite({name:'Other business',origin:'https://other.example'})
 const owner={headers:{cookie:a.owner}},viewer=await a.invite('reader@example.test','member')
 await a.clock(Date.parse('2026-10-06T12:00:00Z'))
 const schedule={operation:'report.subscribe',siteId:id,frequency:'weekly',weekday:'1',hour:'8'}
 assert.equal((await a.form(schedule,a.owner)).status,303)
 assert.equal((await a.form({...schedule,email:'stakeholder@example.test'},a.owner)).status,303)
 const newsletter='october-news <fall>'
 let visitor=0
 for(const {campaign,medium,visits,conversions} of [
  {campaign:newsletter,medium:'email',visits:5,conversions:4},
  {campaign:newsletter,medium:'cpc',visits:2,conversions:0},
  {campaign:'paid-offer',medium:'cpc',visits:5,conversions:4},
  {campaign:'slow-news',medium:'newsletter',visits:5,conversions:0},
  {campaign:null,medium:'email',visits:3,conversions:3},
 ])for(let i=0;i<visits;i++){
  const headers={origin:'https://fern.example','cf-connecting-ip':`198.51.100.${++visitor}`},at=Date.parse('2026-10-06T13:00:00Z')+visitor*60000
  await a.clock(at)
  assert.equal((await a.post('/api/vane/collect',a.event(id,{path:'/campaign',campaign,utm:{medium}}),'',headers)).status,202)
  if(i<conversions){
   await a.clock(at+1000)
   assert.equal((await a.post('/api/vane/collect',a.event(id,{path:'/thanks'}),'',headers)).status,202)
  }
 }
 const before=a.sentMail.length
 await a.clock(Date.parse('2026-10-12T12:01:00Z'));await a.scheduled()
 const work=()=>a.request('/api/vane/agent/work?siteId='+id,owner).then(json)
 const records=await work(),brief=records.find(w=>w.kind==='brief'),resends=brief.opportunities.filter(o=>o.resend)
 assert.equal(resends.length,1)
 const [opportunity]=resends,[saved]=await json(await a.request(opportunity.draft,owner))
 assert.equal(saved.state,'draft-only')
 assert.equal(saved.target,'mango')
 assert.deepEqual(saved.figures,{visits:5,conversions:4,rate:80,siteRate:55})
 const sendAt=Date.parse('2026-10-15T13:00:00Z')
 assert.deepEqual(saved.resend,opportunity.resend)
 assert.equal(saved.resend.campaign,newsletter)
 assert.equal(saved.resend.timeZone,'America/New_York')
 assert.equal(saved.resend.sendAt,sendAt)
 assert.match(saved.resend.audience,/only recipients of the original campaign with no recorded open/)
 assert.match(saved.resend.audience,/Exclude unsubscribed and suppressed addresses/)
 assert.deepEqual(await json(await a.request('/api/vane/agent/work?'+new URLSearchParams({siteId:otherSite,id:saved.id}),owner)),[])
 assert.equal((await a.request(opportunity.draft,{headers:{cookie:viewer}})).status,403)

 const mails=a.sentMail.slice(before)
 assert.deepEqual(mails.map(m=>m.to[0]).sort(),['owner@example.test','stakeholder@example.test'])
 assert.ok(mails.every(m=>m.subject.includes('weekly report, ')))
 const ownerMail=mails.find(m=>m.to[0]==='owner@example.test'),otherMail=mails.find(m=>m.to[0]==='stakeholder@example.test')
 const link=ownerMail.text.match(/Review newsletter resend draft: (\S+)/)?.[1]
 const reviewPath=`/app/sites/${id}?section=settings&brief=${brief.id}&resend=${saved.id}#newsletter-resend-${saved.id}`
 assert.equal(link,a.origin+reviewPath)
 assert.ok(ownerMail.html.includes(`href="${link.replaceAll('&','&amp;')}">Review newsletter resend draft</a>`))
 assert.doesNotMatch(otherMail.text+otherMail.html,/newsletter-resend-|Review newsletter resend draft/)
 assert.doesNotMatch(await (await a.request(reviewPath.split('#')[0],{headers:{cookie:viewer}})).text(),/newsletter-resend-|october-news/)

 await a.scheduled()
 await a.clock(sendAt+60000);await a.scheduled()
 assert.deepEqual((await work()).filter(w=>w.kind==='draft'&&w.resend).map(w=>w.id),[saved.id])
 assert.equal(a.sentMail.length,before+2,'only the two weekly reports were sent')

 const {context}=await browse(t,a)
 const {pathname,search,hash}=new URL(link)
 const page=await context.newPage(),review=page.locator(hash)
 const signInRedirect=await a.request(pathname+search)
 assert.equal(signInRedirect.status,303)
 const signInUrl=new URL(signInRedirect.headers.get('location'),a.origin)
 assert.equal(signInUrl.pathname,'/signin')
 await page.goto(signInUrl.href)
 const returnTo=await page.locator('form[action="/auth/magic-link"] input[name="returnTo"]').inputValue()
 assert.equal(returnTo,reviewPath)
 const email='owner@example.test'
 assert.equal((await a.post('/auth/magic-link',{email,returnTo})).status,202)
 const signIn=a.sentMail.at(-1).html.match(/href="([^"]*\/auth\/confirm\?token=[^"]+)"/)?.[1]
 assert.ok(signIn,'the owner receives the sign-in email')
 const token=new URL(signIn,a.origin).searchParams.get('token')
 const confirmed=await a.post('/auth/confirm',{token})
 assert.equal(confirmed.status,303)
 assert.equal(confirmed.headers.get('location'),reviewPath)
 await context.addCookies(a.cookieOf(confirmed).split('; ').map(pair=>{const i=pair.indexOf('=');return {name:pair.slice(0,i),value:pair.slice(i+1),url:a.origin}}))
 for(const width of [1440,390]){
  await page.setViewportSize({width,height:1000});await page.goto(link)
  assert.equal(await review.getByRole('heading',{name:`Draft a newsletter resend for ${newsletter}`}).count(),1)
  assert.match(await review.locator('dl').innerText(),/Visits\s+5\s+Converting visits\s+4\s+Conversion rate \(%\)\s+80\s+Site conversion rate \(%\)\s+55/)
  assert.equal(await review.locator('time').innerText(),'Thu, Oct 15, 9:00 AM (America/New_York)')
  assert.match(await review.innerText(),/no recorded open/)
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
 }
 const restored=await installation();t.after(()=>restored.close())
 await json(await restored.post('/api/vane/restore',{archive:await a.archive()},restored.owner))
 assert.deepEqual(await json(await restored.request(opportunity.draft,{headers:{cookie:restored.owner}})),[saved])
 assert.match(await (await restored.request(pathname+search,{headers:{cookie:restored.owner}})).text(),/Draft a newsletter resend for october-news &lt;fall&gt;/)

 await json(await a.post('/api/vane/agent/dismiss',{siteId:id,type:'campaign'},a.owner))
 await page.reload()
 assert.equal(await review.count(),0)
 assert.equal(await page.getByText('This newsletter resend draft is no longer available.').count(),1)
})
test('A verified tracking fix shows the same lift with stable consent and an inconclusive verdict after a consent drop',async t=>{
 const a=await installation();t.after(()=>a.close())
 const origin='http://127.0.0.1:9137',at=(day)=>Date.parse(day+'T12:00:00Z')
 await a.clock(at('2026-10-04'))
 const id=await a.addSite({origin,paths:[],consent:'required',declinedCounter:true,goals:{},customGoals:{signup:{event:'Signup',revenue:false,currency:'USD'}}})
 let fixed=false
 a.fixtureSites[origin]=request=>{
  const path=new URL(request.url).pathname
  if(path==='/robots.txt')return new Response('User-agent: *')
  if(path==='/sitemap.xml')return new Response(`<urlset><url><loc>${origin}/</loc></url></urlset>`)
  return new Response(`<!doctype html><title>Tracking fixture</title>${fixed?`<script defer src="${a.origin}/vane.js" data-site="${id}"></script>`:''}`,{headers:{'content-type':'text/html'}})
 }
 const load=async i=>{
  const event=a.event(id,{consent:'granted'})
  assert.equal((await a.post('/api/vane/collect',event,'',{origin,'cf-connecting-ip':`198.51.100.${i}`})).status,202)
  return event
 }
 async function traffic(day,conversions,declined,visitors=40){
  await a.clock(at(day))
  for(let i=1;i<=visitors;i++){
   const page=await load(i)
   if(i<=conversions)assert.equal((await a.post('/api/vane/custom',{id:crypto.randomUUID(),siteId:id,page:page.id,name:'Signup',consent:'granted'},'',{origin})).status,202)
  }
  for(let i=0;i<declined;i++){
   assert.equal((await a.request('/api/vane/declined/'+id,{method:'POST',headers:{origin},body:''})).status,202)
  }
 }
 await traffic('2026-10-05',10,10)
 await a.clock(at('2026-10-08'))
 const run=await json(await a.post('/api/vane/instrumentation/run',{siteId:id,from:'2026-10-05',to:'2026-10-06'},a.owner))
 const fix=await json(await a.post('/api/vane/instrumentation/prepare',{siteId:id,runId:run.id,confirm:'on'},a.owner),201)
 assert.equal((await a.form({operation:'proposal.approve',id:fix.proposalId},a.owner)).status,303)
 const hook=await a.form({operation:'annotation-hook.create',siteId:id},a.owner)
 assert.equal(hook.status,200)
 const key=(await hook.text()).match(/data-annotation-secret>(vane_ah_[0-9a-f]{64})</)[1]
 const deployedAt=at('2026-10-08')+60000
 await a.clock(deployedAt)
 const deployed=await a.request('/api/vane/annotations',{method:'POST',headers:{authorization:'Bearer '+key,'content-type':'application/json'},
  body:JSON.stringify({siteId:id,id:'measurement-fixture-deployment',kind:'deploy',at:deployedAt,title:'Fixture tracking fix'})})
 assert.equal(deployed.status,201)
 fixed=true
 await a.clock(deployedAt+1000)
 await load(1)
 const verified=await json(await a.post('/api/vane/instrumentation/verify',{siteId:id,fixId:fix.id},a.owner))
 assert.equal(verified.state,'verified',JSON.stringify(verified.missing))
 await traffic('2026-10-12',30,10)
 await traffic('2026-10-19',30,40)
 await traffic('2026-10-26',3,1,4)
 await a.clock(at('2026-10-27'))
 const measure='/api/vane/agent/measure',input={siteId:id,fixId:fix.id,comparedFrom:'2026-10-05',comparedTo:'2026-10-06',from:'2026-10-12',to:'2026-10-13'}
 const viewer=await a.invite('measurement-viewer@example.test','member')
 const other=await a.addSite({origin:'https://other.example'})
 assert.equal((await a.post(measure,input,viewer)).status,403)
 assert.equal((await a.post(measure,input)).status,401)
 assert.equal((await a.post(measure,input,a.owner,{origin:'https://foreign.example'})).status,403)
 assert.equal((await a.form({operation:'instrumentation.measure',...input},viewer)).status,403)
 assert.equal((await a.post(measure,{...input,siteId:other},a.owner)).status,409)
 assert.equal((await a.post(measure,{...input,from:'2026-10-13',to:'2026-10-14'},a.owner)).status,400)
 assert.equal((await a.post(measure,{...input,comparedFrom:'2026-10-12',comparedTo:'2026-10-13',from:'2026-10-19',to:'2026-10-20'},a.owner)).status,400)

 const stable=await json(await a.post(measure,input,a.owner))
 assert.equal(stable.verdict,'measured improvement')
 assert.deepEqual(stable.conversion,{before:{visitors:40,conversions:10},after:{visitors:40,conversions:30},difference:.5})
 assert.deepEqual(stable.interval.map(x=>Number(x.toFixed(3))),[.285,.653])
 assert.deepEqual(stable.guardrails.consent,{status:'measured',before:{accepted:40,declined:10,rate:.8},after:{accepted:40,declined:10,rate:.8}})
 assert.equal(typeof stable.guardrails.bounceRate,'number')
 assert.equal(typeof stable.guardrails.previousBounceRate,'number')

 const submission=await a.form({operation:'instrumentation.measure',...input,from:'2026-10-19',to:'2026-10-20'},a.owner)
 assert.equal(submission.status,303,await submission.clone().text())
 const location=submission.headers.get('location'),dropId=location.split('#measurement-')[1]
 assert.ok(dropId)
 const [drop]=await json(await a.request(`/api/vane/agent/work?siteId=${id}&id=${dropId}`,{headers:{cookie:a.owner}}))
 assert.equal(drop.verdict,'inconclusive because of coverage')
 assert.deepEqual(drop.conversion,stable.conversion)
 assert.deepEqual(drop.interval,stable.interval)
 assert.deepEqual(drop.guardrails.consent.after,{accepted:40,declined:40,rate:.5})
 assert.match(drop.coverageIssues.join(' '),/consent coverage shifted/)
 const small=await json(await a.post(measure,{...input,from:'2026-10-26',to:'2026-10-27'},a.owner))
 assert.equal(small.verdict,'inconclusive because of sample size')

 const settings=await a.request(location.split('#')[0],{headers:{cookie:a.owner}})
 assert.equal(settings.status,200)
 const html=await settings.text(),card=(id)=>html.split(`id="measurement-${id}"`)[1]?.split('</article>')[0]??''
 assert.match(html,/Compare conversion rates/)
 assert.match(card(stable.id),/Measured improvement/)
 const shown=card(dropId)
 for(const text of ['Inconclusive because of coverage','+50.0 percentage points','95% confidence interval','Bounce rate','80.0% (40 accepted, 10 declined) → 50.0% (40 accepted, 40 declined)']) {
  assert.ok(shown.includes(text),text)
 }
 const otherPage=await a.request(`/app/sites/${other}?section=settings`,{headers:{cookie:a.owner}})
 assert.equal(otherPage.status,200)
 assert.doesNotMatch(await otherPage.text(),/data-instrumentation-measurement/)

 const archive=await a.archive(),restored=await installation()
 t.after(()=>restored.close())
 await json(await restored.post('/api/vane/restore',{archive},restored.owner))
 const restoredTables=(await restored.archive()).payload.tables
 assert.deepEqual(restoredTables.vane_agent_work,archive.payload.tables.vane_agent_work)
 assert.deepEqual(restoredTables.vane_instrumentation_fixes,archive.payload.tables.vane_instrumentation_fixes)
 await restored.clock(at('2026-10-27'))
 const replay=await json(await restored.post(measure,input,restored.owner))
 assert.deepEqual(replay.conversion,stable.conversion)
 assert.deepEqual(replay.guardrails,stable.guardrails)
 assert.equal(replay.verdict,stable.verdict)

 // Seed the existing counter close to its storage limit, then reach it through collection.
 await traffic('2026-11-02',30,1)
 await a.inspectDb.prepare("UPDATE vane_exclusions SET count=99999 WHERE site_id=? AND day=? AND reason='consent-declined'").bind(id,'2026-11-02').run()
 assert.equal((await a.request('/api/vane/declined/'+id,{method:'POST',headers:{origin},body:''})).status,202)
 await a.clock(at('2026-11-03'))
 const capped=await json(await a.post(measure,{...input,from:'2026-11-02',to:'2026-11-03'},a.owner))
 assert.equal(capped.verdict,'inconclusive because of coverage')
 assert.deepEqual(capped.guardrails.consent,{status:'unknown'})
 assert.match(capped.coverageIssues.join(' '),/counter reached its limit/)

 const settingsBefore=(await json(await a.request('/api/vane/sites',{headers:{cookie:a.owner}}))).find(site=>site.id===id)
 const proposal=await json(await a.post('/api/vane/commands',{command:'site.configure',input:{
  siteId:id,name:settingsBefore.name,origin,config:{...settingsBefore.config,visitTimeout:15},
 }},a.owner),201)
 assert.equal((await a.form({operation:'proposal.approve',id:proposal.id},a.owner)).status,303)
 await traffic('2026-11-09',30,10)
 await a.clock(at('2026-11-10'))
 const changedDefinition=await json(await a.post(measure,{...input,from:'2026-11-09',to:'2026-11-10'},a.owner))
 assert.deepEqual(changedDefinition.conversion,stable.conversion)
 assert.deepEqual(changedDefinition.guardrails.consent,stable.guardrails.consent)
 assert.equal(changedDefinition.verdict,'inconclusive because of coverage')
 assert.match(changedDefinition.coverageIssues.join(' '),/metric definitions changed/)
})

test('Anomaly pursuit attaches movement evidence, preserves the open item and waits for a person to confirm expected traffic',async t=>{
 const a=await installation();t.after(()=>a.close());const id=await a.addSite(),made={id:'synthetic-vane-3'}
 assert.equal((await a.post('/api/vane/agent/pursue',{siteId:id,itemId:made.id},a.owner)).status,404)
 assert.equal((await a.dump()).vane_follow_items.length,0)
 await a.clock(Date.parse('2026-10-19T10:00:00Z'))
 assert.equal((await a.form({operation:'alert.create',siteId:id,metric:'current',direction:'below',threshold:'1',cooldown:'1'},a.owner)).status,303)
 await a.scheduled();const item=(await a.dump()).vane_follow_items[0];assert.ok(item)
 await a.clock(Date.parse('2026-10-20T10:00:00Z'));const mails=a.sentMail.length
 const pursued=await json(await a.post('/api/vane/agent/pursue',{siteId:id,itemId:item.id,from:'2026-10-12',to:'2026-10-19',comparedFrom:'2026-10-05',comparedTo:'2026-10-12'},a.owner))
 assert.equal(pursued.state,'awaiting-person');assert.equal(a.sentMail.length,mails)
 assert.equal((await a.dump()).vane_follow_items.find(i=>i.id===item.id).state,'open')
 assert.ok((await a.dump()).vane_follow_events.some(e=>e.item_id===item.id&&e.detail.includes(pursued.id)))
 const {context}=await browse(t,a);await context.addCookies(a.owner.split('; ').map(pair=>{const i=pair.indexOf('=');return {name:pair.slice(0,i),value:pair.slice(i+1),url:a.origin}}));const page=await context.newPage()
 const dir=process.env.VANE_SCREENSHOT_DIR;if(dir)await mkdir(dir,{recursive:true})
 for(const width of [1440,390]){await page.setViewportSize({width,height:1000});await page.goto(`${a.origin}/app/sites/${id}?section=settings`);await page.locator('#follow-up').scrollIntoViewIfNeeded();await page.evaluate(()=>scrollBy(0,-110));assert.equal(await page.getByRole('link',{name:'Open investigation evidence'}).getAttribute('href'),`/api/vane/agent/work?siteId=${id}&id=${pursued.id}`);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);const menu=page.locator('summary[aria-label=Menu]');if(await menu.isVisible()){await menu.focus();assert.equal(await page.locator('#vane-menu-tip').evaluate(e=>getComputedStyle(e).visibility),'visible');await menu.blur();await menu.hover();await page.waitForTimeout(100);assert.equal(await page.locator('#vane-menu-tip').evaluate(e=>getComputedStyle(e).visibility),'hidden');await page.waitForTimeout(250);assert.equal(await page.locator('#vane-menu-tip').evaluate(e=>getComputedStyle(e).visibility),'visible')}if(dir)await page.screenshot({path:join(dir,`agent-pursuit-${width}.png`)})}
 assert.equal((await a.form({operation:'follow.resolve',id:item.id,outcome:'expected'},a.owner)).status,303)
 assert.equal((await a.dump()).vane_follow_items.find(i=>i.id===item.id).outcome,'expected')
})

test('Scheduled ended-week briefs review all five opportunity types with exact figures and suppress dismissed types in saved briefs and next week',async t=>{
 const a=await installation({vars:{GOOGLE_CLIENT_ID:'synthetic-vane-1',GOOGLE_CLIENT_SECRET:'synthetic-vane-2'}});t.after(()=>a.close());await a.clock(Date.parse('2026-10-20T12:00:00Z'))
 const id=await a.addSite({paths:[],retainForever:true,goals:{signup:'/thanks'},funnels:[{name:'stalled',steps:['/stall','/missing']}]})
 a.fixtureSites['https://oauth2.googleapis.com']=async()=>Response.json({access_token:'synthetic-vane-3',refresh_token:'synthetic-vane-4',expires_in:3600,scope:'https://www.googleapis.com/auth/webmasters.readonly'})
 a.fixtureSites['https://www.googleapis.com']=async req=>{const url=new URL(req.url);if(url.pathname.endsWith('/sites'))return Response.json({siteEntry:[{siteUrl:'https://fern.example/',permissionLevel:'siteOwner'}]});const q=await req.json(),days=['2026-10-06','2026-10-13'].filter(d=>d>=q.startDate&&d<=q.endDate);return Response.json({rows:days.map(d=>({keys:q.dimensions.map(k=>k==='date'?d:k==='query'?'growth guide':'https://fern.example/slow'),clicks:10,impressions:200,ctr:.05,position:6}))})}
 const begun=await a.form({operation:'search.google.begin',siteId:id},a.owner),state=new URL(begun.headers.get('location')).searchParams.get('state');assert.equal((await a.request('/api/vane/search-console/callback?'+new URLSearchParams({state,code:'synthetic-vane-5'}),{headers:{cookie:a.owner}})).status,303);assert.equal((await a.form({operation:'search.google.property',siteId:id,property:'https://fern.example/'},a.owner)).status,303)
 for(const day of ['2026-10-06','2026-10-13'])for(const [index,path] of ['/slow','/fast','/campaign','/stall'].entries())for(let i=0;i<5;i++){
  const ip=`198.51.100.${index*5+i+1}`,at=Date.parse(day+'T12:00:00Z')+i*60000,event=a.event(id,{path,campaign:path==='/campaign'?'winner':'baseline'});await a.clock(at);assert.equal((await a.post('/api/vane/collect',event,'',{origin:'https://fern.example','cf-connecting-ip':ip})).status,202)
  if(['/slow','/fast','/campaign'].includes(path))assert.equal((await a.post('/api/vane/perf',{siteId:id,id:event.id,lcp:path==='/slow'?4000:1000},'',{origin:'https://fern.example'})).status,202)
  if(['/fast','/campaign'].includes(path)){await a.clock(at+1000);assert.equal((await a.post('/api/vane/collect',a.event(id,{path:'/thanks'}),'',{origin:'https://fern.example','cf-connecting-ip':ip})).status,202)}
 }
 await a.clock(Date.parse('2026-10-12T12:00:00Z'));const mail=a.sentMail.length;await a.scheduled();assert.equal(a.sentMail.length,mail);let work=await json(await a.request('/api/vane/agent/work?siteId='+id,{headers:{cookie:a.owner}})),brief=work.find(w=>w.kind==='brief'&&w.to_day==='2026-10-12');assert.ok(brief);assert.equal(brief.opportunities.length,5);assert.deepEqual(new Set(brief.opportunities.map(o=>o.type)),new Set(['entry-exit','campaign','slow-page','search','funnel']));
 const of=type=>brief.opportunities.find(o=>o.type===type);assert.deepEqual(of('campaign').figures,{visits:5,conversions:5,rate:100,siteRate:50});assert.deepEqual(of('slow-page').figures,{measured:5,lcpMilliseconds:4000,visits:5,conversions:0,rate:0,peerVisits:10,peerConversions:10,peerRate:100});assert.deepEqual(of('search').figures,{clicks:10,impressions:200,position:6,ctr:.05});assert.deepEqual(of('funnel').figures,{entered:5,reached:0});assert.deepEqual(of('entry-exit').figures,{entries:5,exits:5});
 for(const o of brief.opportunities){const linked=await json(await a.request(o.draft,{headers:{cookie:a.owner}}));assert.equal(linked[0].id,o.draftId);assert.equal(linked[0].state,'draft-only')}
 await a.scheduled();work=await json(await a.request('/api/vane/agent/work?siteId='+id,{headers:{cookie:a.owner}}));assert.equal(work.filter(w=>w.kind==='brief'&&w.to_day==='2026-10-12').length,1)
 const {context}=await browse(t,a);await context.addCookies(a.owner.split('; ').map(pair=>{const i=pair.indexOf('=');return {name:pair.slice(0,i),value:pair.slice(i+1),url:a.origin}}));const page=await context.newPage(),dir=process.env.VANE_SCREEN_DIR;if(dir)await mkdir(dir,{recursive:true});
 for(const width of [1440,390]){await page.setViewportSize({width,height:1000});await page.goto(`${a.origin}/app/sites/${id}?section=settings`);await page.getByRole('heading',{name:'Weekly growth briefs',exact:true}).scrollIntoViewIfNeeded();for(const type of ['entry-exit','campaign','slow-page','search','funnel'])assert.equal(await page.getByRole('button',{name:'Dismiss '+type,exact:true}).count(),1);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);if(dir)await page.screenshot({path:join(dir,`growth-all-${width}.png`)});for(const title of brief.opportunities.map(o=>o.title)){await page.getByRole('heading',{name:title,exact:true}).scrollIntoViewIfNeeded();if(dir)await page.screenshot({path:join(dir,`growth-${brief.opportunities.find(o=>o.title===title).type}-${width}.png`)})}}
 const briefId=brief.id, originalDrafts=brief.opportunities.map(o=>o.draftId)
 // The Settings form must stop raising dismissed types even in an already saved week.
 for(const [index,type] of ['entry-exit','campaign','slow-page','search','funnel'].entries()){
  assert.equal((await a.form({operation:'agent.dismiss',siteId:id,type},a.owner)).status,303)
  const saved=await json(await a.request('/api/vane/agent/work?'+new URLSearchParams({siteId:id,id:briefId}),{headers:{cookie:a.owner}}))
  assert.equal(saved[0].opportunities.length,4-index);assert.equal(saved[0].opportunities.some(o=>o.type===type),false)
  if(index>=2)assert.match(saved[0].shortfall,/Fewer than three/)
  else assert.equal(saved[0].shortfall,null)
 }
 const repeated=await json(await a.post('/api/vane/agent/brief',{siteId:id,to:'2026-10-12'},a.owner));assert.equal(repeated.id,briefId);assert.deepEqual(repeated.opportunities,[]);assert.match(repeated.shortfall,/Fewer than three/)
 for(const width of [1440,390]){
  await page.setViewportSize({width,height:1000});await page.goto(`${a.origin}/app/sites/${id}?section=settings`);await page.getByRole('heading',{name:'Weekly growth briefs',exact:true}).scrollIntoViewIfNeeded()
  for(const type of ['entry-exit','campaign','slow-page','search','funnel'])assert.equal(await page.getByRole('button',{name:'Dismiss '+type,exact:true}).count(),0)
  assert.equal(await page.getByText(/Fewer than three supported opportunities/).count(),1)
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
  if(dir)await page.screenshot({path:join(dir,`growth-dismissed-${width}.png`)})
  const menu=page.locator('summary[aria-label=Menu]')
  if(await menu.isVisible()){
   await menu.focus();assert.equal(await page.locator('#vane-menu-tip').evaluate(e=>getComputedStyle(e).visibility),'visible');if(dir)await page.screenshot({path:join(dir,`growth-menu-focus-${width}.png`)})
   await menu.blur();await menu.hover();await page.waitForTimeout(100);assert.equal(await page.locator('#vane-menu-tip').evaluate(e=>getComputedStyle(e).visibility),'hidden');await page.waitForTimeout(250);assert.equal(await page.locator('#vane-menu-tip').evaluate(e=>getComputedStyle(e).visibility),'visible');if(dir)await page.screenshot({path:join(dir,`growth-menu-hover-${width}.png`)})
  }
 }
 const stored=(await a.dump()).vane_agent_work;assert.equal(JSON.parse(stored.find(w=>w.id===briefId).payload_json).opportunities.length,5);for(const draftId of originalDrafts)assert.ok(stored.some(w=>w.id===draftId))
 await a.clock(Date.parse('2026-10-19T12:00:00Z'));await a.scheduled();work=await json(await a.request('/api/vane/agent/work?siteId='+id,{headers:{cookie:a.owner}}));brief=work.find(w=>w.kind==='brief'&&w.to_day==='2026-10-19');assert.deepEqual(brief.opportunities,[]);assert.match(brief.shortfall,/Fewer than three/)
})
