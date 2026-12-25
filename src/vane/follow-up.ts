import { allow, atomic, inScope, insist, rows, site, statement, uid, type Actor, type Env, type Site } from './core'
import { auditStatement } from './audit'
import { clock } from './clock'
import { each } from './each'
import { instant } from './email-reports'
import { heldAddresses, NOT_LIVE } from './live-copy'
import { localDay } from './visitors'
import { sendPush } from './push'
import { siteOperators } from './team'
import { unlinked } from './unlinked'
import { escape } from './views/html'
import { operatorMail } from '../mail.server.mjs'
// FOLLOW-001: by default, every sent alert opens an item for its creator with the next action "Acknowledge and check the change",
// due after the policy's reminder hours counted in business hours (Monday to Friday, start to end hour in the site's
// time zone; 9:00-17:00, 2 and 4 hours by default). The 5-minute cron reminds the responsible person once when an
// unacknowledged item passes its due time, then escalates once to the policy's second recipient at the escalation time.
// Items of a site that fall due together, such as those of a weekend, reach a person in one message.
// Acknowledging stops both; resolving records who, when and the outcome (real change, tracking fault fixed, expected or
// ignored); a person confirming a recovered metric resolves it as expected or real change. The owner can end the policy,
// which stops reminders on every item. A failed delivery or an alert notification never changes an item's state.
// Each change is kept in the item's history, audited, and sent to the site's webhooks taking follow.change (API-003).
const HOUR=3600000
export const OUTCOMES={'real-change':'Real change','tracking-fault':'Tracking fault fixed',expected:'Expected',ignored:'Ignored'} as const
export interface Policy { site_id:string; remind_hours:number; escalate_hours:number; second_id:string|null; start_hour:number; end_hour:number; ended:number; tracking_assignee:string|null }
export interface TrackingOutage { day:string; baseline:string[]; version:number }
export interface Item { id:string; site_id:string; alert_id:string; title:string; responsible:string; state:'open'|'acknowledged'|'resolved'; next_action:string; due_at:number; escalate_at:number; reminded_at:number|null; escalated_at:number|null; outcome:string|null; resolved_by:string|null; resolved_at:number|null; created_at:number; outage_json:string|null; notified_at:number|null }
export const policyOf=async(env:Env,siteId:string):Promise<Policy>=>(await rows<Policy>(env,'SELECT * FROM vane_follow_policy WHERE site_id=?',siteId))[0]??{site_id:siteId,remind_hours:2,escalate_hours:4,second_id:null,start_hour:9,end_hour:17,ended:0,tracking_assignee:null}
// `hours` of business time after `from`: only Monday to Friday between the start and end hour, local time.
export function businessAfter(from:number,hours:number,p:Pick<Policy,'start_hour'|'end_hour'>,zone:string):number {
 let at=from,left=hours*HOUR
 for(let i=0;i<400&&left>0;i++){
  const d=localDay(at,zone),weekday=(new Date(Date.parse(d)).getUTCDay()+6)%7,open=instant(d,p.start_hour,zone),close=instant(d,p.end_hour,zone)
  if(weekday>4||at>=close){at=instant(new Date(Date.parse(d)+86400000).toISOString().slice(0,10),p.start_hour,zone);continue}
  if(at<open)at=open
  const step=Math.min(left,close-at);at+=step;left-=step
 }
 return at
}
export async function trackingPeople(env:Env,siteId:string) {
 return (await siteOperators(env,siteId)).filter(person=>person.access!=='viewer')
}
export const followChange=(env:Env,item:{id:string,site_id:string,title:string},actor:string,action:string,detail:string,now:number,state:string,outcome:string|null=null)=>[
 statement(env,'INSERT INTO vane_follow_events(id,item_id,site_id,actor,action,detail,at) VALUES(?,?,?,?,?,?,?)',uid(),item.id,item.site_id,actor,action,detail,now),
 auditStatement(env,actor,`follow.${action}`,item.site_id,`${item.title}: ${detail}`),
 statement(env,"INSERT INTO vane_webhook_deliveries(id,webhook_id,site_id,event,payload,state,attempts,next_at,created_at) SELECT ?||w.id,w.id,w.site_id,'follow.change',?,'pending',0,?,? FROM vane_webhooks w WHERE w.site_id=? AND EXISTS(SELECT 1 FROM json_each(w.events_json) WHERE value='follow.change')",uid(),JSON.stringify({event:'follow.change',site_id:item.site_id,item_id:item.id,alert:item.title,action,state,outcome,at:new Date(now).toISOString()}),now,now,item.site_id),
]
export async function openItem(env:Env,value:Site,alertId:string,title:string,responsible:string,now:number,outage?:TrackingOutage) {
 const p=await policyOf(env,value.id),zone=value.config.timeZone??'UTC',item={id:uid(),site_id:value.id,title}
 const assignee=outage&&p.tracking_assignee&&!p.ended
  ?(await trackingPeople(env,value.id)).find(person=>person.id===p.tracking_assignee):undefined
 try {
  await env.DB.batch([statement(env,"INSERT INTO vane_follow_items(id,site_id,alert_id,title,responsible,state,next_action,due_at,escalate_at,created_at,outage_json) VALUES(?,?,?,?,?,'open',?,?,?,?,?)",item.id,value.id,alertId,title,assignee?.id??responsible,assignee?'Check the site’s tracking':'Acknowledge and check the change',businessAfter(now,p.remind_hours,p,zone),businessAfter(now,p.escalate_hours,p,zone),now,assignee?JSON.stringify(outage):null),...followChange(env,item,'alert','open','opened by the alert',now,'open')])
 } catch(error) {
  if(!assignee||!(await rows(env,"SELECT 1 FROM vane_follow_items WHERE site_id=? AND alert_id=? AND json_extract(outage_json,'$.day')=?",value.id,alertId,outage!.day)).length)throw error
 }
}
const TITLES_LISTED=10
// The items of one message by their alert: how often it came and when last.
function listed(items:Item[],zone:string) {
 const at=new Intl.DateTimeFormat('en-US',{timeZone:zone,month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'}),titles=[...new Set(items.map(i=>i.title))]
 const lines=titles.slice(0,TITLES_LISTED).map(title=>{const same=items.filter(i=>i.title===title),last=at.format(Math.max(...same.map(i=>i.created_at)));return `${unlinked(title)}: ${same.length===1?last:`${same.length} times, last ${last}`}`})
 return titles.length>TITLES_LISTED?[...lines,`and ${titles.length-TITLES_LISTED} more`]:lines
}
async function notify(env:Env,value:Site,to:string,subject:string,items:Item[],requireOutageAccess:boolean) {
 const person=(await siteOperators(env,value.id)).find(p=>p.id===to);if(!person)return 'not sent: the person can no longer open the site'
 if(requireOutageAccess&&person.access==='viewer')return 'not sent: the person can no longer manage this follow-up'
 if((await heldAddresses(env,[person.email])).size)return NOT_LIVE
 const link=`${env.AUTH_ORIGIN.replace(/\/$/,'')}/app/sites/${encodeURIComponent(value.id)}?section=settings#follow-up`,mail=operatorMail(env)
 const item=items[0]!,several=items.length>1,lines=several?listed(items,value.config.timeZone??'UTC'):[]
 const summary=several?`${value.name}: ${subject}: ${items.length} alerts wait to be acknowledged. If one comes too often to be of use, delete it under Traffic alerts in Settings, and add it again with another threshold if you still want it.`:`${value.name}: ${subject}: ${unlinked(item.title)}. Next: ${item.next_action}.`
 let emailStatus='not sent'
 if(mail)try{
  const r=await mail.send({deliveryId:uid(),from:env.MAIL_FROM!,to:[person.email],subject:`${value.name}: ${subject}`,
   text:`${[summary,...lines.map(line=>`- ${line}`)].join('\n')}\n\nOpen Vane: ${link}`,html:`<p>${escape(summary)}</p>${several?`<ul>${lines.map(line=>`<li>${escape(line)}</li>`).join('')}</ul>`:''}<p><a href="${escape(link)}">Open Vane</a></p>`,headers:{}})
  if(r.status==='accepted')emailStatus='accepted'
  if(r.status==='development')emailStatus='suppressed in local development'
 }catch{}
 const pushed=await sendPush(env,[person.id],{title:subject,site:value.name,link})
 return `to ${person.name}: email ${emailStatus}, push accepted by ${pushed} ${pushed===1?'browser':'browsers'}`
}
// Claim before delivery. A replay or overlapping scheduler run cannot send the same step again.
const deliverySteps={
 notify:{column:'notified_at',subject:'Tracking follow-up assigned'},
 remind:{column:'reminded_at',subject:'Follow-up reminder'},
 escalate:{column:'escalated_at',subject:'Follow-up escalation'},
} as const
const trackingDeliveryAllowed=`EXISTS(SELECT 1 FROM vane_follow_policy p JOIN oa_operators o ON o.id=p.updated_by
 WHERE p.site_id=i.site_id AND p.ended=0 AND p.tracking_assignee IS NOT NULL AND o.role='owner' AND o.status='active')
 AND EXISTS(SELECT 1 FROM vane_alerts a WHERE a.id=i.alert_id AND a.site_id=i.site_id AND a.metric='silent-site')
 AND EXISTS(SELECT 1 FROM vane_agent_work w WHERE w.id=i.id AND w.site_id=i.site_id AND w.kind='pursuit')`
type Step=keyof typeof deliverySteps
async function claim(env:Env,value:Site,item:Item,to:string,step:Step,now:number) {
 const {column}=deliverySteps[step]
 const claimed=await statement(env,`UPDATE vane_follow_items AS i SET ${column}=? WHERE id=? AND site_id=? AND state='open' AND responsible=? AND ${column} IS NULL
  AND NOT EXISTS(SELECT 1 FROM vane_follow_policy WHERE site_id=i.site_id AND ended=1)
  AND (?<>'escalate' OR EXISTS(SELECT 1 FROM vane_follow_policy WHERE site_id=i.site_id AND second_id=?))
  AND (outage_json IS NULL OR (${trackingDeliveryAllowed} AND (?='notify' OR notified_at IS NOT NULL)))`,
 now,item.id,value.id,item.responsible,step,to,step).run()
 return claimed.meta.changes>0
}
interface Delivery { value:Site; to:string; step:Step; tracking:boolean; items:Item[] }
async function deliver(env:Env,{value,to,step,tracking,items}:Delivery,now:number) {
 const claimed:Item[]=[]
 for(const item of items)if(await claim(env,value,item,to,step,now))claimed.push(item)
 if(!claimed.length)return
 const {subject}=deliverySteps[step],sent=await notify(env,value,to,subject,claimed,tracking)
 await env.DB.batch(claimed.flatMap(item=>followChange(env,item,'system',step,`${subject} ${sent}`,now,item.state)))
}
export async function runFollowUps(env:Env,now=clock()) {
 const due=await rows<Item>(env,`SELECT i.* FROM vane_follow_items i LEFT JOIN vane_follow_policy p ON p.site_id=i.site_id
  WHERE i.state='open' AND COALESCE(p.ended,0)=0
  AND (i.outage_json IS NULL OR (${trackingDeliveryAllowed}))
  AND (i.outage_json IS NOT NULL AND i.notified_at IS NULL OR i.reminded_at IS NULL AND i.due_at<=?
    OR p.second_id IS NOT NULL AND i.escalated_at IS NULL AND i.escalate_at<=?) ORDER BY i.created_at LIMIT 100`,now,now)
 await each([...new Set(due.map(item=>item.site_id))],async siteId=>{
  const value=await site(env,siteId),p=await policyOf(env,siteId),deliveries=new Map<string,Delivery>()
  // An assigned outage is told alone. Its message goes only to people who may manage it, so its later ones stay apart too.
  const add=(item:Item,to:string,step:Step)=>{
   const tracking=Boolean(item.outage_json)&&step!=='escalate',key=JSON.stringify([to,step,tracking,step==='notify'?item.id:'']),same=deliveries.get(key)
   if(same)same.items.push(item);else deliveries.set(key,{value,to,step,tracking,items:[item]})
  }
  for(const item of due.filter(i=>i.site_id===siteId)){
   if(item.outage_json&&item.notified_at===null)add(item,item.responsible,'notify')
   if(item.reminded_at===null&&item.due_at<=now)add(item,item.responsible,'remind')
   if(item.escalated_at===null&&item.escalate_at<=now&&p.second_id)add(item,p.second_id,'escalate')
  }
  // In this order, because a reminder of an outage waits for its assignment.
  await each((['notify','remind','escalate'] as const).flatMap(step=>[...deliveries.values()].filter(d=>d.step===step)),d=>deliver(env,d,now))
 })
}
async function load(env:Env,actor:Actor,id:string) {
 const item=(await rows<Item>(env,'SELECT * FROM vane_follow_items WHERE id=?',id))[0];insist(item,'item','This follow-up item no longer exists.',404);inScope(actor,item.site_id);return item
}
export async function followAction(env:Env,actor:Actor,p:any) {
 const item=await load(env,actor,String(p.id??'')),now=clock(),op=String(p.operation)
 if(op==='follow.comment'){allow(actor,'viewer');const text=String(p.text??'').trim();insist(text.length>=1&&text.length<=500&&!/[\u0000-\u001f<>]/.test(text),'text','Write a plain-text comment of up to 500 characters.');await env.DB.batch(followChange(env,item,actor.id,'comment',text,now,item.state));return item.site_id}
 allow(actor,'analyst');insist(item.state!=='resolved','resolved','This item is already resolved.',409)
 const update=async (mutation:D1PreparedStatement,action:string,detail:string,state:Item['state'],outcome:string|null=null)=>{
  const guard=statement(env,'INSERT INTO vane_guard(value) SELECT CASE WHEN EXISTS(SELECT 1 FROM vane_follow_items WHERE id=? AND site_id=? AND state=?) THEN 1 ELSE 0 END',item.id,item.site_id,item.state)
  try{await atomic(env,actor,[guard,mutation,...followChange(env,item,actor.id,action,detail,now,state,outcome)],[actor.role])}
  catch(error){insist((await load(env,actor,item.id)).state===item.state,'state','This follow-up changed. Reload it and try again.',409);throw error}
  return item.site_id
 }
 if(op==='follow.ack'){insist(item.state==='open','state','This item is already acknowledged.',409);return update(statement(env,"UPDATE vane_follow_items SET state='acknowledged',next_action='Resolve with an outcome' WHERE id=?",item.id),'acknowledge','acknowledged','acknowledged')}
 if(op==='follow.assign'){const to=String(p.to??''),person=(await (item.outage_json?trackingPeople:siteOperators)(env,item.site_id)).find(x=>x.id===to);insist(person,'to','Choose a person who can manage this follow-up.');return update(statement(env,'UPDATE vane_follow_items SET responsible=? WHERE id=?',to,item.id),'assign',`assigned to ${person.name}`,item.state)}
 if(op==='follow.resolve'){const outcome=String(p.outcome??'');insist(Object.hasOwn(OUTCOMES,outcome),'outcome','Choose real change, tracking fault fixed, expected or ignored.')
  return update(statement(env,"UPDATE vane_follow_items SET state='resolved',outcome=?,resolved_by=?,resolved_at=?,next_action='None' WHERE id=?",outcome,actor.id,now,item.id),'resolve',`resolved: ${OUTCOMES[outcome as keyof typeof OUTCOMES]}`,'resolved',outcome)}
 throw new Error('unknown follow-up operation')
}
export async function savePolicy(env:Env,actor:Actor,p:any) {
 allow(actor,'owner');const value=await site(env,String(p.siteId??''));inScope(actor,value.id)
 const remind=Number(p.remind),escalate=Number(p.escalate),start=Number(p.start??9),end=Number(p.end??17),second=String(p.second??'')||null,ended=p.ended==='on'?1:0
 insist([remind,escalate].every(n=>Number.isInteger(n)&&n>=1&&n<=168)&&escalate>remind,'hours','Escalate later than the reminder, each 1 to 168 business hours.')
 insist([start,end].every(n=>Number.isInteger(n)&&n>=0&&n<=24)&&end>start,'business','Business hours end after they start, between 0 and 24.')
 const trackingProvided=Object.hasOwn(p,'trackingAssignee'),trackingAssignee=String(p.trackingAssignee??'')||null
 const eligible=await siteOperators(env,value.id)
 insist(!second||eligible.some(x=>x.id===second),'second','Choose a person who can open this site.')
 insist(!trackingAssignee||(await trackingPeople(env,value.id)).some(x=>x.id===trackingAssignee),'trackingAssignee','Choose an analyst, admin or owner who can manage follow-up on this site.')
 await atomic(env,actor,[statement(env,`INSERT INTO vane_follow_policy(site_id,remind_hours,escalate_hours,second_id,start_hour,end_hour,ended,updated_by,updated_at,tracking_assignee)
  VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(site_id) DO UPDATE SET remind_hours=excluded.remind_hours,escalate_hours=excluded.escalate_hours,
  second_id=excluded.second_id,start_hour=excluded.start_hour,end_hour=excluded.end_hour,ended=excluded.ended,
  updated_by=excluded.updated_by,updated_at=excluded.updated_at,
  tracking_assignee=CASE WHEN ? THEN excluded.tracking_assignee ELSE vane_follow_policy.tracking_assignee END`,
  value.id,remind,escalate,second,start,end,ended,actor.id,clock(),trackingAssignee,Number(trackingProvided)),
  auditStatement(env,actor.id,'follow.policy',value.id,
   (ended?'reminders ended':`remind after ${remind} h, escalate after ${escalate} h, ${start}:00-${end}:00`)
   +(trackingProvided?`. Automatic tracking follow-up ${trackingAssignee?'assigned to '+trackingAssignee:'off'}`:''))])
 return value.id
}
export const followItems=(env:Env,siteId:string)=>rows<Item&{responsible_name:string|null,resolver_name:string|null}>(env,"SELECT i.*,COALESCE(NULLIF(r.display_name,''),r.email) AS responsible_name,COALESCE(NULLIF(x.display_name,''),x.email) AS resolver_name FROM vane_follow_items i LEFT JOIN oa_operators r ON r.id=i.responsible LEFT JOIN oa_operators x ON x.id=i.resolved_by WHERE i.site_id=? ORDER BY i.state='resolved',i.created_at DESC LIMIT 20",siteId)
export const followHistory=(env:Env,siteId:string)=>rows<{item_id:string,actor:string,action:string,detail:string,at:number}>(env,'SELECT item_id,actor,action,detail,at FROM vane_follow_events WHERE site_id=? ORDER BY at DESC LIMIT 100',siteId)
