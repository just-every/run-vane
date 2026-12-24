import test from 'node:test'
import assert from 'node:assert/strict'
import { installation } from './harness.mjs'

const json=async response=>{assert.equal(response.status,200,await response.clone().text());return response.json()}
// What src/vane/first-run.ts writes for the company's website: the site, its approved installer proposal and two audit rows.
async function installerDraft(app) {
 const siteId=crypto.randomUUID(),proposalId=crypto.randomUUID(),at=Date.now()
 const config=JSON.stringify({paths:[],goals:{},scrollGoals:{},consent:'required',sampleRate:100,retentionDays:90,signalCounter:false,timeZone:'UTC',currency:'USD',version:1})
 const db=app.inspectDb
 await db.batch([
  db.prepare('INSERT INTO vane_sites(id,name,origin,config_json,created_at) VALUES(?,?,?,?,?)').bind(siteId,'Company','https://company.example',config,at),
  db.prepare("INSERT INTO vane_proposals(id,command,payload_json,state,prepared_by,created_at,approved_by,approved_at) VALUES(?,'site.create',?,'approved','installer',?,'installer',?)").bind(proposalId,JSON.stringify({siteId}),at,at),
  db.prepare("INSERT INTO vane_audit(id,at,actor,action,subject,detail) VALUES(?,?,'installer','proposal.approve',?,'site.create')").bind(crypto.randomUUID(),at,proposalId),
  db.prepare("INSERT INTO vane_audit(id,at,actor,action,subject,detail) VALUES(?,?,'installer','site.create',?,'https://company.example')").bind(crypto.randomUUID(),at,siteId),
 ])
 return siteId
}

test('moving history into an installation set up for a company replaces its untouched first site, and refuses once anyone has added a site', async t=>{
 const opened=[];t.after(()=>Promise.all(opened.map(app=>app.close())))
 const source=await installation();opened.push(source)
 const id=await source.addSite({name:'Moved site',origin:'https://moved.example',paths:[],goals:{}})
 for(const path of ['/','/pricing','/'])assert.equal((await source.collect(source.event(id,{path}),'https://moved.example')).status,202)
 const archive=await source.archive()

 const company=await installation();opened.push(company)
 const draft=await installerDraft(company)
 await json(await company.post('/api/vane/restore',{archive},company.owner))
 const sites=await json(await company.request('/api/vane/sites',{headers:{cookie:company.owner}}))
 assert.deepEqual(sites.map(site=>site.id),[id],'the archive\'s site keeps its id, and the draft is gone')
 assert.notEqual(draft,id)
 assert.equal((await json(await company.request(`/api/vane/summary?siteId=${id}`,{headers:{cookie:company.owner}}))).pageviews,3)

 const touched=await installation();opened.push(touched)
 await installerDraft(touched);await touched.addSite({name:'Owner site',origin:'https://owner.example',paths:[],goals:{}})
 assert.equal((await touched.post('/api/vane/restore',{archive},touched.owner)).status,409,'a second site is the owner\'s data: nothing is replaced')
})

test('a month-old backup restored elsewhere sends nothing a second time, and the month nobody measured is a recorded outage, not days without visitors', async t=>{
 const opened=[];t.after(()=>Promise.all(opened.map(app=>app.close())))
 const source=await installation();opened.push(source)
 const id=await source.addSite(),made=Date.now(),day=86400000
 for(const frequency of ['daily','monthly'])assert.equal((await source.form({operation:'report.subscribe',siteId:id,email:'partner@client.example',frequency,hour:'8',weekday:'1'},source.owner)).status,303)
 // A colleague's own report: the archive carries it, the colleague needs a new invitation.
 const colleague=await source.invite('colleague@client.example','member')
 assert.equal((await source.form({operation:'report.subscribe',siteId:id,frequency:'daily',hour:'8',weekday:'1'},colleague)).status,303)
 // Somebody removed before the backup: nobody the owner should invite again.
 await source.invite('removed@client.example','member')
 assert.equal((await source.form({operation:'team.remove',operatorId:(await source.dump()).oa_operators.find(p=>p.email==='removed@client.example').id},source.owner)).status,303)
 assert.equal((await source.form({operation:'alert.create',siteId:id,metric:'pageviews',direction:'below',threshold:'1',cooldown:'6'},source.owner)).status,303)
 const archive=await source.archive()

 const app=await installation();opened.push(app)
 await json(await app.post('/api/vane/restore',{archive},app.owner))
 const later=made+33*day,reports=()=>app.sentMail.filter(mail=>JSON.stringify(mail.to).includes('partner@client.example')).length
 await app.clock(later);await app.scheduled();await app.scheduled()
 assert.equal(reports(),0,'what came due between the backup and the restore was sent by the installation it came from')
 let dump=await app.dump()
 assert.deepEqual(dump.vane_alert_log,[],'the time nobody measured raises no alert')
 const team=await (await app.request('/app?section=team',{headers:{cookie:app.owner}})).text()
 assert.ok(!team.includes('removed@client.example'),'somebody removed is not offered a new invitation')
 assert.equal(dump.vane_report_subscriptions.length,3,'every report goes on')
 for(const send of dump.vane_report_sends)assert.match(send.state+' '+send.reason,/^failed not sent: .*may already have been sent/)
 assert.deepEqual(dump.vane_tracking_outages.map(outage=>[outage.site_id,Math.round((outage.end_at-outage.start_at)/day)]),[[id,33]])
 assert.equal((await app.form({operation:'restore.live'},app.owner)).status,303)
 const next=Math.min(...dump.vane_report_subscriptions.map(report=>report.next_at)),colleagues=()=>app.sentMail.filter(mail=>mail.to.includes('colleague@client.example')&&/ report, /.test(mail.subject)).length
 await app.clock(next);await app.scheduled()
 assert.deepEqual([reports(),colleagues()],[1,0],'the next report goes out once, on its day; nobody who has not come back is written to')
 await app.invite('colleague@client.example','member')
 await app.clock(next+day);await app.scheduled()
 assert.deepEqual([reports(),colleagues()],[2,1],'the colleague\'s own report goes on once they have accepted the new invitation')
})
