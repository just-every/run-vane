import { allow, inScope, insist, rows, site, sites, statement, type Actor, type Env, type Site } from './core'
import { auditStatement } from './audit'
import { clock } from './clock'
import { closedAddresses, movedHostnames, usualHostnames } from './closed-addresses'
import { each } from './each'
import { localDay } from './visitors'
import { instant } from './email-reports'
import { unmeasured } from './tracking-outages'
import { BASELINE_WEEKS, MIN_BASELINE_DAYS } from './explain'
import { holiday, localHour, siteWindows, T95, WEEKDAY_NAMES } from './alert-baseline'
import { clockText, HEALTH_METRICS, HELD, raiseHealth, type Alert, type Found } from './traffic-alerts'
import { recordText, silentHours, silentHoursText, type SilentTime } from './silent-hours'
import { missing, quietness, READ_DAYS, stopped, type Stretch } from './stopped-names'
import { asksMore, consentPeriod } from './consent-change'
import { checkoutEnabled } from './checkout-webhook'
import { checkoutReport } from './ecommerce'
import { unlinked } from './unlinked'
// ALERT-002: the daily tracking-health check. Once a day, at the first 5-minute cron run at or after the local time the
// owner sets (09:00 by default, in the site's time zone), Vane judges the local day before against its baseline days:
// the same weekday in the 8 weeks before, leaving out US federal holidays, closed days and days before the site's first
// event (REPORT-003's baseline days), with at least 4 of them. A US federal holiday or a closed day is not judged, nor is
// a day with a recorded tracking outage, such as the one a restore leaves; both stay out of baselines. It finds
// - a silent site: no page load on the day, after page loads on every baseline day;
// - a silent goal: a goal with no conversion on the day while page loads continue, when chance does not explain it
//   (stopped-names.ts); it names the latest deploy or release annotation (DASH-009) dated from its last conversion's day on;
// - a silent page: a stored path (after the site's rewrite rules, so a template such as /orders/:id is one path) with no
//   pageview on the day while the rest of the site still sends, by the same rule;
// - silent hours: a stretch of the day in which the site, a hostname or a page sent nothing though visitors usually
//   arrive then (silent-hours.ts). The silent-site and silent-page alerts tell it when the whole day was not silent;
// - a collection-error surge: at least 10 page loads refused as collection errors (COVERAGE-001) on the day, more than
//   the top of the baseline days' 95% prediction interval (mean + t·s·√(1 + 1/n), one decimal);
// - a consent-rate collapse, on a site that requires consent and counts declined consent: with at least 20 page loads
//   reaching Vane on the day, admitted page loads over admitted plus declined ones fall under half their mean rate on
//   the baseline days (each day with a page load reaching Vane, at least 4).
// The overview reads how many of the site's goals converted on the judged day, and when the check ran.
const DAY=86400000,DEFAULT_MINUTE=9*60,MIN_ERRORS=10,MIN_REACHED=20,PAGES_LISTED=10,PAGES_JUDGED=500
const shift=(d:string,n:number)=>new Date(Date.parse(d)+n*DAY).toISOString().slice(0,10)
const weekdayOf=(d:string)=>WEEKDAY_NAMES[(new Date(Date.parse(d)).getUTCDay()+6)%7]!
const round1=(n:number)=>Math.round(n*10)/10
type CheckoutCounts = NonNullable<Awaited<ReturnType<typeof checkoutReport>>>['totals']
export interface HealthResult { day:string; baseline:string[]; notJudged:string|null; unknown?:boolean; pageviews:number; goals:{name:string,conversions:number}[]; siteSilent:boolean; silentGoals:{name:string,last:string|null,deploy:{day:string,kind:string,text:string}|null,stretch?:Stretch}[]; silentPages:string[]; pageStretches?:Record<string,Stretch>; silentHours?:SilentTime[]; errors:{count:number,low:number,high:number,surge:boolean}; consent:{rate:number,usual:number,reached:number,collapse:boolean}|null; checkout?:CheckoutCounts }
export async function checkHealth(env:Env,value:Site,now:number):Promise<HealthResult> {
 const zone=value.config.timeZone??'UTC',today=localDay(now,zone),day=shift(today,-1)
 const first=(await rows<{d:string|null}>(env,`SELECT MIN(d) AS d FROM (
  SELECT MIN(day) AS d FROM vane_events WHERE site_id=?1
  UNION ALL SELECT MIN(day) AS d FROM vane_checkout_orders WHERE site_id=?1 AND gross_minor IS NOT NULL
 )`,value.id))[0]?.d??null
 const closed=Object.fromEntries((await rows<{day:string,label:string}>(env,'SELECT day,label FROM vane_closed_days WHERE site_id=?',value.id)).map(r=>[r.day,r.label]))
 const start=(d:string)=>instant(d,0,zone),gap=await unmeasured(env,value.id,start(shift(day,-READ_DAYS)),start(today)),missed=(d:string)=>gap(start(d),start(shift(d,1)))
 const baseline=Array.from({length:BASELINE_WEEKS},(_,i)=>shift(day,-7*(i+1))).filter(b=>!holiday(b)&&!closed[b]&&!missed(b)&&first!==null&&b>=first),days=JSON.stringify([day,...baseline])
 const within='site_id=? AND day IN (SELECT value FROM json_each(?))'
 const [loads,converted,counted]=await Promise.all([
  rows<{day:string,n:number}>(env,`SELECT day,COUNT(*) AS n FROM vane_events WHERE ${within} AND kind='pageview' GROUP BY day`,value.id,days),
  rows<{day:string,kind:string,n:number}>(env,`SELECT day,kind,COUNT(*) AS n FROM vane_events WHERE ${within} AND kind<>'pageview' GROUP BY day,kind`,value.id,days),
  rows<{day:string,reason:string,n:number}>(env,`SELECT day,reason,SUM(count) AS n FROM vane_exclusions WHERE ${within} AND reason IN ('collection-error','consent-declined') GROUP BY day,reason`,value.id,days)])
 const table=(list:{day:string,n:number}[],key:(r:any)=>string=()=>'')=>{const m=new Map<string,number>();for(const r of list)m.set(r.day+'\t'+key(r),(m.get(r.day+'\t'+key(r))??0)+Number(r.n));return (d:string,k='')=>m.get(d+'\t'+k)??0}
 const pageviewsOn=table(loads),conversionsOn=table(converted,r=>r.kind),errorsOn=table(counted.filter(r=>r.reason==='collection-error')),declinedOn=table(counted.filter(r=>r.reason==='consent-declined'))
 const pageviews=pageviewsOn(day),names=Object.keys({...value.config.goals,...value.config.scrollGoals,...value.config.customGoals}),goals=names.map(name=>({name,conversions:conversionsOn(day,name)}))
 const notJudged=holiday(day)?`${holiday(day)}, a US federal holiday`:closed[day]?`${closed[day]}, a closed day in the business calendar`:missed(day)?'part of it was not measured, by the tracking outage on record':baseline.length<MIN_BASELINE_DAYS?`fewer than ${MIN_BASELINE_DAYS} earlier ${weekdayOf(day)}s to compare`:null
 const judged=notJudged===null,everyBaseline=(n:(d:string)=>number)=>baseline.every(d=>n(d)>0)
 const xs=baseline.map(d=>errorsOn(d)),n=xs.length,mean=n?xs.reduce((a,x)=>a+x,0)/n:0,sd=n>1?Math.sqrt(xs.reduce((a,x)=>a+(x-mean)**2,0)/(n-1)):0,half=judged?T95[n-1]!*sd*Math.sqrt(1+1/n):0
 const errors={count:errorsOn(day),low:Math.max(0,round1(mean-half)),high:round1(mean+half),surge:false};errors.surge=judged&&errors.count>=MIN_ERRORS&&errors.count>errors.high
 let silentGoals:HealthResult['silentGoals']=[],silentPages:string[]=[]
 const pageStretches:Record<string,Stretch>={}
 if(judged&&pageviews>0){
  const since=shift(day,-READ_DAYS),[names,consents]=await Promise.all([namesByDay(env,value,since,day),consentPeriod(env,value,since,today)])
  // Where visitors are asked since some day, each empty day after it says less.
  const asked=asksMore(consents)?.day,quiet=quietness(pageviews,baseline.map(d=>pageviewsOn(d)),asked!==undefined&&baseline.some(d=>d<asked))
  const counted=[...names.site.keys()].sort().filter(d=>!holiday(d)&&!closed[d]&&!missed(d))
  // A site that deploys every few days has a deploy beside every quiet day, so there it explains nothing.
  const deploys=(await rows<{day:string}>(env,"SELECT DISTINCT day FROM vane_annotations WHERE site_id=? AND kind IN ('deploy','release') AND day>? AND day<=?",value.id,shift(day,-14),day)).map(r=>r.day)
  const changedSince=(n:Map<string,number>)=>{const last=[...n.keys()].sort().at(-1);return deploys.length<=2&&last!==undefined&&deploys.some(d=>d>=last)}
  // Undefined: it was counted, or chance explains the day without it.
  const silence=(n:Map<string,number>,judged:number):{stretch?:Stretch}|undefined=>{
   if(missing(baseline.map(d=>n.get(d)??0),quiet,judged))return {}
   const stretch=stopped(n,counted,judged,{changed:changedSince(n),...(asked?{asked}:{})})
   return stretch?stretch.longest===0&&stretch.days===1&&everyBaseline(d=>n.get(d)??0)?{}:{stretch}:undefined
  }
  const quietGoals=goals.filter(g=>g.conversions===0)
  silentGoals=(await Promise.all(quietGoals.map(async g=>{
   const found=silence(names.goals.get(g.name)??new Map(),quietGoals.length);if(!found)return []
   const last=(await rows<{d:string|null}>(env,"SELECT MAX(day) AS d FROM vane_events WHERE site_id=? AND kind=? AND day<?",value.id,g.name,day))[0]?.d??null
   const deploy=(await rows<{day:string,kind:string,text:string}>(env,"SELECT day,kind,text FROM vane_annotations WHERE site_id=? AND kind IN ('deploy','release') AND day>=? AND day<=? ORDER BY at DESC LIMIT 1",value.id,last??day,day))[0]??null
   return [{name:g.name,last,deploy,...found}]
  }))).flat()
  for(const [path,n] of names.pages){
   if(silentPages.length===PAGES_LISTED)break
   const found=silence(n,names.pages.size);if(!found)continue
   silentPages.push(path);if(found.stretch)pageStretches[path]=found.stretch
  }
 }
 let consent:HealthResult['consent']=null
 if(value.config.consent==='required'&&value.config.declinedCounter===true){
  const rates=baseline.flatMap(d=>{const reached=pageviewsOn(d)+declinedOn(d);return reached?[pageviewsOn(d)/reached]:[]}),reached=pageviews+declinedOn(day),usual=rates.length?rates.reduce((a,r)=>a+r,0)/rates.length:0,rate=reached?pageviews/reached:0
  consent={rate:round1(rate*100),usual:round1(usual*100),reached,collapse:judged&&rates.length>=MIN_BASELINE_DAYS&&reached>=MIN_REACHED&&rate<usual/2}
 }
 const checkout=judged&&await checkoutEnabled(env,value.id)?(await checkoutReport(env,value,day,today,'vane_events'))?.totals:undefined
 const hours=await silentHours(env,value,day,today,now,undefined,undefined,await siteWindows(env,value.id)),shut=await closedAddresses(env,value,hours.filter(s=>s.kind!=='site').map(s=>s.name),day)
 return {day,baseline,notJudged,unknown:Boolean(holiday(day)||closed[day]||missed(day)),pageviews,goals,siteSilent:judged&&pageviews===0&&everyBaseline(pageviewsOn),silentGoals,silentPages,pageStretches,silentHours:hours.filter(s=>s.kind==='site'||!shut(s.name,s.end)),errors,consent,checkout}
}
// How often each goal, and each page without a page load on the judged day, was counted per day. Of the pages those that are
// often visited come first, and one that is new or was seen on a few days only is left out. So is what a goal or page had on an
// address that the site no longer allows, unless it is a goal of one that moved into another address of the site.
async function namesByDay(env:Env,value:Site,since:string,day:string) {
 const siteId=value.id,earliest=shift(day,-7*MIN_BASELINE_DAYS),usual=await usualHostnames(env,value,since,earliest),withMoved=usual===null?null:JSON.stringify([...JSON.parse(usual),...await movedHostnames(env,value,since,day)]),on=(hostname:string,at:string)=>`(${at} IS NULL OR ${hostname} IS NULL OR ${hostname} IN (SELECT value FROM json_each(${at})))`
 const [site,converted,paths]=await Promise.all([
  rows<{day:string,n:number}>(env,"SELECT day,COUNT(*) AS n FROM vane_events WHERE site_id=? AND kind='pageview' AND day>=? AND day<=? GROUP BY day",siteId,since,day),
  rows<{name:string,day:string,n:number}>(env,`SELECT kind AS name,day,COUNT(*) AS n FROM vane_events WHERE site_id=?1 AND kind<>'pageview' AND day>=?2 AND day<=?3 AND ${on('hostname','?4')} GROUP BY kind,day`,siteId,since,day,withMoved),
  rows<{name:string,day:string,n:number}>(env,`WITH quiet AS (SELECT path,COUNT(*) AS loads FROM vane_events WHERE site_id=?1 AND kind='pageview' AND day>=?2 AND day<=?3
    AND ${on('hostname','?5')} GROUP BY path HAVING MAX(day)<?3 AND MIN(day)<=?4 AND COUNT(DISTINCT day)>=${MIN_BASELINE_DAYS} ORDER BY loads DESC,path LIMIT ${PAGES_JUDGED})
   SELECT e.path AS name,e.day,COUNT(*) AS n FROM quiet q JOIN vane_events e ON e.site_id=?1 AND e.kind='pageview' AND e.day>=?2 AND e.day<=?3 AND e.path=q.path AND ${on('e.hostname','?5')}
   GROUP BY e.path,e.day ORDER BY q.loads DESC,e.path,e.day`,siteId,since,day,earliest,usual)])
 const grouped=(list:{name:string,day:string,n:number}[])=>{const names=new Map<string,Map<string,number>>();for(const r of list){if(!names.has(r.name))names.set(r.name,new Map());names.get(r.name)!.set(r.day,Number(r.n))}return names}
 return {site:new Map(site.map(r=>[r.day,Number(r.n)])),goals:grouped(converted),pages:grouped(paths)}
}
const stretchText=(s:Stretch,what:string)=>`no ${what} on ${s.days===1?'that day':`any of the ${s.days} days up to then`}; in the weeks before it ${s.longest?`was never without one for more than ${s.longest===1?'one day':`${s.longest} days`} of those compared`:'had one on every day compared'}`
// The names a finding is about ('' is the whole site), so that a second fault is told while the first one lasts. Of pages
// only the busy ones in silentHours count: after a redesign many small ones go at once, and one message is enough.
const subjects=(alert:Alert,r:HealthResult)=>alert.metric==='silent-goal'?r.silentGoals.map(g=>g.name)
 :alert.metric==='silent-page'?(r.silentHours??[]).filter(s=>s.kind==='page').map(s=>s.name)
 :alert.metric==='silent-site'?[...(r.siteSilent?['']:[]),...(r.silentHours??[]).filter(s=>s.kind!=='page').map(s=>s.name)]:[]
// The names that were counted on the judged day. A silence that was told ends for these alone: a shop without visitors on
// Sundays is not back because its Sunday raises nothing.
async function countedNames(env:Env,siteId:string,alert:Alert,r:HealthResult):Promise<string[]> {
 if(alert.metric==='silent-goal')return r.goals.filter(g=>g.conversions>0).map(g=>g.name)
 if(alert.metric!=='silent-site'&&alert.metric!=='silent-page')return []
 const name=alert.metric==='silent-site'?'hostname':"COALESCE(hostname,'')||path"
 const found=await rows<{name:string|null}>(env,`SELECT DISTINCT ${name} AS name FROM vane_events WHERE site_id=? AND kind='pageview' AND import_job IS NULL AND day=?`,siteId,r.day)
 return found.length?['',...found.map(f=>f.name??'')]:[]
}
// What a tracking-health alert reports from a check: undefined when the day was not judged, null when its condition is clear.
function finding(alert:Alert,r:HealthResult,zone:string):Found|null|undefined {
 // Silent hours have their own comparison, so they are told on a day that the weekday comparison cannot judge yet.
 const partly=silentPart(alert,r,zone)
 if(partly&&(alert.metric==='silent-site'||!r.silentPages.length))return partly
 // So is their end: only a day that Vane cannot know about leaves the alert as it was.
 if(r.notJudged&&r.unknown===false&&(alert.metric==='silent-site'||alert.metric==='silent-page'))return null
 return judgedFinding(alert,r,zone,partly)
}
function silentPart(alert:Alert,r:HealthResult,zone:string):Found|null {
 const hours=(r.silentHours??[]).filter(s=>alert.metric==='silent-page'?s.kind==='page'&&!r.silentPages.includes(s.name.slice(s.name.indexOf('/'))):alert.metric==='silent-site'&&s.kind!=='page'&&!r.siteSilent)
 if(!hours.length)return null
 const names=[...new Set(hours.map(s=>s.name))],usual=hours.reduce((n,s)=>n+s.usual,0),whole=hours.some(s=>s.kind==='site')
 return {value:names.length,text:`No page load arrived from ${silentHoursText(hours,zone,unlinked)} (${zone}).${whole?'':' The rest of the site was counted in that time.'} If the tag was missing, that belongs beside the figures. ${recordText(hours)}${!whole&&alert.metric==='silent-site'?' If the address was closed on purpose, the owner can take it out of Extra allowed origins in Settings.':''}`,bound:`about ${usual} visitors`,
  ...(whole?{title:'Tracking health: the site sent no page loads for part of a day'}:alert.metric==='silent-site'?{title:'Tracking health: no page loads for part of a day from',names,hosts:names}:{names,pages:true})}
}
function judgedFinding(alert:Alert,r:HealthResult,zone:string,partly:Found|null):Found|null|undefined {
 if(r.notJudged)return undefined
 const on=`on ${r.day} (${zone})`,base=`each of the ${r.baseline.length} earlier ${weekdayOf(r.day)}s compared (${r.baseline.join(', ')})`
 if(alert.metric==='silent-site')return r.siteSilent?{value:0,text:`No page load arrived ${on}; the site had page loads on ${base}.`,bound:`page loads on ${base}`}:null
 if(alert.metric==='silent-goal'){
  const goals=r.silentGoals.filter(g=>!alert.goal||g.name===alert.goal)
  return goals.length?{value:goals.length,text:`${goals.map(g=>`Goal ${g.name} had no conversion ${on}${g.deploy?`, after the ${g.deploy.kind} “${g.deploy.text}” on ${g.deploy.day}`:', with no deploy or release annotated since its last conversion'}; ${g.stretch?`it had ${stretchText(g.stretch,'conversion')}`:`it converted on ${base}`}, last on ${g.last}`).join('. ')}. The site had ${r.pageviews} page loads that day.`,bound:goals.every(g=>g.stretch)?'conversions more often in the weeks before':`conversions on ${base}`,...(alert.goal?{}:{names:goals.map(g=>g.name)})}:null
 }
 if(alert.metric==='silent-page'){
  if(!r.silentPages.length)return null
  const daily=r.silentPages.filter(p=>!r.pageStretches?.[p]),rest=r.silentPages.filter(p=>r.pageStretches?.[p])
  const text=[...(daily.length?[`${daily.map(unlinked).join(', ')} sent no pageview ${on} while the rest of the site sent ${r.pageviews}; ${daily.length===1?'it':'each'} had pageviews on ${base}.`]:[]),
   ...rest.map(p=>`${unlinked(p)} sent no pageview ${on}${daily.length?'':` while the rest of the site sent ${r.pageviews}`}: it had ${stretchText(r.pageStretches![p]!,'pageview')}.`),...(partly?[partly.text]:[])].join(' ')
  return {value:r.silentPages.length+(partly?.value??0),text,bound:daily.length?`pageviews on ${base}`:'pageviews more often in the weeks before',names:[...r.silentPages,...(partly?.names??[])],pages:true}
 }
 if(alert.metric==='error-surge')return r.errors.surge?{value:r.errors.count,text:`${r.errors.count} page loads were refused as collection errors ${on}; the usual range for a ${weekdayOf(r.day)} is ${r.errors.low} to ${r.errors.high}.`,bound:`${r.errors.low} to ${r.errors.high}`}:null
 if(alert.metric==='consent-collapse')return r.consent?.collapse?{value:r.consent.rate,text:`The consent rate fell to ${r.consent.rate}% of the ${r.consent.reached} page loads that reached Vane ${on}, under half its usual ${r.consent.usual}% on ${base}.`,bound:`under ${round1(r.consent.usual/2)}%`}:null
 if(alert.metric==='checkout-divergence'&&r.checkout){
  const {browserReported,confirmed,unconfirmed,serverOnly}=r.checkout,gap=unconfirmed+serverOnly
  const details=`${browserReported} browser-reported, ${confirmed} matched, ${unconfirmed} unconfirmed and ${serverOnly} server-only`
  return gap?{value:gap,text:`Vane found ${gap} unmatched checkout orders ${on} (${details}).`,bound:details}:null
 }
 return null
}
const localMinute=(at:number,zone:string)=>localHour(at,zone)*60+Number(new Intl.DateTimeFormat('en-US',{timeZone:zone,minute:'2-digit'}).format(at))
export async function runHealth(env:Env,now=clock()) {
 const metrics=JSON.stringify(Object.keys(HEALTH_METRICS)),HEALTH_ALERTS='SELECT * FROM vane_alerts WHERE site_id=? AND metric IN (SELECT value FROM json_each(?))'
 const raise=async(value:Site,result:HealthResult,alerts:Alert[])=>{
  const zone=value.config.timeZone??'UTC',from=instant(result.day,0,zone),to=instant(shift(result.day,1),0,zone)
  await each(alerts,async alert=>{
   const outage=alert.metric==='silent-site'&&result.siteSilent?{day:result.day,baseline:result.baseline,version:value.version}:undefined
   await raiseHealth(env,alert,value,finding(alert,result,zone),{about:subjects(alert,result),counted:()=>countedNames(env,value.id,alert,result)},now,from,to,outage)
  })
 }
 await each(await sites(env),async value=>{
  const zone=value.config.timeZone??'UTC',today=localDay(now,zone),state=(await rows<{check_minute:number,checked_day:string|null,result_json:string|null}>(env,'SELECT check_minute,checked_day,result_json FROM vane_health WHERE site_id=?',value.id))[0],minute=state?.check_minute??DEFAULT_MINUTE
  if(state?.checked_day===today||localMinute(now,zone)<minute){
   // Nothing to check now. What the last check found and quiet hours or a cool-down held goes out once they are over.
   const waiting=state?.result_json?await rows<Alert>(env,`${HEALTH_ALERTS} AND crossed=${HELD}`,value.id,metrics):[]
   if(waiting.length)await raise(value,JSON.parse(state!.result_json!) as HealthResult,waiting)
   return
  }
  const result=await checkHealth(env,value,now)
  const saved=await statement(env,`INSERT INTO vane_health(site_id,check_minute,checked_day,checked_at,result_json) VALUES(?,?,?,?,?)
   ON CONFLICT(site_id) DO UPDATE SET checked_day=excluded.checked_day,checked_at=excluded.checked_at,result_json=excluded.result_json
   WHERE vane_health.checked_day IS NULL OR (vane_health.checked_day<>excluded.checked_day AND vane_health.checked_at<excluded.checked_at)`,value.id,minute,today,now,JSON.stringify(result)).run()
  if(!saved.meta.changes)return
  await raise(value,result,await rows<Alert>(env,`${HEALTH_ALERTS} ORDER BY created_at`,value.id,metrics))
 })
}
// Only the owner sets the daily check's local time; the change is audited.
export async function setHealthTime(env:Env,actor:Actor,p:any) {
 allow(actor,'owner');const value=await site(env,String(p.siteId??''));inScope(actor,value.id)
 const m=/^(\d{2}):(\d{2})$/.exec(String(p.time??'')),minute=m&&+m[1]!<24&&+m[2]!<60?+m[1]!*60+ +m[2]!:NaN
 insist(Number.isInteger(minute),'time','Enter the daily check time as HH:MM.')
 await env.DB.batch([statement(env,'INSERT INTO vane_health(site_id,check_minute) VALUES(?,?) ON CONFLICT(site_id) DO UPDATE SET check_minute=excluded.check_minute',value.id,minute),auditStatement(env,actor.id,'health.time',value.id,clockText(minute))])
 return value.id
}
export type Health={minute:number,checkedAt:number|null,result:HealthResult|null}
export async function healthOf(env:Env,siteId:string):Promise<Health> {
 const r=(await rows<{check_minute:number,checked_at:number|null,result_json:string|null}>(env,'SELECT check_minute,checked_at,result_json FROM vane_health WHERE site_id=?',siteId))[0]
 return {minute:r?.check_minute??DEFAULT_MINUTE,checkedAt:r?.checked_at??null,result:r?.result_json?JSON.parse(r.result_json) as HealthResult:null}
}
// The overview's tracking-health line: the goals that converted on the judged day out of the site's goals, and when it ran.
export function healthLine(h:Health,zone:string):string {
 if(!h.result||h.checkedAt===null)return `Tracking health: first check at ${clockText(h.minute)} (${zone})`
 const goals=h.result.goals,tracking=goals.filter(g=>g.conversions>0).length,silent=goals.filter(g=>!g.conversions).map(g=>g.name)
 const at=new Intl.DateTimeFormat('en-US',{timeZone:zone,weekday:'short',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'}).format(h.checkedAt)
 // Without one page load the goals had no chance. A site added today would otherwise read as broken for the day before.
 return `${!goals.length?'No goals to track':!tracking&&!h.result.pageviews?`No visit counted on ${h.result.day}, so its goals are not judged`:tracking===goals.length?goals.length===1?'1 goal tracking':`All ${goals.length} goals tracking`
  // A goal that is not reached every day is no fault. Only one the check found silent is named as not tracking.
  :!h.result.silentGoals.length?`${tracking} of ${goals.length} goals had a conversion on ${h.result.day}. None for ${silent.join(', ')}, which alone is no fault`:`${tracking} of ${goals.length} goals tracking (no conversion on ${h.result.day}: ${silent.join(', ')})`} · checked ${at}`
}
