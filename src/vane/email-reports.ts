import { transportSummary } from './proxy/summary'
import { allow, digest, inScope, insist, rows, site, statement, uid, VaneError, type Actor, type Env, type Site } from './core'
import { auditStatement } from './audit'
import { clock } from './clock'
import { consentPeriod } from './consent-change'
import { each } from './each'
import { heldAddresses, NOT_LIVE } from './live-copy'
import { sentMover, unlinked } from './unlinked'
import { stagedArchives } from './deletion-fence'
import { localDay } from './visitors'
import { createInsightsService } from './reports'
import { operatorMail } from '../mail.server.mjs'
import { escape } from './views/html'
import { reasons } from './exclusions'
import { mailStop, STOPS } from './mail-events'
import { brandFor, emailBrand, reportOrigin } from './agency/branding'
import { reportGenerated } from './webhooks'
import { missingBefore, lastYearLines } from './last-year'
import { careText, pageviewCare, periodNotes, publicNotes, segmentNotes, type PeriodNotes, type Periods } from './period-notes'
import { teamActor } from './team'
import { resendLink, type GrowthOpportunity } from './agent/brief-view'
// REPORT-001: daily, weekly and monthly email reports. Anyone who may open a site subscribes their own address; the
// owner also adds external recipients. A report is due at the chosen hour in the site's time zone (daylight saving
// included): daily ones every day for the day before, weekly ones on the chosen weekday (Monday by default) for the
// seven days before, monthly ones on the 1st for the month before. The cron checks every 5 minutes. A send keeps one
// delivery ID on every attempt, so the provider never delivers it twice; a temporary failure (no answer, rate limit or
// provider error) is retried after 15 minutes, 2 hours and 12 hours, then shows as failed, and a rejected message is a
// permanent failure, not retried. Every email has a one-click unsubscribe link. An address the mail provider later
// reports as bounced permanently, marked as spam or suppressed (mail-events.ts) gets no further report email: each
// send to it fails at once with that reason.
const DAY=86400000,RETRIES=[900000,7200000,43200000]
export const FREQUENCIES={daily:'Daily',weekly:'Weekly',monthly:'Monthly'} as const
export const WEEKDAYS=['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday']
type Frequency=keyof typeof FREQUENCIES
// A reader outside the company, such as a lender, may see the visitors and not the sales. Their subscription holds this in the
// place of a saved segment. A version that does not know it takes it for a removed segment and sends nothing, so going back
// to one never mails the money.
export const VISITORS_ONLY='visitors-only'
export interface Subscription { id:string; site_id:string; segment_id:string|null; email:string; operator_id:string|null; frequency:Frequency; weekday:number; hour:number; next_at:number; created_by:string; created_at:number }
const offset=(at:number,timeZone:string)=>{const p=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone,hourCycle:'h23',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit'}).formatToParts(at).map(x=>[x.type,x.value]));return Date.UTC(+p.year!,+p.month!-1,+p.day!,+p.hour!,+p.minute!,+p.second!)-Math.floor(at/1000)*1000}
// The instant of a local wall-clock hour, found from the zone's offset at that moment (twice, across a change).
export const instant=(day:string,hour:number,timeZone:string)=>{const wall=Date.parse(day)+hour*3600000;const first=wall-offset(wall,timeZone);return wall-offset(first,timeZone)}
const shift=(day:string,days:number)=>new Date(Date.parse(day)+days*DAY).toISOString().slice(0,10)
export function nextDue(s:Pick<Subscription,'frequency'|'weekday'|'hour'>,timeZone:string,after:number):number {
 const today=localDay(after,timeZone)
 for(let i=0;i<70;i++){const day=shift(today,i),d=new Date(Date.parse(day)),weekday=(d.getUTCDay()+6)%7+1
  if(s.frequency==='weekly'&&weekday!==s.weekday||s.frequency==='monthly'&&d.getUTCDate()!==1)continue
  const at=instant(day,s.hour,timeZone);if(at>after)return at}
 throw new VaneError('schedule','No send date found.')
}
export const reportPeriod=(frequency:Frequency,day:string)=>frequency==='daily'?[shift(day,-1),day]:frequency==='weekly'?[shift(day,-7),day]:[new Date(Date.UTC(+day.slice(0,4),+day.slice(5,7)-2,1)).toISOString().slice(0,10),day]
// One link for the whole subscription, so the one in an older email or an earlier attempt still ends it. It is derived
// from the installation's secret, and only its SHA-256 is stored.
async function unsubscribeToken(env:Env,subscriptionId:string) {
 const utf8=new TextEncoder(),key=await crypto.subtle.importKey('raw',utf8.encode(`vane-unsubscribe-v1\0${env.SESSION_SECRET}`),{name:'HMAC',hash:'SHA-256'},false,['sign'])
 return 'vane_u_'+Array.from(new Uint8Array(await crypto.subtle.sign('HMAC',key,utf8.encode(subscriptionId))).slice(0,24),b=>b.toString(16).padStart(2,'0')).join('')
}
export async function subscribe(env:Env,actor:Actor,p:any) {
 allow(actor,'viewer');const value=await site(env,String(p.siteId??''));inScope(actor,value.id)
 const own=(await rows<{email:string}>(env,'SELECT email FROM oa_operators WHERE id=?',actor.id))[0]!.email,email=String(p.email??'').trim().toLowerCase()||own
 insist(/^[^\s@<>()",;]{1,64}@[a-z0-9.-]+\.[a-z]{2,}$/i.test(email)&&email.length<=254,'email','Enter a valid email address.')
 if(email!==own.toLowerCase())allow(actor,'owner')
 const frequency=String(p.frequency??'weekly') as Frequency,weekday=Number(p.weekday??1),hour=Number(p.hour??8),figures=String(p.figures??'')||'all',chosen=String(p.segment??'')||null,segment=figures==='visitors'?VISITORS_ONLY:chosen
 insist(['all','visitors'].includes(figures),'figures','Choose all figures or visitors only.');insist(figures==='all'||!chosen,'figures','A report with visitors only covers the whole site. Choose no segment for it.')
 insist(Object.hasOwn(FREQUENCIES,frequency),'frequency','Choose daily, weekly or monthly.');insist(Number.isInteger(weekday)&&weekday>=1&&weekday<=7,'weekday','Choose a weekday.');insist(Number.isInteger(hour)&&hour>=0&&hour<=23,'hour','Choose an hour from 0 to 23.')
 if(chosen)insist((await rows(env,'SELECT 1 FROM vane_segments WHERE id=? AND site_id=?',chosen,value.id)).length,'segment','Choose one of this site’s segments.')
 insist(Number((await rows(env,'SELECT COUNT(*) AS n FROM vane_report_subscriptions WHERE site_id=?',value.id))[0].n)<50,'subscriptions','A site has at most 50 report subscriptions.')
 insist(!(await rows(env,'SELECT 1 FROM vane_report_subscriptions WHERE site_id=? AND email=? AND frequency=?',value.id,email,frequency)).length,'duplicate','This address already gets this report.',409)
 const id=uid(),token=await unsubscribeToken(env,id)
 await env.DB.batch([statement(env,'INSERT INTO vane_report_subscriptions(id,site_id,segment_id,email,operator_id,frequency,weekday,hour,token_hash,next_at,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',id,value.id,segment,email,email===own.toLowerCase()?actor.id:null,frequency,weekday,hour,await digest(token),nextDue({frequency,weekday,hour},value.config.timeZone??'UTC',clock()),actor.id,clock()),auditStatement(env,actor.id,'report.subscribe',value.id,`${frequency} report for ${email===own.toLowerCase()?'their own address':'an external recipient'}${figures==='visitors'?', visitors only':''}`)])
 return {siteId:value.id,token,visitorsOnly:figures==='visitors'}
}
export async function unsubscribe(env:Env,actor:Actor,id:string) {
 const found=(await rows<Subscription>(env,'SELECT * FROM vane_report_subscriptions WHERE id=?',id))[0];insist(found,'subscription','This subscription no longer exists.',404);inScope(actor,found.site_id)
 if(found.operator_id!==actor.id)allow(actor,'admin')
 await env.DB.batch([statement(env,'DELETE FROM vane_report_subscriptions WHERE id=?',id),auditStatement(env,actor.id,'report.unsubscribe',found.site_id,`${found.frequency} report`)])
 return found.site_id
}
// What stands in an audit entry where an erased address was; a restore of an older backup looks for it.
export const ERASED_ADDRESS='[erased address]'
// Somebody outside the team asks to be deleted: their address goes from every site's subscriptions, sends, mail stops
// and audit entries. An older backup still holds it, so its restore needs a newer export beside it (--journal).
export async function eraseAddress(env:Env,actor:Actor,p:any) {
 allow(actor,'owner');const email=String(p.email??'').trim().toLowerCase();insist(/^[^\s@]+@[^\s@]+$/.test(email),'email','Enter the email address to erase.')
 insist(!(await rows(env,'SELECT 1 FROM oa_operators WHERE lower(email)=?',email)).length,'team','This address has a team account, which keeps its name and address. Remove the person on the Team page; only their report subscriptions end with it.',409)
 const [counts]=await rows<{reports:number,sends:number,stops:number}>(env,`SELECT (SELECT COUNT(*) FROM vane_report_subscriptions WHERE email=?) AS reports,(SELECT COUNT(*) FROM vane_report_sends WHERE email=?) AS sends,
  (SELECT COUNT(*) FROM vane_mail_stops WHERE email=?) AS stops`,email,email,email)
 // The whole address only: erasing ann@example.com leaves joann@example.com alone.
 const whole=new RegExp(`(?<![\\w.+-])${email.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')}(?![\\w-]|\\.\\w)`,'gi')
 const entries=(await rows<{id:string,detail:string}>(env,'SELECT id,detail FROM vane_audit WHERE instr(lower(detail),?)>0',email)).filter(entry=>entry.detail.search(whole)>=0)
 insist(counts!.reports+counts!.sends+counts!.stops+entries.length>0,'address','Vane holds nothing with this address.',404)
 await env.DB.batch([
  statement(env,'DELETE FROM vane_report_subscriptions WHERE email=?',email),
  statement(env,'DELETE FROM vane_report_sends WHERE email=?',email),
  statement(env,'DELETE FROM vane_mail_stops WHERE email=?',email),
  // The provider's signed events about this recipient; their sends are gone, so a repeated event finds nothing to change.
  statement(env,'DELETE FROM rer_mail_event_states WHERE lower(recipient)=?',email),
  statement(env,"DELETE FROM rer_mail_event_receipts WHERE instr(lower(event_json),?)>0",JSON.stringify(email)),
  ...(await stagedArchives(env)).map(({sql,params})=>statement(env,sql,...params??[])),
  ...entries.map(entry=>statement(env,'UPDATE vane_audit SET detail=? WHERE id=?',entry.detail.replace(whole,ERASED_ADDRESS),entry.id)),
  auditStatement(env,actor.id,'address.erase','installation',`${counts!.reports} report subscriptions and ${counts!.sends} sends to one address`),
 ])
 return `Erased: ${counts!.reports} report subscriptions, ${counts!.sends} sends and ${entries.length} mentions in the audit history. Backups made before now still hold the address: when you restore one, give rer import a newer export with --journal.`
}
// The public one-click door: GET (the link) or POST (List-Unsubscribe-Post) with the token ends the subscription.
export async function unsubscribeResponse(request:Request,env:Env):Promise<Response|null> {
 const match=new URL(request.url).pathname.match(/^\/reports\/unsubscribe\/(vane_u_[0-9a-f]{48})$/);if(!match)return null
 const page=(status:number,text:string)=>new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Vane reports</title><p>${escape(text)}</p></html>`,{status,headers:{'content-type':'text/html; charset=utf-8','cache-control':'no-store','content-security-policy':"default-src 'none'"}})
 if(!['GET','POST'].includes(request.method))return page(405,'Open the link from the email.')
 const found=(await rows<Subscription>(env,'SELECT * FROM vane_report_subscriptions WHERE token_hash=?',await digest(match[1]!)))[0]
 if(!found)return page(404,'This link has ended. If these reports still arrive, use the link in the newest one.')
 await env.DB.batch([statement(env,'DELETE FROM vane_report_subscriptions WHERE id=?',found.id),auditStatement(env,'unsubscribe-link','report.unsubscribe',found.site_id,`${found.frequency} report, by its one-click link`)])
 return page(200,`Unsubscribed: ${found.email} no longer gets this ${found.frequency} report.`)
}
// A goal whose event is refused reads 0, as if nobody had reached it.
const refusedLine=(r:any)=>{const n=Number((r.exclusions??[]).find((e:any)=>e.reason==='refused-event')?.count??0);return n?[`Vane refused ${n} custom ${n===1?'event':'events'}, for an email address in a property, say. A goal that waits for one of them stands too low here, or at 0.`]:[]}
const onlyAgreed=(sales:boolean)=>`Visitors who must be asked are counted only after they agree. ${sales?'The orders and goals of the others are in no figure here, so take what was sold from your own books':'The others are in no figure here'}.`
function render(value:Site,s:Subscription,r:any,from:string,to:string,link:string,resends:string[],lastYear:string[],missing:string|null,notes:PeriodNotes,asked:boolean) {
 // Beside the figure, where it is read, and not only in a note further down.
 const beside=(text:string)=>text&&`; ${text}, see below`
 const change=(now:number,then:number,care=beside(careText(notes)))=>missing?` (${missing} the period before)`:then?` (${now>=then?'+':''}${((now-then)/then*100).toFixed(1)}% from ${then.toLocaleString('en-US')}${care})`:` (${then.toLocaleString('en-US')} the period before${care})`
 // A goal nobody reached now or the period before has no row in the report. Left out here, it would look deleted.
 const names=Object.keys({...value.config.goals,...value.config.scrollGoals,...value.config.customGoals}),unreached=r.goals===null?[]:names.filter(name=>!(r.goalBreakdown??[]).some((g:any)=>g.label===name))
 const sales=s.segment_id!==VISITORS_ONLY
 const lines=[`${value.name}: ${FREQUENCIES[s.frequency].toLowerCase()} report, ${from} to ${shift(to,-1)} (${r.timeZone})${r.segment?`, segment ${r.segment.name}`:''}${sales?'':', visitors only'}`,'',
  `Visitors: ${r.visitors}${change(r.visitors,r.previousVisitors)}`,`Visits: ${r.visits}${change(r.visits,r.previousVisits)}`,`Pageviews: ${r.pageviews}${change(r.pageviews,r.previousPageviews,beside(pageviewCare(notes)))}`,`Bounce rate: ${r.bounceRate??'none'}${r.bounceRate===null?'':'%'} (${missing??`${r.previousBounceRate??'none'}${r.previousBounceRate===null?'':'%'}`} the period before)`,
  ...(sales?[r.goals===null?`Goal conversions: not measured. ${r.notMeasured.conversions}`:`Goal conversions: ${r.goals}${r.previousGoals===null&&!missing?' (not measured the period before)':change(r.goals,r.previousGoals)}`]:[]),...(sales&&r.revenue?.total?[`Revenue: ${r.revenue.total} ${r.revenue.currency}`]:[]),
  ...(sales&&r.revenue?.total&&r.revenue.unnamedOrders?[`Some of this revenue came without an order ID (${r.revenue.unnamedOrders} ${r.revenue.unnamedOrders===1?'event':'events'}). Loading such a page again can count its money again. The site's Settings show how to send one.`]:[]),
  // Money in a currency no rate converts is in no total. Without this line a week of sales would look like a week without any.
  ...(sales?r.revenue?.unconverted??[]:[]).map((u:any)=>`Revenue in ${u.currency}, in no total: ${u.amount.toLocaleString('en-US')} from ${u.orders} ${u.orders===1?'event':'events'}. This site reports in ${r.revenue.currency}. The owner can change its currency or add a rate in Settings.`),
  // The figures above are what was counted. What an outage hid is unknown, so a drop next to one is not a drop in visitors.
  ...notes.known,...notes.looks,...notes.looksBefore,...notes.busy,'',...lastYear,
  // How often a thank-you page was opened is about the number of sales, so a report with visitors only counts no page.
  ...(sales?['Top pages:',...(r.topPages??[]).slice(0,5).filter((p:any)=>p.pageviews).map((p:any)=>`- ${unlinked(p.path)}: ${p.pageviews} pageviews`),'']:[]),'Top sources:',...(r.sourceVisits??[]).slice(0,5).map((p:any)=>`- ${unlinked(p.label)}: ${p.visits} visits`),'',
  ...(sales?['Goals:',...(names.length?[...(r.goalBreakdown??[]).map((g:any)=>`- ${g.label}: ${g.count}`),...unreached.map(name=>`- ${name}: 0`)]:['- none set']),...refusedLine(r),'']:[]),
  ...(asked?[onlyAgreed(sales)]:[]),
  `Coverage: ${r.complete===false?'partial; ':''}${(r.explain?.coverage??[]).filter((c:any)=>c.now||c.then).map((c:any)=>`${reasons[c.label]??c.label} ${c.then} → ${c.now}`).join('; ')||'no coverage count changed'}.`,
  transportSummary(r.transport),
  missing?`What moved: nothing to compare yet, because ${missing} the period before.`:`What moved: ${(r.explain?.movers??[]).filter((m:any)=>sales||m.dimension!=='Page').map(sentMover).join('; ')||'no channel, page, campaign or device changed'}.`,'']
 const draftLabel='Review newsletter resend draft'
 const text=[...lines,...resends.map(url=>`${draftLabel}: ${url}`),`Unsubscribe with one click: ${link}`].join('\n')
 return {subject:`${value.name}: ${FREQUENCIES[s.frequency].toLowerCase()} report, ${from} to ${shift(to,-1)}`,text,html:`<!doctype html><html><body><pre style="font:14px/1.5 system-ui,sans-serif;white-space:pre-wrap">${escape(lines.join('\n'))}</pre>${resends.map(url=>`<p><a href="${escape(url)}">${draftLabel}</a></p>`).join('')}<p><a href="${escape(link)}">Unsubscribe with one click</a></p></body></html>`}
}
async function weeklyResendLinks(env:Env,s:Subscription,from:string,to:string) {
 if(s.frequency!=='weekly'||!s.operator_id)return []
 const brief=(await rows<{id:string;payload_json:string}>(env,`SELECT id,payload_json FROM vane_agent_work w
  WHERE site_id=? AND kind='brief' AND to_day>? AND to_day<=?
  AND EXISTS(SELECT 1 FROM oa_operators WHERE id=? AND email=? AND role='owner' AND status='active')
  AND NOT EXISTS(SELECT 1 FROM vane_agent_dismissals WHERE site_id=w.site_id AND type='campaign')
  ORDER BY to_day DESC,at,id LIMIT 1`,s.site_id,from,to,s.operator_id,s.email))[0]
 if(!brief)return []
 const {opportunities}: {opportunities:GrowthOpportunity[]}=JSON.parse(brief.payload_json)
 return opportunities.filter(o=>o.resend).map(o=>new URL(resendLink(s.site_id,brief.id,o.draftId),env.AUTH_ORIGIN).href)
}
async function subscriptionAllowed(env:Env,s:Subscription) {
 const operator=(await rows<{id:string;role:string;status:string}>(env,'SELECT id,role,status FROM oa_operators WHERE '+(s.operator_id?'id=?':'email=?'),s.operator_id??s.email))[0]
 if(s.operator_id&&!operator||operator&&operator.status!=='active')return false
 if(!operator)return true
 // Even an external subscription to a known client address must respect its current client boundary.
 const actor=await teamActor(env,operator)
 return !actor.sites||actor.sites.includes(s.site_id)
}
async function deliver(env:Env,send:{id:string,subscription_id:string,site_id:string,email:string,period_from:string,period_to:string,attempts:number},now:number) {
 const s=(await rows<Subscription>(env,'SELECT * FROM vane_report_subscriptions WHERE id=?',send.subscription_id))[0]
 if(!s)return statement(env,"UPDATE vane_report_sends SET state='failed',reason=? WHERE id=?",'unsubscribed before it was sent',send.id).run()
 if((await heldAddresses(env,[send.email])).size)return statement(env,"UPDATE vane_report_sends SET state='failed',next_at=?,reason=? WHERE id=?",now,NOT_LIVE,send.id).run()
 const stop=await mailStop(env,send.email)
 if(stop)return statement(env,"UPDATE vane_report_sends SET state='failed',next_at=?,reason=? WHERE id=?",now,`not sent: the mail provider reported an earlier report email to this address ${STOPS[stop.status]} on ${new Date(stop.occurred_at).toISOString().slice(0,10)}; reports to it stopped`,send.id).run()
 const visitorsOnly=s.segment_id===VISITORS_ONLY,segment=visitorsOnly?null:s.segment_id
 if(segment&&!(await rows(env,'SELECT 1 FROM vane_segments WHERE id=? AND site_id=?',segment,send.site_id)).length)return statement(env,"UPDATE vane_report_sends SET state='failed',reason=? WHERE id=?",'the saved segment of this report was removed; not sent',send.id).run()
 const value=await site(env,send.site_id),r=await createInsightsService(env,value,now,{from:send.period_from,to:send.period_to,compare:'previous',segment}).list() as any
 if(!await subscriptionAllowed(env,s))return statement(env,"UPDATE vane_report_sends SET state='failed',reason=? WHERE id=?",'recipient no longer has access to this site; not sent',send.id).run()
 const origin=await reportOrigin(env,send.site_id),brand=await brandFor(env,send.site_id)
 const token=await unsubscribeToken(env,s.id),link=`${origin.replace(/\/$/,'')}/reports/unsubscribe/${token}`
 const resends=await weeklyResendLinks(env,s,send.period_from,send.period_to)
 // A saved segment has no counterpart in imported totals, so a segmented report makes no last-year claim.
 const [lastYear,missing]=await Promise.all([segment?[]:lastYearLines(env,value,s.frequency,send.period_from,send.period_to,now,!visitorsOnly),missingBefore(env,value.id,send.period_from)])
 // Nothing is said about a period before that has no figure of its own.
 const periods:Periods={...r,withoutPages:visitorsOnly,...(missing?{previousTrackingOutages:[],previousTo:r.previousFrom}:{})}
 const notes=segment?segmentNotes(await publicNotes(env,value,periods)):await periodNotes(env,value,periods,now)
 // By the rule of the days it reports on, and not by the one of the morning it is sent.
 const asked=(await consentPeriod(env,value,send.period_from,send.period_to)).rules.includes('required')
 const message=render(value,s,r,send.period_from,send.period_to,link,resends,lastYear,missing,notes,asked),mail=operatorMail(env)
 message.html=emailBrand(brand,origin,message.html)
 const writes=[statement(env,'UPDATE vane_report_subscriptions SET token_hash=? WHERE id=?',await digest(token),s.id)]
 if(send.attempts===0)writes.push(reportGenerated(env,send.site_id,send.id,{
  kind:'email',period:{from:send.period_from,to:send.period_to,time_zone:r.timeZone},
  figures:{visitors:r.visitors,visits:r.visits,pageviews:r.pageviews,goals:r.goals,bounce_rate:r.bounceRate,revenue:r.revenue.total,currency:r.revenue.currency}
 },now))
 await env.DB.batch(writes)
 let status='',code='',messageId:string|null=null
 try{if(!mail)throw new Error('mail');const result=await mail.send({deliveryId:send.id,from:env.MAIL_FROM!,to:[send.email],...message,headers:{},...(link.startsWith('https://')?{unsubscribe:{url:link,oneClick:true}}:{})} as any);status=result.status;code=result.code??'';messageId=result.providerMessageId??null}catch{status='invalid'}
 const attempt=send.attempts+1,sent=status==='accepted'||status==='development',temporary=status==='uncertain'||status==='rate_limited'
 const reason=status==='development'?'nobody received it: this local installation has no mail service':sent?null:code==='mail_off'?'outbound mail is off (mail_off); not retried':temporary?(attempt>RETRIES.length?`temporary failure (${status}) on all ${attempt} attempts`:`temporary failure (${status}); retry in ${RETRIES[attempt-1]!/60000} min`):status==='invalid'?'mail is not configured or the message was refused before sending':`rejected by the mail provider${code?` (${code})`:''}; not retried`
 const state=sent?'sent':temporary&&attempt<=RETRIES.length?'pending':'failed'
 await statement(env,'UPDATE vane_report_sends SET state=?,attempts=?,next_at=?,reason=?,sent_at=?,provider_message_id=? WHERE id=?',state,attempt,state==='pending'?now+RETRIES[attempt-1]!:now,reason,sent?now:null,messageId,send.id).run()
}
export async function runReports(env:Env,now=clock()) {
 // A history archive carries a member's own subscription but not the member: it follows the person with that address here.
 await statement(env,`UPDATE vane_report_subscriptions SET operator_id=(SELECT id FROM oa_operators o WHERE o.email=vane_report_subscriptions.email)
  WHERE next_at<=? AND operator_id NOT IN (SELECT id FROM oa_operators) AND email IN (SELECT email FROM oa_operators)`,now).run()
 // Due subscriptions become sends (a removed member's own subscription ends instead). A restore leaves every member of
 // the team out until they accept a new invitation: their reports wait for that, unsent, and go on afterwards. It marks
 // somebody removed before the backup the same way; their empty grant tells them apart, and their subscription ends.
 const due=await rows<Subscription&{status:string|null;waiting:number}>(env,`SELECT s.*,o.status,
  s.operator_id IS NOT NULL AND o.id IS NULL OR o.status IN ('inactive','invited') AND EXISTS(SELECT 1 FROM oa_invitation_cancellations c WHERE c.operator_id=o.id)
   AND NOT EXISTS(SELECT 1 FROM vane_grants g WHERE g.operator_id=o.id AND g.site_ids='[]') AS waiting
  FROM vane_report_subscriptions s LEFT JOIN oa_operators o ON CASE WHEN s.operator_id IS NULL THEN o.email=s.email ELSE o.id=s.operator_id END WHERE s.next_at<=?`,now)
 const claim=async (s:typeof due[number])=>{
  if(s.waiting)return statement(env,'UPDATE vane_report_subscriptions SET next_at=? WHERE id=? AND next_at=?',nextDue(s,(await site(env,s.site_id)).config.timeZone??'UTC',now),s.id,s.next_at).run()
  if(s.operator_id&&s.status!=='active'||!await subscriptionAllowed(env,s))return statement(env,'DELETE FROM vane_report_subscriptions WHERE id=?',s.id).run()
  const value=await site(env,s.site_id),zone=value.config.timeZone??'UTC',[from,to]=reportPeriod(s.frequency,localDay(s.next_at,zone))
  // The still-due subscription claims this period once, even when two cron ticks overlap.
  await env.DB.batch([
   statement(env,`INSERT INTO vane_report_sends(id,subscription_id,site_id,email,period_from,period_to,state,attempts,next_at,created_at)
    SELECT ?,id,site_id,email,?,?,'pending',0,?,? FROM vane_report_subscriptions WHERE id=? AND next_at=?`,
    uid(),from,to,now,now,s.id,s.next_at),
   statement(env,'UPDATE vane_report_subscriptions SET next_at=? WHERE id=? AND next_at=?',nextDue(s,zone,now),s.id,s.next_at)
  ])
 }
 const send=async (due:any)=>{
  try{await deliver(env,due,now)}
  catch(error){
   // Wait, and give up after a day, so a report whose figures cannot be read takes no turn from the others.
   const over=now-due.created_at>=DAY
   await statement(env,"UPDATE vane_report_sends SET state=?,next_at=?,reason=? WHERE id=? AND state='pending'",over?'failed':'pending',now+RETRIES[0]!,over?'the report could not be made for a day; not sent':'the report could not be made; retry in 15 min',due.id).run()
   throw error
  }
 }
 await each([
  ()=>each(due,claim),
  async()=>each(await rows<any>(env,"SELECT * FROM vane_report_sends WHERE state='pending' AND next_at<=? ORDER BY created_at LIMIT 50",now),send),
 ],step=>step())
}
export const reportSubscriptions=(env:Env,siteId:string)=>rows<Subscription>(env,'SELECT * FROM vane_report_subscriptions WHERE site_id=? ORDER BY created_at',siteId)
export const reportSends=(env:Env,siteId:string)=>rows<{id:string,email:string,period_from:string,period_to:string,state:string,attempts:number,reason:string|null,created_at:number,sent_at:number|null,provider_status:string|null,provider_at:number|null}>(env,'SELECT id,email,period_from,period_to,state,attempts,reason,created_at,sent_at,provider_status,provider_at FROM vane_report_sends WHERE site_id=? ORDER BY created_at DESC LIMIT 20',siteId)
