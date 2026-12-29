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

// The first two 08:00 UTC runs after a 33-day gap can include the first of the month on either day.
// Counts are cumulative [partner, colleague] before and after the new invitation is accepted.
test('a month-old backup restored elsewhere sends nothing a second time, and the month nobody measured is a recorded outage, not days without visitors', t=>
 restoredReports(t,'2026-12-15T00:41:50Z','2027-01-17',[1,0],[2,1]))
test('on February 1 the returning colleague gets the January 31 daily and the partner also gets the January monthly report', t=>
 restoredReports(t,'2026-12-29T00:41:50Z','2027-01-31',[1,0],[3,1]))
test('restoring after 08:00 on January 31 leaves both partner reports due on February 1 while the colleague is absent', t=>
 restoredReports(t,'2026-12-29T09:41:50Z','2027-02-01',[2,0],[3,1]))

async function restoredReports(t,backup,firstDue,before,after) {
 const opened=[];t.after(()=>Promise.all(opened.map(app=>app.close())))
 const partner='partner@client.example',member='colleague@client.example',removed='removed@client.example'
 const day=86400000,made=Date.parse(backup),later=made+33*day
 const date=at=>new Date(at).toISOString().slice(0,10)
 const minute=at=>at-at%60000
 const source=await installation({fixedTime:made});opened.push(source)
 const id=await source.addSite({timeZone:'UTC'})
 for(const frequency of ['daily','monthly'])assert.equal((await source.form({operation:'report.subscribe',siteId:id,email:partner,frequency,hour:'8',weekday:'1'},source.owner)).status,303)
 // A colleague's own report: the archive carries it, the colleague needs a new invitation.
 const colleague=await source.invite(member,'member')
 assert.equal((await source.form({operation:'report.subscribe',siteId:id,frequency:'daily',hour:'8',weekday:'1'},colleague)).status,303)
 // Somebody removed before the backup: nobody the owner should invite again.
 await source.invite(removed,'member')
 assert.equal((await source.form({operation:'team.remove',operatorId:(await source.dump()).oa_operators.find(p=>p.email===removed).id},source.owner)).status,303)
 assert.equal((await source.form({operation:'alert.create',siteId:id,metric:'pageviews',direction:'below',threshold:'1',cooldown:'6'},source.owner)).status,303)
 const archive=await source.archive()
 assert.equal(archive.payload.exportedAt,made)

 const app=await installation({fixedTime:later});opened.push(app)
 await json(await app.post('/api/vane/restore',{archive},app.owner))
 await app.clock(later);await app.scheduled();await app.scheduled()
 assert.deepEqual(app.sentMail.map(mail=>mail.to),[],'nothing due between backup and restore is replayed')
 const dump=await app.dump()
 assert.deepEqual(dump.vane_alert_log,[],'the time nobody measured raises no alert')
 const team=await app.request('/app?section=team',{headers:{cookie:app.owner}})
 assert.equal(team.status,200)
 assert.ok(!(await team.text()).includes(removed),'somebody removed is not offered a new invitation')
 const next=Date.parse(firstDue+'T08:00:00Z'),february=Date.parse('2027-02-01T08:00:00Z')
 const subscriptions=dump.vane_report_subscriptions
 assert.deepEqual(subscriptions.map(s=>[s.email,s.frequency,s.next_at]).sort(),[
  [partner,'daily',next],[member,'daily',next],[partner,'monthly',february],
 ].sort(),'every report goes on at its next due hour')
 // Close each subscription's first missed period without attempting delivery.
 const frequency=new Map(subscriptions.map(s=>[s.id,s.frequency]))
 const period=s=>[s.email,frequency.get(s.subscription_id),s.period_from,s.period_to]
 const missed=next-33*day
 assert.deepEqual(dump.vane_report_sends.map(period).sort(),[
  [partner,'daily',date(missed-day),date(missed)],
  [member,'daily',date(missed-day),date(missed)],
  [partner,'monthly','2026-12-01','2027-01-01'],
 ].sort())
 for(const send of dump.vane_report_sends){
  assert.match(send.state+' '+send.reason,/^failed not sent: .*may already have been sent/)
  assert.equal(send.attempts,0)
 }
 assert.deepEqual(dump.vane_tracking_outages.map(o=>[o.site_id,o.start_at,o.end_at]),[[id,minute(made),minute(later)]])
 assert.equal((await app.form({operation:'restore.live'},app.owner)).status,303)

 // The send log uses an exclusive end date. Mail names the last day included.
 const expected=[
  [next,partner,'daily',date(next-day),date(next)],
  [next+day,partner,'daily',date(next),date(next+day)],
  [next+day,member,'daily',date(next),date(next+day)],
  [february,partner,'monthly','2027-01-01','2027-02-01'],
 ].filter(([when])=>when<=next+day)
 async function tick(at,counts) {
  await app.clock(at);await app.scheduled()
  const reports=app.sentMail.filter(mail=>mail.to.includes(partner)||/ report, /.test(mail.subject))
  assert.deepEqual([partner,member].map(email=>reports.filter(mail=>mail.to.includes(email)).length),counts,new Date(at).toISOString())
  const due=expected.filter(([when])=>when<=at).map(([,email,frequency,from,to])=>[
   [email],`Fern Studio: ${frequency} report, ${from} to ${date(Date.parse(to)-day)}`,
   Date.parse(from)<minute(later)&&Date.parse(to)>minute(made),
  ])
  const mail=reports.map(m=>[m.to,m.subject,m.text.includes('Tracking outage on record in this period:')])
  assert.deepEqual(mail.sort(),due.sort(),'each due report arrives once and flags any outage in its period')
 }
 // Check the preceding cron run, the due hour and a repeat at exactly the same time.
 await tick(next-5*60000,[0,0])
 await tick(next,before)
 await tick(next,before)
 assert.ok(!app.sentMail.some(mail=>mail.to.includes(member)),'nobody who has not come back is written to')
 await app.invite(member,'member')
 await tick(next+day-5*60000,before)
 await tick(next+day,after)
 await tick(next+day,after)
 assert.ok(!app.sentMail.some(mail=>mail.to.includes(removed)),'a removed colleague receives nothing')
 const {vane_report_sends:sends}=await app.dump()
 assert.deepEqual(sends.filter(s=>s.state!=='sent'),dump.vane_report_sends,'closed reports stay closed')
 assert.deepEqual(sends.filter(s=>s.state==='sent').map(s=>[s.sent_at,...period(s),s.attempts]).sort(),
  expected.map(row=>[...row,1]).sort(),'one send and one attempt per due report')
}
