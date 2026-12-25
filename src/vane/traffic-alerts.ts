import { alertDestinations, sendChatAlert } from './chat/delivery'
import { allow, digest, inScope, insist, rows, site, statement, uid, type Actor, type Env, type Site } from './core'
import { auditStatement } from './audit'
import { clock } from './clock'
import { allowedHostnames, closedAddresses } from './closed-addresses'
import { each } from './each'
import { keptVisits } from './segments'
import { openItem, type TrackingOutage } from './follow-up'
import { unmeasured } from './tracking-outages'
import { siteOperators } from './team'
import { currentVisitors } from './realtime'
import { sendPush } from './push'
import { operatorMail } from '../mail.server.mjs'
import { awaitsOwner, heldAddresses, NOT_LIVE } from './live-copy'
import { escape } from './views/html'
import { localDay } from './visitors'
import { minorDigits } from './ecommerce'
import { alertExplanation } from './alert-explain'
import { count, holiday, hourToJudge, judge, localHour, maintenanceFor, windowText, WEEKDAY_NAMES } from './alert-baseline'
import { oneVisitorAlertText, oneVisitorBetween } from './one-visitor'
import { silentHours, type SilentTime } from './silent-hours'
import { unlinked } from './unlinked'
// ALERT-001 (first slice): fixed-threshold traffic alerts. An analyst, admin or the owner sets an alert on a site's
// current visitors (DASH-001: latest page load or engagement under 5 minutes old), or its visitors or pageviews in the
// last 60 minutes, above or below a whole-number threshold. The cron evaluates every alert every 5 minutes; when a
// value first crosses, the crossing is logged at that evaluation and sent at once to the alert's creator, by email and
// to every browser where they turned on alerts (MOBILE-001), unless the cool-down since the last send is still running,
// when it is logged as held. The alert sends again only after the value has returned inside the threshold. An alert can
// instead fire on an anomaly (alert-baseline.ts): a spike or drop outside the same weekday and hour's usual range, once
// per hour. A drop in an hour that overlaps a maintenance window, and any anomaly on a US federal holiday, is held.
// Recipients are people who can open the site (the creator by default), each by email and web push, and, when an
// admin or the owner turns it on, the site's signed webhooks (API-003 event traffic.alert). A crossing in the alert's
// quiet hours (local times, wrapping past midnight) is held and logged, not sent later. One held crossing is still told: a
// value that fell below a fixed threshold and is still below it over a whole window after the hold. Otherwise a tag lost at
// night, when a small site is empty anyway, would never be told. Every sent alert opens a
// follow-up item (FOLLOW-001). ALERT-002's tracking-health alerts are judged by the daily check (tracking-health.ts).
const HOUR=3600000
// vane_alerts.crossed: 0 inside the threshold, 1 past it, 2 below it, or found by the daily check, while the message was held and nobody was told yet.
const HELD_LOW=2
export const HEALTH_METRICS={'silent-site':'Tracking health: the site stops sending page loads','silent-goal':'Tracking health: a goal stops firing','silent-page':'Tracking health: a page stops sending pageviews','error-surge':'Tracking health: collection errors surge','consent-collapse':'Tracking health: the consent rate collapses','checkout-divergence':'Tracking health: browser and checkout orders diverge'} as const
export const ALERT_METRICS={current:'Current visitors',visitors:'Visitors in the last 60 minutes',visits:'Visits in the last 60 minutes',pageviews:'Pageviews in the last 60 minutes',revenue:'Revenue in the last 60 minutes (site currency)',conversions:'Goal conversions in the last 60 minutes','conversion-rate':'Conversion rate (%) in the last 60 minutes',...HEALTH_METRICS} as const
export const isHealth=(metric:string):metric is keyof typeof HEALTH_METRICS=>Object.hasOwn(HEALTH_METRICS,metric)
type Metric=keyof typeof ALERT_METRICS
type Traffic=Exclude<Metric,keyof typeof HEALTH_METRICS>
export interface Alert { id:string; site_id:string; metric:Metric; condition:'threshold'|'anomaly'; direction:'above'|'below'; threshold:number; cooldown_hours:number; crossed:number; last_sent_at:number|null; judged_hour:number|null; recipients_json:string; quiet_from:number|null; quiet_to:number|null; segment_id:string|null; goal:string|null; silent_json:string|null; created_by:string; created_at:number }
// Active people who can open a site (TEAM-001): the owner, admins and members granted every site or this one.
export async function sitePeople(env:Env,siteId:string) {
 return (await siteOperators(env,siteId)).map(({id,email,name})=>({id,email,name}))
}
const minutesOf=(text:unknown)=>{const m=/^(\d{2}):(\d{2})$/.exec(String(text??''));return m&&+m[1]!<24&&+m[2]!<60?+m[1]!*60+ +m[2]!:NaN}
export const clockText=(m:number)=>`${String(Math.floor(m/60)).padStart(2,'0')}:${String(m%60).padStart(2,'0')}`
const NAMES:Record<Metric,string>={revenue:'Revenue',visitors:'Visitors',visits:'Visits',pageviews:'Pageviews',current:'Current visitors',conversions:'Goal conversions','conversion-rate':'Conversion rate (%)',...HEALTH_METRICS}
const goalOf=(a:{goal?:string|null})=>a.goal?` for goal ${a.goal}`:''
export const alertAmount=(metric:string,amount:number,currency='USD')=>metric==='revenue'?`${currency} ${amount.toLocaleString('en-US',{minimumFractionDigits:minorDigits(currency),maximumFractionDigits:6})}`:amount.toLocaleString('en-US')
export const alertName=(a:{metric:string,condition?:string,direction:string,threshold:number,goal?:string|null},currency='USD')=>isHealth(a.metric)?`${HEALTH_METRICS[a.metric]}${a.goal?` (goal ${a.goal})`:''}`:a.condition==='anomaly'?`${NAMES[a.metric as Metric]}${a.metric==='revenue'?` (${currency})`:''}${goalOf(a)} ${a.direction==='above'?'above':'below'} the usual range for the weekday and hour`:`${ALERT_METRICS[a.metric as Metric]}${goalOf(a)} ${a.direction} ${alertAmount(a.metric,a.threshold,currency)}`
export async function createAlert(env:Env,actor:Actor,p:any) {
 allow(actor,'analyst');const value=await site(env,String(p.siteId??''));inScope(actor,value.id)
 // ALERT-002: a tracking-health alert has no threshold or comparison; the daily check finds its condition.
 const metric=String(p.metric??'') as Metric,health=isHealth(metric),direction=health?(metric==='error-surge'||metric==='checkout-divergence'?'above':'below'):String(p.direction??'above'),condition=health?'threshold':String(p.condition??'threshold'),threshold=health||condition==='anomaly'?0:Number(p.threshold),cooldown=Number(p.cooldown??6)
 insist(Object.hasOwn(ALERT_METRICS,metric),'metric','Choose current visitors, visitors, visits, pageviews, revenue, goal conversions, the conversion rate or a tracking-health check.');insist(direction==='above'||direction==='below','direction','Choose above or below.')
 insist(condition==='threshold'||condition==='anomaly','condition','Choose a fixed threshold or the usual range.');insist(condition==='threshold'||metric!=='current','metric','The usual range is judged for visitors, visits or pageviews per hour, not current visitors.')
 const goal=String(p.goal??'')||null;if(goal){insist(metric==='conversions'||metric==='conversion-rate'||metric==='silent-goal','goal','A goal applies to goal conversions, the conversion rate or a goal that stops firing.');insist(Object.hasOwn({...value.config.goals,...value.config.scrollGoals,...value.config.customGoals},goal),'goal','Choose one of this site’s goals.')}
 insist(metric!=='consent-collapse'||value.config.consent==='required'&&value.config.declinedCounter===true,'metric','The consent rate is known only on a site that requires consent and counts declined consent.')
 insist(metric!=='conversion-rate'||threshold<=100,'threshold','A conversion rate threshold is a percentage from 0 to 100.')
 const segmentId=String(p.segment??'')||null;if(segmentId){insist(metric!=='current','segment','A segment counts visitors, visits or pageviews, not current visitors.');insist(!health,'segment','A tracking-health check watches the whole site, not a segment.');insist((await rows(env,'SELECT 1 FROM vane_segments WHERE id=? AND site_id=?',segmentId,value.id)).length,'segment','Choose one of this site’s segments.')}
 insist((metric==='revenue'?Number.isFinite(threshold)&&Math.abs(threshold*10**minorDigits(value.config.currency??'USD')-Math.round(threshold*10**minorDigits(value.config.currency??'USD')))<0.000001:Number.isInteger(threshold))&&threshold>=0&&threshold<=10000000,'threshold',metric==='revenue'?'Enter an amount from 0 to 10,000,000 in the site currency, using its minor units.':'Enter a whole-number threshold from 0 to 10,000,000.');insist(Number.isInteger(cooldown)&&cooldown>=1&&cooldown<=168,'cooldown','Enter a cool-down from 1 to 168 hours.')
 insist(Number((await rows(env,'SELECT COUNT(*) AS n FROM vane_alerts WHERE site_id=?',value.id))[0].n)<20,'alerts','A site has at most 20 alerts.')
 const allowed=await sitePeople(env,value.id),people=Object.keys(p).filter(k=>k.startsWith('person_')&&p[k]==='on').map(k=>k.slice(7)),hooks=p.webhooks==='on'
 insist(people.every(id=>allowed.some(a=>a.id===id)),'recipients','Choose people who can open this site.');if(hooks)allow(actor,'admin')
 const quiet=[p.quietFrom,p.quietTo].map(v=>String(v??'')),[quietFrom,quietTo]=quiet.map(minutesOf)
 insist(quiet.every(v=>v==='')||Number.isInteger(quietFrom)&&Number.isInteger(quietTo)&&quietFrom!==quietTo,'quiet','Enter both quiet-hour times as HH:MM, or neither.')
 const recipients=JSON.stringify({people:people.length?[...new Set(people)]:[actor.id],webhooks:hooks,chat:await alertDestinations(env,actor,value.id,p)})
 await env.DB.batch([statement(env,'INSERT INTO vane_alerts(id,site_id,metric,condition,direction,threshold,cooldown_hours,recipients_json,quiet_from,quiet_to,segment_id,goal,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)',uid(),value.id,metric,condition,direction,threshold,cooldown,recipients,quiet[0]?quietFrom:null,quiet[0]?quietTo:null,segmentId,goal,actor.id,clock()),auditStatement(env,actor.id,'alert.create',value.id,alertName({metric,condition,direction,threshold,goal},value.config.currency??'USD'))])
 return value.id
}
export async function deleteAlert(env:Env,actor:Actor,id:string) {
 const found=(await rows<Alert>(env,'SELECT * FROM vane_alerts WHERE id=?',id))[0];insist(found,'alert','This alert no longer exists.',404);inScope(actor,found.site_id)
 if(found.created_by!==actor.id)allow(actor,'admin');else allow(actor,'analyst')
 await env.DB.batch([statement(env,'DELETE FROM vane_alerts WHERE id=?',id),auditStatement(env,actor.id,'alert.delete',found.site_id,alertName(found,(await site(env,found.site_id)).config.currency??'USD'))])
 return found.site_id
}
async function measure(env:Env,value:Site,metric:Traffic,now:number,events:string,goal:string|null) {
 if(metric==='current')return currentVisitors(env,value,now)
 return count(env,value,metric,now-HOUR,now+1,events,goal)
}
// What a message is about, beside the alert's own name: a title that says it, or names for the end of that one. `hosts` are
// the site's own hostnames. Pages are left out of chat, which takes no paths, and of the webhook, whose `alert` stays the
// alert's own name, so that a receiver can go on matching it.
interface About { title?:string; names?:string[]; pages?:boolean; hosts?:string[] }
const listed=(names:string[])=>names.slice(0,2).join(', ')+(names.length>2?` and ${names.length-2} more`:'')
const titleOf=(alert:Alert,value:Site,about:About={})=>(about.title??alertName(alert,value.config.currency??'USD'))+(about.names?.length?`${about.title?' ':': '}${listed(about.names)}`:'')
// A follow-up item and its audit entry outlive erased history, so they name no page either.
const itemTitle=(alert:Alert,value:Site,about:About={})=>titleOf(alert,value,about.pages?{}:about)
async function notify(env:Env,alert:Alert,value:Site,text:string,now:number,count:number,bound:string,about:About={}) {
 const title=titleOf(alert,value,{...about,names:about.names?.map(unlinked)}),own=alertName(alert,value.config.currency??'USD'),link=`${env.AUTH_ORIGIN.replace(/\/$/,'')}/app/sites/${encodeURIComponent(value.id)}?section=${alert.metric==='current'?'realtime':'report'}`
 const chosen=JSON.parse(alert.recipients_json) as {people:string[],webhooks:boolean},asked=(await sitePeople(env,value.id)).filter(p=>(chosen.people.length?chosen.people:[alert.created_by]).includes(p.id))
 const waits=await awaitsOwner(env),heldBack=waits?await heldAddresses(env,asked.map(p=>p.email)):new Set<string>(),people=asked.filter(p=>!heldBack.has(p.email))
 const pushed=await sendPush(env,people.map(p=>p.id),{title,site:value.name,link}),mail=operatorMail(env),body=`${value.name}: ${title}. ${text}\n\nOpen Vane: ${link}`
 let emailed=0,unclear=0
 // A person who set the alert for their own address asked for this notice. Anyone they added did not, so theirs carries no kind.
 for(const person of people){if(!mail)break;try{const r=await mail.send({deliveryId:uid(),from:env.MAIL_FROM!,to:[person.email],subject:`${value.name}: ${title}`,text:body,html:`<!doctype html><html><body><p>${escape(body.split('\n')[0])}</p><p><a href="${escape(link)}">Open Vane</a></p></body></html>`,...(person.id===alert.created_by&&{kind:'transactional'})} as any);if(r.status==='accepted')emailed++;else if(r.status==='uncertain')unclear++}catch{unclear++}}
 // API-003: one signed delivery per webhook that takes traffic alerts, with the alert's figures and no visitor field.
 const hooks=chosen.webhooks?(await rows<{id:string,events_json:string}>(env,'SELECT id,events_json FROM vane_webhooks WHERE site_id=?',value.id)).filter(h=>JSON.parse(h.events_json).includes('traffic.alert')):[]
 if(hooks.length)await env.DB.batch(hooks.map(h=>statement(env,"INSERT INTO vane_webhook_deliveries(id,webhook_id,site_id,event,payload,state,attempts,next_at,created_at) VALUES(?,?,?,'traffic.alert',?,'pending',0,?,?)",uid(),h.id,value.id,JSON.stringify({event:'traffic.alert',site_id:value.id,alert:own,...(about.hosts?.length?{hostnames:about.hosts}:{}),metric:alert.metric,condition:isHealth(alert.metric)?'tracking-health':alert.condition,direction:alert.direction,value:count,bound,...(alert.metric==='revenue'?{currency:value.config.currency??'USD'}:{}),seen_at:new Date(now).toISOString()}),now,now)))
 await sendChatAlert(env,alert,about.pages?own:title,count,bound,now)
 const n=(k:number,one:string,many:string)=>k===1?`one ${one}`:`${k} ${many}`,outside=hooks.length||(JSON.parse(alert.recipients_json).chat??[]).length
 if(waits&&(outside||heldBack.size))return `${emailed||pushed?`sent to your team: email accepted by the mail provider for ${n(emailed,'person','people')}, push accepted by ${n(pushed,'browser','browsers')}; to everyone else `:''}${NOT_LIVE}`
 return `${emailed||pushed||outside?'sent':unclear?'not known to have reached anybody':'reached nobody'}: email accepted by the mail provider for ${n(emailed,'person','people')}${unclear?`, no clear answer for ${n(unclear,'person','people')}`:''}; push accepted by ${n(pushed,'browser','browsers')}${chosen.webhooks?`; queued for ${n(hooks.length,'webhook','webhooks')}`:''}`
}
const log=(env:Env,alert:Alert,value:number,bound:number,now:number,sent:boolean,outcome:string,currency:string|null)=>statement(env,'INSERT INTO vane_alert_log(id,alert_id,site_id,metric,condition,direction,threshold,value,seen_at,sent_at,outcome,currency) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',uid(),alert.id,alert.site_id,alert.metric,alert.condition,alert.direction,bound,value,now,sent?now:null,outcome,currency)
async function held(env:Env,alert:Alert,value:Site,now:number,d:string,h:number,holidayName?:string,closedName?:string,maintenance=alert.direction==='below') {
 if(alert.quiet_from!==null&&alert.quiet_to!==null){const zone=value.config.timeZone??'UTC',m=localHour(now,zone)*60+Number(new Intl.DateTimeFormat('en-US',{timeZone:zone,minute:'2-digit'}).format(now)),{quiet_from:f,quiet_to:t}=alert
  if(f<t?m>=f&&m<t:m>=f||m<t)return `held: quiet hours (${clockText(f)}–${clockText(t)})`}
 if(holidayName)return `held: ${holidayName}, a US federal holiday, is not judged against ordinary weeks`
 if(closedName)return `held: ${closedName}, a closed day in the business calendar, is not judged against ordinary weeks`
 const w=maintenance?await maintenanceFor(env,value,d,h):null
 if(w)return `held: scheduled maintenance (${windowText(w)})`
 if(alert.last_sent_at!==null&&now-alert.last_sent_at<alert.cooldown_hours*HOUR)return `held: cool-down of ${alert.cooldown_hours} h since the last send`
 return null
}
async function anomaly(env:Env,alert:Alert,value:Site,now:number,events:string) {
 const zone=value.config.timeZone??'UTC',{day:d,hour:h}=hourToJudge(now,zone,alert.direction),j=await judge(env,value,alert.metric as Exclude<Traffic,'current'>,d,h,events,alert.goal)
 if(!j||j.unmeasured&&alert.direction==='below'||alert.judged_hour===j.start||!(alert.direction==='above'?j.value>j.high:j.value<j.low))return
 const hours=`${WEEKDAY_NAMES[(new Date(Date.parse(d)).getUTCDay()+6)%7]} ${d} ${String(h).padStart(2,'0')}:00–${String(h+1).padStart(2,'0')}:00`
 const text=`${alertAmount(alert.metric,j.value,value.config.currency??'USD')} ${NAMES[alert.metric].toLowerCase()}${goalOf(alert)} ${alert.direction==='above'?'so far in':'in'} ${hours} (${zone}); the usual range for this weekday and hour is ${alertAmount(alert.metric,j.low,value.config.currency??'USD')} to ${alertAmount(alert.metric,j.high,value.config.currency??'USD')}.`
 const reason=await held(env,alert,value,now,d,h,j.holiday,j.closed),alone=reason||alert.direction==='below'?'':oneVisitorAlertText(await oneVisitorBetween(env,value.id,j.start,Math.min(j.start+HOUR,now+1),events)),outcome=reason??await notify(env,alert,value,`${text}${alone} ${await alertExplanation(env,value,j.start,Math.min(j.start+HOUR,now),events)}`,now,j.value,`${alertAmount(alert.metric,j.low,value.config.currency??'USD')} to ${alertAmount(alert.metric,j.high,value.config.currency??'USD')}`)
 await env.DB.batch([statement(env,'UPDATE vane_alerts SET judged_hour=?,last_sent_at=? WHERE id=?',j.start,reason?alert.last_sent_at:now,alert.id),log(env,alert,j.value,alert.metric==='revenue'?(alert.direction==='above'?j.high:j.low):Math.round(alert.direction==='above'?j.high:j.low),now,!reason,`${outcome}; usual range ${alertAmount(alert.metric,j.low,value.config.currency??'USD')} to ${alertAmount(alert.metric,j.high,value.config.currency??'USD')} for ${hours}`,alert.metric==='revenue'?value.config.currency??'USD':null)])
 if(!reason)await openItem(env,value,alert.id,alertName(alert,value.config.currency??'USD'),alert.created_by,now)
}
// A fixed "below" alert watches the whole site, and the busy hostnames keep it above its threshold while one of them has
// lost its tag. So once an hour such an alert also looks for a hostname without a page load since a time when visitors
// usually arrive there (silent-hours.ts), beside others that were counted. Each silence is told once: vane_alerts.silent_json
// holds the hostname until it is counted again. Inside quiet hours or maintenance it waits there and is told an hour later.
interface Silent { since:number; usual:number; seen:number; told:number|null }
type Lookup=(value:Site)=>Promise<{silent:SilentTime[],last:Map<string,number>}>
const watchesHostnames=(a:Alert)=>a.condition==='threshold'&&a.direction==='below'&&!a.segment_id&&['visitors','visits','pageviews'].includes(a.metric)
function silentNow(env:Env,now:number):Lookup {
 const found=new Map<string,ReturnType<Lookup>>()
 const look:Lookup=async value=>{
  const zone=value.config.timeZone??'UTC',today=localDay(now,zone),day=(n:number)=>new Date(Date.parse(today)+n*86400000).toISOString().slice(0,10)
  const last=new Map((await rows<{hostname:string,at:number}>(env,"SELECT hostname,MAX(at) AS at FROM vane_events WHERE site_id=? AND kind='pageview' AND import_job IS NULL AND hostname IS NOT NULL AND day>=? GROUP BY hostname",value.id,day(-3))).map(r=>[r.hostname,Number(r.at)]))
  // The four weeks to compare with are read only when a hostname beside others was quiet for an hour.
  const quiet=last.size>1&&[...last.values()].some(at=>at<=now-HOUR)
  const silent=quiet?(await silentHours(env,value,today,day(1),now,['site','hostname'])).filter(s=>s.ongoing&&s.kind==='hostname'):[],shut=await closedAddresses(env,value,silent.map(s=>s.name),today)
  return {last,silent:silent.filter(s=>!shut(s.name,s.end))}
 }
 return value=>{let one=found.get(value.id);if(!one)found.set(value.id,one=look(value));return one}
}
const silentText=(names:[string,Silent][],zone:string,empty=false)=>`No page load arrived from ${names.map(([name,s])=>`${name} since ${new Intl.DateTimeFormat('en-US',{timeZone:zone,month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'}).format(s.since)}, when about ${s.usual} visitors usually arrive`).join('; ')}. The rest of the site was counted in that time${empty?', though not in the last hour':''}. Its tag may be missing: open a page there and look. If it was, write a note on the chart for that time. If the address was closed on purpose, take it out of Extra allowed origins in Settings.`
async function watchHostnames(env:Env,alert:Alert,value:Site,now:number,look:Lookup) {
 const hour=Math.floor(now/HOUR);if(alert.judged_hour===hour)return
 const {silent,last}=await look(value),zone=value.config.timeZone??'UTC',known:Record<string,Silent>=JSON.parse(alert.silent_json??'{}')
 const missed=await unmeasured(env,value.id,Math.min(now,...Object.values(known).map(s=>s.since)),now+1)
 const allowed=JSON.parse(allowedHostnames(value)) as string[]
 const state=Object.fromEntries(Object.entries(known).filter(([name,s])=>allowed.includes(name)&&(last.get(name)??0)<=s.seen&&(s.told||!missed(s.since,now+1))))
 const added=silent.filter(s=>!state[s.name]);for(const s of added)state[s.name]={since:s.start,usual:s.usual,seen:now,told:null}
 const waiting=Object.entries(state).filter(([,s])=>!s.told),at=(t:number)=>held(env,{...alert,last_sent_at:null},value,t,localDay(t,zone),localHour(t,zone),holiday(localDay(t,zone)))
 const reason=waiting.length?await at(now)??await at(now-HOUR):null,names=waiting.map(([name])=>name),writes:D1PreparedStatement[]=[],save=()=>statement(env,'UPDATE vane_alerts SET judged_hour=?1,silent_json=?2 WHERE id=?3 AND judged_hour IS NOT ?1',hour,Object.keys(state).length?JSON.stringify(state):null,alert.id)
 if(!waiting.length||reason){
  if(reason&&added.length)writes.push(log(env,alert,0,alert.threshold,now,false,`${reason}; no page load from ${added.map(s=>s.name).join(', ')}`,null))
  await env.DB.batch([save(),...writes]);return
 }
 for(const [,s] of waiting)s.told=now
 // Two runs may overlap. The one that changes the row sends.
 if(!(await save().run()).meta.changes)return
 const about:About={title:'No page loads from',names,hosts:names},usual=waiting.reduce((n,[,s])=>n+s.usual,0)
 const outcome=await notify(env,alert,value,silentText(waiting,zone),now,0,`about ${usual} visitors`,about)
 await log(env,alert,0,alert.threshold,now,true,`${outcome}; no page load from ${names.join(', ')}`,null).run()
 await openItem(env,value,alert.id,itemTitle(alert,value,about),alert.created_by,now)
}
export async function runAlerts(env:Env,now=clock()) {
 const look=silentNow(env,now)
 await each(await rows<Alert>(env,'SELECT * FROM vane_alerts ORDER BY created_at'),async alert=>{
  if(isHealth(alert.metric))return
  const value=await site(env,alert.site_id),zone=value.config.timeZone??'UTC'
  // A segment alert reads only the segment's kept visits, found once per check over the days its windows need.
  const filters=alert.segment_id?(await rows<{filters_json:string}>(env,'SELECT filters_json FROM vane_segments WHERE id=? AND site_id=?',alert.segment_id,value.id))[0]:null
  if(alert.segment_id&&!filters)return
  const kept=filters?await keptVisits(env,JSON.stringify([value.id]),JSON.parse(filters.filters_json),localDay(now-(alert.condition==='anomaly'?58:9)*86400000,zone),localDay(now+86400000,zone),'vane_events',value.config.sourceRules??[]):null,events=kept?.events??'vane_events'
  try{
  if(alert.condition==='anomaly'){await anomaly(env,alert,value,now,events);return}
  const count=await measure(env,value,alert.metric,now,events,alert.goal)
  if(count===null)return
  const crossed=alert.direction==='above'?count>alert.threshold:count<alert.threshold
  if(!crossed){if(alert.crossed)await statement(env,'UPDATE vane_alerts SET crossed=0 WHERE id=?',alert.id).run();if(watchesHostnames(alert))await watchHostnames(env,alert,value,now,look);return}
  const from=now-(alert.metric==='current'?300000:HOUR),waiting=alert.crossed===HELD_LOW
  if(alert.crossed&&!waiting)return
  // Part of the window was not measured: a low count is unknown and is judged again once the window is past the outage.
  if(alert.direction==='below'&&(await unmeasured(env,value.id,from,now+1))(from,now+1))return
  const holds=(at:number,sent=alert.last_sent_at)=>held(env,{...alert,last_sent_at:sent},value,at,localDay(at,zone),localHour(at,zone)),reason=await holds(now)
  // Held before and still low: told once nothing holds it and the window began after the quiet hours or maintenance.
  if(waiting&&(reason||await holds(from,null)))return
  // The site fell below its threshold because one hostname went silent: name it, and do not tell it a second time.
  const gone=!reason&&watchesHostnames(alert)?(await look(value)).silent:[],known:Record<string,Silent>=JSON.parse(alert.silent_json??'{}')
  for(const s of gone)known[s.name]={since:s.start,usual:s.usual,seen:now,told:now}
  const about:About=gone.length?{names:gone.map(s=>`no page loads from ${s.name}`),hosts:gone.map(s=>s.name)}:{},alone=reason||alert.direction==='below'||alert.metric==='current'?'':oneVisitorAlertText(await oneVisitorBetween(env,value.id,from,now+1,events))
  const outcome=reason??await notify(env,alert,value,`Now ${alertAmount(alert.metric,count,value.config.currency??'USD')}.${alone} ${gone.length?`${silentText(gone.map(s=>[s.name,known[s.name]!]),zone,count===0)} `:''}${await alertExplanation(env,value,from,now,events)}`,now,count,alert.metric==='revenue'?alertAmount(alert.metric,alert.threshold,value.config.currency??'USD'):String(alert.threshold),about)
  await env.DB.batch([statement(env,'UPDATE vane_alerts SET crossed=?,last_sent_at=?,silent_json=? WHERE id=?',reason&&alert.direction==='below'?HELD_LOW:1,reason?alert.last_sent_at:now,gone.length?JSON.stringify(known):alert.silent_json,alert.id),log(env,alert,count,alert.threshold,now,!reason,outcome,alert.metric==='revenue'?value.config.currency??'USD':null)])
  if(!reason)await openItem(env,value,alert.id,itemTitle(alert,value,about),alert.created_by,now)
  }finally{await kept?.release()}
 })
}
// ALERT-002: a tracking-health finding of the daily check goes out like a fixed-threshold crossing: once when a check
// finds it, again only after a check no longer does. Inside quiet hours or the cool-down it is held and logged, and sent
// once at the first run after them: the day it is about is over, so waiting an hour more would tell nothing new
// (maintenance windows hold hourly drops, not a whole judged day). A recorded tracking outage that covers the day in the
// meantime answers it. While a finding lasts, a name that it did not hold before is told too: a hostname that was taken out
// of use stays silent for weeks, and must not mute the warning about the rest of the site. vane_alerts.silent_json holds
// the names as digests, because a page's path may not outlive erased history there. Its message explains the judged day as every alert does, and a sent one opens a follow-up item. A
// day the check does not judge changes nothing.
export interface Found { value:number; text:string; bound:string; title?:string; names?:string[]; pages?:boolean; hosts?:string[] }
export const HELD=HELD_LOW
export async function raiseHealth(env:Env,alert:Alert,value:Site,found:Found|null|undefined,names:{about:string[],counted:()=>Promise<string[]>},now:number,from:number,to:number,outage?:TrackingOutage) {
 if(found===undefined)return
 const waiting=alert.crossed===HELD_LOW
 const told=alert.crossed&&alert.silent_json?JSON.parse(alert.silent_json) as string[]:null
 const about=await Promise.all([...new Set(names.about)].map(digest)),back=told?.length?new Set(await Promise.all((await names.counted()).map(digest))):null
 // Told before and not counted since: still the same silence.
 const lasting=(told??[]).filter(name=>!back!.has(name)),state=JSON.stringify([...new Set([...lasting,...about])].sort())
 if(!found||waiting&&(await unmeasured(env,value.id,from,to))(from,to)){
  if(alert.crossed)await statement(env,'UPDATE vane_alerts SET crossed=?,silent_json=? WHERE id=?',lasting.length&&!waiting?1:0,state,alert.id).run()
  return
 }
 if(alert.crossed&&!waiting&&!(told&&about.some(name=>!told.includes(name)))){
  if(state!==alert.silent_json)await statement(env,'UPDATE vane_alerts SET silent_json=? WHERE id=? AND crossed=1',state,alert.id).run()
  return
 }
 const zone=value.config.timeZone??'UTC',reason=await held(env,alert,value,now,localDay(now,zone),localHour(now,zone),undefined,undefined,false)
 if(waiting&&reason)return
 // Two runs may overlap. The one that changes the row sends.
 if(!(await statement(env,'UPDATE vane_alerts SET crossed=?,last_sent_at=?,silent_json=? WHERE id=? AND crossed=? AND silent_json IS ?',reason?HELD_LOW:1,reason?alert.last_sent_at:now,state,alert.id,alert.crossed,alert.silent_json).run()).meta.changes)return
 const outcome=reason??await notify(env,alert,value,`${found.text} ${await alertExplanation(env,value,from,to)}`,now,found.value,found.bound,found)
 await log(env,alert,found.value,0,now,!reason,`${outcome}; ${waiting?'held before; ':''}${found.bound}`,null).run()
 if(!reason)await openItem(env,value,alert.id,itemTitle(alert,value,found),alert.created_by,now,outage)
}
/** Each alert of the site with its last message and what came of it, for an agent that has to know whether the owner was told.
 * A later one that was held back stands apart, so that it does not hide a message that reached nobody. It names no person. */
export async function alertStates(env:Env,value:Site) {
 const [alerts,entries]=await Promise.all([siteAlerts(env,value.id),rows<{alert_id:string,seen_at:number,sent_at:number|null,outcome:string}>(env,`SELECT alert_id,seen_at,sent_at,outcome FROM (
  SELECT *,ROW_NUMBER() OVER (PARTITION BY alert_id,sent_at IS NULL ORDER BY seen_at DESC) AS place FROM vane_alert_log WHERE site_id=?) WHERE place=1`,value.id)])
 const iso=(at:number)=>new Date(at).toISOString()
 return alerts.map(a=>{
  const sent=entries.find(e=>e.alert_id===a.id&&e.sent_at!==null),kept=entries.find(e=>e.alert_id===a.id&&e.sent_at===null),at=sent?.sent_at??a.last_sent_at
  return {alert:alertName(a,value.config.currency??'USD'),last_sent_at:at===null?null:iso(at),last_outcome:sent?.outcome??null,...(kept&&kept.seen_at>(at??0)?{not_sent:{at:iso(kept.seen_at),why:kept.outcome}}:{})}
 })
}
export const siteAlerts=(env:Env,siteId:string)=>rows<Alert>(env,'SELECT * FROM vane_alerts WHERE site_id=? ORDER BY created_at',siteId)
export const alertLog=(env:Env,siteId:string)=>rows<{metric:Metric,condition:string,direction:string,threshold:number,value:number,seen_at:number,sent_at:number|null,outcome:string,currency:string|null}>(env,'SELECT metric,condition,direction,threshold,value,seen_at,sent_at,outcome,currency FROM vane_alert_log WHERE site_id=? ORDER BY seen_at DESC LIMIT 20',siteId)
