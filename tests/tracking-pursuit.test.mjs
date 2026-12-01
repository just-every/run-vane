import test from 'node:test'
import { assert, installation } from './vane-helpers.mjs'

async function json(response,status=200){
 assert.equal(response.status,status,await response.clone().text())
 return response.json()
}

test('Scheduled silent-site pursuit contacts the assigned teammate once, reminds once, and closes only after verified recovery',async t=>{
 const a=await installation();t.after(()=>a.close())
 // Approval uses wall time. Put the fixture in a future spring, clear of the US holidays checked by the baseline.
 const april=new Date(Date.UTC(new Date().getUTCFullYear()+1,3,1))
 const outage=Date.UTC(april.getUTCFullYear(),3,22+(8-april.getUTCDay())%7)
 const date=offset=>new Date(outage+offset*86400000).toISOString().slice(0,10)
 const at=(offset,time)=>date(offset)+'T'+time+':00Z'
 const clock=when=>a.clock(Date.parse(when))
 const tick=async (offset,time)=>{await clock(at(offset,time));assert.equal((await a.scheduled()).outcome,'ok')}
 await clock(at(-45,'12:00'))
 const id=await a.addSite({name:'Fern',paths:['/','/pricing'],goals:{},consent:'required',declinedCounter:true})
 const otherOrigin='https://other.example',other=await a.addSite({name:'Other',origin:otherOrigin})
 const developer='developer@example.test',outsider='other-developer@example.test'
 const invite=async (email,siteId)=>{
  assert.equal((await a.form({operation:'team.invite',email,role:'analyst',scope:'chosen',['site_'+siteId]:'on'},a.owner)).status,303)
  return a.accept(email)
 }
 const teammate=await invite(developer,id),otherTeammate=await invite(outsider,other)
 const account=async email=>(await a.dump()).oa_operators.find(person=>person.email===email).id
 const trackingAssignee=await account(developer)
 assert.equal((await a.form({operation:'agency.client.create',name:'Other Company'},a.owner)).status,303)
 const clientId=(await json(await a.request('/api/vane/agency',{headers:{cookie:a.owner}}))).clients[0].id
 assert.equal((await a.form({operation:'agency.site.assign',siteId:other,clientId},a.owner)).status,303)
 const clientEmail='client@example.test'
 assert.equal((await a.form({operation:'agency.invite',email:clientEmail,clientId},a.owner)).status,303)
 await a.accept(clientEmail)
 const clientOperator=await account(clientEmail)
 // Exercise an older installation whose grant projection predates its client boundary.
 await a.inspectDb.prepare('UPDATE vane_grants SET site_ids=NULL WHERE operator_id=?').bind(clientOperator).run()
 const settings=(siteId=id,cookie=a.owner)=>a.request(`/app/sites/${siteId}?section=settings`,{headers:{cookie}})
 const policy={operation:'follow.policy',siteId:id,remind:'1',escalate:'4',start:'9',end:'17'}
 assert.match(await (await settings()).text(),/name="trackingAssignee"><option value="" selected>Off<\/option>/)
 assert.equal((await a.form({...policy,trackingAssignee},teammate)).status,403)
 assert.equal((await a.form({...policy,trackingAssignee:await account(outsider)},a.owner)).status,400)
 assert.equal((await a.form({...policy,second:clientOperator,trackingAssignee},a.owner)).status,400,'an all-sites grant cannot override an agency boundary')
 assert.equal((await a.form({operation:'alert.create',siteId:id,metric:'silent-site',['person_'+clientOperator]:'on'},a.owner)).status,400)
 assert.equal((await a.form({...policy,trackingAssignee},a.owner)).status,303)
 assert.equal((await a.form(policy,a.owner)).status,303,'the original policy payload remains supported')
 assert.match(await (await settings()).text(),new RegExp(`value="${trackingAssignee}" selected`))

 const load=async (siteId,path='/',origin='https://fern.example')=>{
  assert.equal((await a.collect(a.event(siteId,{path,consent:siteId===id?'granted':'not-required'}),origin)).status,202)
 }
 const decline=async()=>assert.equal((await a.post('/api/vane/declined/'+id,undefined,'',{origin:'https://fern.example'})).status,202)
 const baseline=[-28,-21,-14,-7]
 for(const weekday of [0,2,3,4]){
  for(const offset of baseline){
   await clock(at(offset+weekday,'12:00'))
   await load(id);await load(id,'/pricing')
   if(weekday===3){await decline();await decline()}
   if(weekday===0)await load(other,'/',otherOrigin)
  }
 }
 const alert=async siteId=>assert.equal((await a.form({operation:'alert.create',siteId,metric:'silent-site'},a.owner)).status,303)
 await clock(at(-1,'18:00'))
 await alert(id);await alert(other)
 const hook=await a.form({operation:'annotation-hook.create',siteId:id},a.owner)
 assert.equal(hook.status,200)
 const credential=(await hook.text()).match(/data-annotation-secret>(vane_ah_[0-9a-f]{64})</)[1]
 const deploy=async (when,idempotencyId,title)=>{
  await clock(when)
  return json(await a.post('/api/vane/annotations',{siteId:id,id:idempotencyId,kind:'deploy',at:when,title},'',{authorization:'Bearer '+credential}),201)
 }
 await deploy(at(0,'00:00'),'fixture-break','Removed the tracking tag in the rollout')
 let broken=true
 a.fixtureSites['https://fern.example']=request=>{
  const path=new URL(request.url).pathname
  if(path==='/robots.txt')return new Response('User-agent: *')
  if(path==='/sitemap.xml')return new Response('<urlset><url><loc>https://fern.example/</loc></url><url><loc>https://fern.example/pricing</loc></url></urlset>')
  const tracker=broken&&path==='/'?'':`<script defer src="${a.origin}/vane.js" data-site="${id}"></script>`
  return new Response(`<!doctype html><title>Fixture</title>${tracker}`,{headers:{'content-type':'text/html'}})
 }

 await tick(1,'09:05')
 const work=await json(await a.request('/api/vane/agent/work?siteId='+id,{headers:{cookie:a.owner}}))
 const pursuit=work.find(entry=>entry.kind==='pursuit')
 assert.ok(pursuit)
 const evidenceUrl=`/api/vane/agent/work?siteId=${id}&id=${pursuit.id}`
 const evidence=async ()=>(await json(await a.request(evidenceUrl,{headers:{cookie:a.owner}})))[0]
 assert.equal(pursuit.kind,'pursuit')
 assert.equal(pursuit.state,'awaiting-recovery')
 assert.equal(pursuit.tracking.day,date(0))
 assert.equal(pursuit.tracking.acceptedPageviews,0)
 assert.deepEqual(pursuit.tracking.baseline,baseline.slice().reverse().map(offset=>({day:date(offset),n:2})))
 assert.deepEqual(pursuit.tracking.deploys.map(d=>d.text),['Removed the tracking tag in the rollout'])
 assert.ok(pursuit.investigationId)
 assert.ok(pursuit.unknown.some(note=>note.includes('never proven causality')))
 assert.equal((await a.request(evidenceUrl,{headers:{cookie:teammate}})).status,403)
 assert.equal((await a.request(evidenceUrl.replace(id,other),{headers:{cookie:otherTeammate}})).status,403)
 const itemPage=async (state,cookie=a.owner)=>{
  const response=await settings(id,cookie)
  assert.equal(response.status,200)
  const page=await response.text()
  assert.match(page,new RegExp(`data-follow-item="${pursuit.itemId}" data-state="${state}"`))
  return page
 }
 assert.match(await itemPage('open'),/Open investigation evidence/)
 assert.match(await itemPage('open',teammate),/Awaiting verified recovery/)
 assert.equal((await settings(id,otherTeammate)).status,403)
 assert.ok(!(await json(await a.request('/api/vane/agent/work?siteId='+other,{headers:{cookie:a.owner}}))).some(w=>w.kind==='pursuit'))
 const outbox=subject=>a.sentMail.filter(message=>message.subject.endsWith(subject)&&message.subject.startsWith('Fern: '))
 const assignment=()=>outbox('Tracking follow-up assigned'),reminder=()=>outbox('Follow-up reminder')
 assert.deepEqual(assignment().flatMap(message=>message.to),[developer])
 assert.match(assignment()[0].text,/#follow-up/)
 await tick(1,'10:04')
 assert.equal(reminder().length,0)
 await clock(at(1,'10:06'))
 assert.deepEqual((await Promise.all([a.scheduled(),a.scheduled()])).map(result=>result.outcome),['ok','ok'])
 assert.deepEqual(reminder().flatMap(message=>message.to),[developer])

 const investigation=await json(await a.post('/api/vane/instrumentation/run',{siteId:id,from:date(0),to:date(1)},a.owner))
 assert.ok(investigation.problems.some(problem=>problem.kind==='missing-script'&&problem.page==='/'))
 const fix=await json(await a.post('/api/vane/instrumentation/prepare',{siteId:id,runId:investigation.id,confirm:'on'},a.owner),201)
 assert.equal((await a.form({operation:'proposal.approve',id:fix.proposalId},a.owner)).status,303)
 await deploy(at(1,'12:00'),'fixture-repair','Restored the tracking tag')
 broken=false
 await clock(at(1,'13:00'));await load(id)
 await tick(2,'09:05')
 assert.equal((await evidence()).state,'awaiting-recovery','returning pageviews alone do not close the item')
 const verified=await json(await a.post('/api/vane/instrumentation/verify',{siteId:id,fixId:fix.id},a.owner))
 assert.equal(verified.state,'verified',verified.missing?.join(' '))
 await clock(at(2,'12:00'));await load(id)
 for(let n=0;n<20;n++)await load(id)
 await tick(3,'09:05')
 await itemPage('open')
 assert.equal((await evidence()).state,'awaiting-recovery','one recurring page is still missing')

 await clock(at(3,'12:00'));await load(id);await load(id,'/pricing')
 for(let n=0;n<20;n++)await load(id)
 await decline()
 await tick(4,'09:05')
 await itemPage('open')
 assert.equal((await evidence()).state,'awaiting-recovery','both paths returned, but consent fell below the pre-outage baseline')

 await clock(at(4,'12:00'));await load(id);await load(id,'/pricing')
 for(let n=0;n<20;n++)await load(id)
 await tick(5,'09:05')
 const recovered=await evidence()
 assert.equal(recovered.state,'recovered')
 assert.equal(recovered.recovery.fixId,fix.id)
 assert.equal(recovered.recovery.day,date(4))
 assert.equal(recovered.recovery.acceptedPageviews,22)
 assert.equal(recovered.recovery.recoveredPaths,2)
 assert.deepEqual(recovered.recovery.consent,{admitted:22,reached:22,rate:100,baselineRate:100,baselineDays:4})
 assert.match(await itemPage('resolved'),/Tracking fault fixed by Vane/)
 await tick(5,'10:05')
 assert.equal(assignment().length,1)
 assert.equal(reminder().length,1)
 const history=(await a.dump()).vane_follow_events.filter(event=>event.item_id===pursuit.itemId)
 assert.deepEqual(history.map(event=>event.action),['open','investigate','notify','remind','resolve'])

 const archive=await a.archive(),restored=await installation();t.after(()=>restored.close())
 await json(await restored.post('/api/vane/restore',{archive},restored.owner))
 const roundTrip=(await restored.archive()).payload.tables
 for(const table of ['vane_follow_policy','vane_follow_items','vane_follow_events','vane_agent_work','vane_movement_investigations']){
  const select=rows=>rows.filter(row=>row.site_id===id)
  assert.deepEqual(select(roundTrip[table]),select(archive.payload.tables[table]),table)
 }
})

test('A second silent-site crossing opens its own tracking follow-up while the first is unresolved',async t=>{
 const a=await installation();t.after(()=>a.close())
 const year=new Date().getUTCFullYear()+1,april=Date.UTC(year,3,1)
 const monday=22+(8-new Date(april).getUTCDay())%7
 const time=(offset,hour)=>a.clock(Date.UTC(year,3,monday+offset,hour,5))
 await time(-40,12)
 const siteId=await a.addSite({goals:{}})
 const {id:ownerId}=await a.inspectDb.prepare("SELECT id FROM oa_operators WHERE role='owner'").first()
 const policy={operation:'follow.policy',siteId,trackingAssignee:ownerId,remind:'1',escalate:'4'}
 assert.equal((await a.form(policy,a.owner)).status,303)
 assert.equal((await a.form({operation:'alert.create',siteId,metric:'silent-site'},a.owner)).status,303)
 const load=async offset=>{
  await time(offset,12)
  assert.equal((await a.collect(a.event(siteId))).status,202)
 }
 for(const offset of [-28,-21,-14,-7]){await load(offset);await load(offset+2)}
 const tick=async offset=>{await time(offset,9);assert.equal((await a.scheduled()).outcome,'ok')}
 await tick(1)
 await load(1)
 await tick(2)
 await tick(3)
 await tick(3)
 const items=(await a.dump()).vane_follow_items.filter(item=>item.site_id===siteId)
 assert.equal(items.length,2)
 assert.ok(items.every(item=>item.state==='open'&&item.notified_at!==null))
 assert.equal(new Set(items.map(item=>JSON.parse(item.outage_json).day)).size,2)
 assert.equal(a.sentMail.filter(message=>message.subject.endsWith('Tracking follow-up assigned')).length,2)
})
