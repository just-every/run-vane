import test from 'node:test'
import assert from 'node:assert/strict'
import { installation } from './harness.mjs'

const plain=text=>String(text).replace(/\s+/g,' ')
test('ALERT-001 and ALERT-002 time inside a recorded tracking outage is unknown: it raises no drop and no silent site, it stays out of the usual range, and a real drop afterwards still alerts',async t=>{
 const a=await installation();t.after(()=>a.close())
 const at=async iso=>{await a.clock(Date.parse(iso))},id=await a.addSite({paths:[],goals:{},timeZone:'UTC',retainForever:true})
 for(const day of ['2026-10-13','2026-10-20','2026-10-27','2026-11-03','2026-11-10']){
  await at(day+'T18:10:00Z')
  for(let i=0;i<5;i++)assert.equal((await a.collect(a.event(id))).status,202)
 }
 await at('2026-11-17T19:05:00Z')
 for(const body of [{metric:'silent-site'},{metric:'pageviews',direction:'below',threshold:'1'},{metric:'pageviews',direction:'below',condition:'anomaly'}])assert.equal((await a.form({operation:'alert.create',siteId:id,cooldown:1,...body},a.owner)).status,303)
 assert.equal((await a.form({operation:'tracking-outage.record',siteId:id,start:'2026-11-17T00:00',end:'2026-11-18T00:00'},a.owner)).status,303)
 assert.equal((await a.form({operation:'report.subscribe',siteId:id,frequency:'weekly',weekday:'1',hour:'8'},a.owner)).status,303)
 const mails=()=>a.sentMail.filter(mail=>/usual range|Pageviews in the last|Tracking health/.test(mail.subject)).map(mail=>mail.subject)
 await a.scheduled()
 assert.deepEqual([mails(),(await a.dump()).vane_alert_log],[[],[]],'an hour nobody measured is not an hour without visitors')
 // Once the window is past the outage an empty hour is a measured one. The mail provider gives no clear answer, and the log says so.
 a.fixtureSites['https://api.resend.com']=async()=>new Response('unavailable',{status:503})
 await at('2026-11-18T02:00:00Z');await a.scheduled();delete a.fixtureSites['https://api.resend.com']
 const crossed=(await a.dump()).vane_alert_log
 assert.equal(crossed.length,1);assert.match(crossed[0].outcome,/^not known to have reached anybody: .*, no clear answer for one person;/)
 await at('2026-11-18T10:00:00Z');await a.scheduled()
 assert.deepEqual(mails(),[],'the day of the outage is not a silent day')
 const settings=plain(await (await a.request(`/app/sites/${id}?section=settings`,{headers:{cookie:a.owner}})).text())
 assert.ok(settings.includes('2026-11-17 was not judged: part of it was not measured, by the tracking outage on record.'),settings.match(/was not judged[^.]*/)?.[0])
 // A week later the site really sends nothing. The day of the outage is no part of what it is compared with.
 await at('2026-11-24T19:05:00Z');await a.scheduled()
 assert.equal(mails().filter(subject=>/usual range/.test(subject)).length,1)
 // The report of the week with the outage names it, and so does the next one, which compares with that week.
 const weekly=()=>a.sentMail.filter(mail=>/weekly report/.test(mail.subject)).at(-1).text.replace(/\s+/g,' ')
 assert.match(weekly(),/Tracking outage on record in this period: Nov 17, 2026, 12:00 AM UTC – Nov 18, 2026, 12:00 AM UTC\. What was missed is unknown and in no figure here\./)
 await at('2026-11-25T10:00:00Z');await a.scheduled()
 const silent=a.sentMail.filter(mail=>/Tracking health/.test(mail.subject));assert.equal(silent.length,1)
 assert.match(silent[0].text,/No page load arrived on 2026-11-24 \(UTC\); the site had page loads on each of the 5 earlier Tuesdays compared \(2026-11-10,/)
 await at('2026-11-30T08:05:00Z');await a.scheduled()
 assert.match(weekly(),/Tracking outage on record in the period before: Nov 17, 2026/);assert.doesNotMatch(weekly(),/on record in this period/)
})
