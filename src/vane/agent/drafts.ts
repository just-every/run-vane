import { visibleBrief } from './brief-view'
import { allow, atomic, inScope, insist, rows, site, statement, uid, type Actor, type Env, type Site } from '../core'
import { auditStatement } from '../audit'
import { clock } from '../clock'
import { plainText, localDate } from '../annotations'
import { agentCommitGuard, agentHistoryStamp } from '../agent-fence'
import { managedConnection } from '../proxy/connections'
import { redirectPath } from '../proxy/redirect-path'
import { redactPath } from '../paths'
import { localDay } from '../visitors'
import { activeRedirects, redirectLimit, type RedirectRule } from './redirects'
export async function agentSite(env:Env,actor:Actor,id:string){allow(actor,'owner');inScope(actor,id);return site(env,id)}
export async function work(env:Env,actor:Actor,siteId:string,id?:string){
 await agentSite(env,actor,siteId)
 const records=(await rows<any>(env,'SELECT * FROM vane_agent_work WHERE site_id=? AND (? IS NULL OR id=?) ORDER BY at DESC,id LIMIT 100',siteId,id??null,id??null)).map(({payload_json,...r})=>({...r,...JSON.parse(payload_json)}))
 const redirectIds=records.filter(r=>r.kind==='redirect').map(r=>r.id)
 const rules=redirectIds.length?await rulesFor(env,siteId,redirectIds):new Map<string,RedirectRule>()
 const dismissed=new Set(records.some(r=>r.kind==='brief')?(await rows<{type:string}>(env,'SELECT type FROM vane_agent_dismissals WHERE site_id=?',siteId)).map(r=>r.type):[])
 return records.map(r=>r.kind==='brief'?visibleBrief(r,dismissed):r.kind==='redirect'?{...r,...ruleState(rules.get(r.id))}:r)
}
type WorkInput={siteId:string;kind:string;from:string;to:string;payload:any}
export function workStatements(env:Env,actor:Actor,p:WorkInput,id:string) {
 return [statement(env,'INSERT INTO vane_agent_work(id,site_id,kind,from_day,to_day,payload_json,created_by,at) VALUES(?,?,?,?,?,?,?,?)',id,p.siteId,p.kind,p.from,p.to,JSON.stringify(p.payload),actor.id,clock()),auditStatement(env,actor.id,'agent.'+p.kind,p.siteId,id)]
}
export async function saveWork(env:Env,actor:Actor,p:WorkInput,id=uid(),fence?:{value:Site;stamp:number}) {
 const value=fence?.value??await agentSite(env,actor,p.siteId),stamp=fence?.stamp??await agentHistoryStamp(env,value.id)
 await atomic(env,actor,[agentCommitGuard(env,value,stamp),...workStatements(env,actor,p,id)])
 return {id,siteId:p.siteId,...p.payload}
}
export function draftPayload(p:{title:unknown;effect:unknown;guardrail:unknown;measurement:unknown;target?:unknown}) {
 const text=(v:unknown)=>plainText(v,280,'draft','Use a plain-text draft field of at most 280 characters.')
 const target=String(p.target??'github');insist(['github','pane','webflow','mango','ads'].includes(target),'target','Choose a declared change destination.')
 return {title:text(p.title),effect:text(p.effect),guardrail:text(p.guardrail),measurement:text(p.measurement),target,state:'draft-only',authority:'No outbound grant. Review this draft with the owner; publishing is unavailable.'}
}
export async function draftChange(env:Env,actor:Actor,p:any) {
 if(p.target==='nextjs')return draftRedirect(env,actor,p)
 await agentSite(env,actor,String(p.siteId??''))
 insist(Object.keys(p).every(k=>['siteId','from','to','title','effect','guardrail','measurement','target'].includes(k)),'fields','Choose only the declared draft fields.')
 const from=localDate(p.from),to=localDate(p.to);insist(from<to,'range','The end follows the start.')
 return saveWork(env,actor,{siteId:String(p.siteId),kind:'draft',from,to,payload:draftPayload(p)})
}
// Source authority approved for instrumentation is deliberately not widened to arbitrary copy or budget writes.
export async function refuseShipping(env:Env,actor:Actor,p:any){await agentSite(env,actor,String(p.siteId??''));insist(false,'grant_unavailable','No shipping grant exists for these change drafts. Pane, Webflow, Mango and ad writes are unavailable; instrumentation GitHub approval permits its exact script diff only.',409)}

interface RedirectDraft {
 source:string; destination:string; connectionId:string; siteOrigin:string; siteVersion?:number; events?:number
 title:string; effect:string; guardrail:string; measurement:string; target:'nextjs'
 state:'draft-only'|'approved'|'verified'|'revoked'; approvedBy?:string; verifiedAt?:number
}

function ruleState(rule?:RedirectRule|null):Pick<RedirectDraft,'state'|'verifiedAt'|'approvedBy'> {
 if(!rule)return {state:'draft-only'}
 return {state:rule.revoked_at!==null?'revoked':rule.verified_at!==null?'verified':'approved',verifiedAt:rule.verified_at??undefined,approvedBy:rule.approved_by}
}

async function rulesFor(env:Env,siteId:string,ids:string[],includeLive=false) {
 const rules=await rows<RedirectRule>(env,`SELECT * FROM vane_redirect_rules WHERE site_id=?
  AND (id IN (SELECT value FROM json_each(?)) OR (? AND revoked_at IS NULL))`,siteId,JSON.stringify(ids),Number(includeLive))
 return new Map(rules.map(rule=>[rule.id,rule]))
}

function redirectPlan(source:string,destination:string) {
 return {title:`Redirect ${source} to ${destination}`,effect:'Send visitors on the broken URL to the intended page.',
  guardrail:'Keep the destination reachable on the same site.',measurement:'Check the live redirect, then compare 404 events on the original path.'}
}

function publishedDraft(rule:RedirectRule):RedirectDraft {
 return {...redirectPlan(rule.source,rule.destination),source:rule.source,destination:rule.destination,
  connectionId:rule.connection_id,siteOrigin:rule.site_origin,target:'nextjs',...ruleState(rule)}
}

export async function redirectHistory(env:Env,actor:Actor,siteId:string) {
 await agentSite(env,actor,siteId)
 const records=await rows<{id:string;payload_json:string}>(env,"SELECT id,payload_json FROM vane_agent_work WHERE site_id=? AND kind='redirect' ORDER BY at DESC,id LIMIT 100",siteId)
 const rules=await rulesFor(env,siteId,records.map(row=>row.id),true)
 const drafts=records.map(row=>{
  const state=ruleState(rules.get(row.id))
  rules.delete(row.id)
  return {id:row.id,...JSON.parse(row.payload_json) as RedirectDraft,...state}
 })
 // Published routing outlives the traffic evidence from which it was drafted.
 return [...drafts,...Array.from(rules.values(),rule=>({id:rule.id,...publishedDraft(rule)}))]
}

async function redirectConnection(env:Env,actor:Actor,value:Site,connectionId:string) {
 const c=await managedConnection(env,actor,{siteId:value.id,connectionId})
 insist(c.mode==='external'&&c.site_origin===value.origin&&c.hostname===new URL(value.origin).hostname,
  'redirect_connection','Choose an active self-hosted Next.js connection on this site’s primary origin.',409)
 return c
}

function editDistance(a:string,b:string) {
 let previous=Array.from({length:b.length+1},(_,i)=>i)
 for(let i=1;i<=a.length;i++) {
  const next=[i]
  for(let j=1;j<=b.length;j++)next.push(Math.min(previous[j]!+1,next[j-1]!+1,previous[j-1]!+Number(a[i-1]!==b[j-1])))
  previous=next
 }
 return previous[b.length]!
}

async function draftRedirect(env:Env,actor:Actor,p:any) {
 const value=await agentSite(env,actor,String(p.siteId??'')),stamp=await agentHistoryStamp(env,value.id)
 insist(Object.keys(p).every(k=>['siteId','from','to','target','connectionId','source','destination'].includes(k)),'fields','Choose only the declared redirect draft fields.')
 const c=await redirectConnection(env,actor,value,String(p.connectionId??''))
 const from=localDate(p.from),to=localDate(p.to),source=p.source
 insist(from<to,'range','The end follows the start.')
 const clean=(path:unknown):path is string=>redirectPath(path,c.public_prefix)&&redactPath(path)===path
 insist(clean(source)&&source!=='/','redirect_path','Choose a specific broken page path on this site.')
 const evidence="FROM vane_auto_events WHERE site_id=? AND hostname=? AND kind='404' AND day>=? AND day<?"
 const inputs=[value.id,c.hostname,from,to]
 const n=(await rows<{n:number}>(env,`SELECT COUNT(*) AS n ${evidence} AND prop=?`,...inputs,source))[0]!.n
 insist(n>=2,'redirect_evidence','The page needs at least two recorded 404 events in this report range.',409)
 let destination:unknown=p.destination
 if(destination===undefined||destination===''){
  const paths=await rows<{path:string}>(env,`SELECT path FROM vane_events WHERE site_id=? AND hostname=? AND day>=? AND day<?
   AND kind='pageview' AND path NOT IN (SELECT prop ${evidence}) GROUP BY path ORDER BY COUNT(*) DESC,path LIMIT 200`,...inputs,...inputs)
  const matches=paths.filter(({path})=>clean(path)).map(({path})=>({path,distance:editDistance(source,path)}))
   .filter(({distance})=>distance<=2).sort((a,b)=>a.distance-b.distance)
  insist(matches[0]&&matches[0].distance!==matches[1]?.distance,'redirect_destination','Choose a destination path. The report has no single close match.',409)
  destination=matches[0].path
 }
 insist(clean(destination)&&destination!==source,'redirect_path','Choose a different same-site page path without a query or fragment.')
 const payload:RedirectDraft={source,destination,connectionId:c.id,siteOrigin:value.origin,siteVersion:value.version,
  events:n,...redirectPlan(source,destination),target:'nextjs',state:'draft-only'}
 return saveWork(env,actor,{siteId:value.id,kind:'redirect',from,to,payload},uid(),{value,stamp})
}

async function probe(origin:string,path:string) {
 try {
  const response=await fetch(new URL(path,origin),{redirect:'manual',credentials:'omit',cache:'no-store',signal:AbortSignal.timeout(5000)})
  await response.body?.cancel()
  return {status:response.status,ok:response.ok,location:response.headers.get('location')}
 } catch { return null }
}

export async function changeRedirect(env:Env,actor:Actor,p:{siteId?:string;id?:string},intent:'approved'|'verified'|'revoked') {
 const value=await agentSite(env,actor,String(p.siteId??'')),stamp=await agentHistoryStamp(env,value.id)
 const id=String(p.id??'')
 const read=()=>env.DB.prepare('SELECT * FROM vane_redirect_rules WHERE id=? AND site_id=?').bind(id,value.id).first<RedirectRule>()
 const [rule,saved]=await Promise.all([read(),env.DB.prepare("SELECT payload_json FROM vane_agent_work WHERE id=? AND site_id=? AND kind='redirect'").bind(id,value.id).first<string>('payload_json')])
 insist(saved||rule,'redirect_draft','Choose a redirect draft for this site.',404)
 const result=(r:RedirectRule)=>({id,siteId:value.id,...(saved?JSON.parse(saved) as RedirectDraft:publishedDraft(r)),...ruleState(r)})
 const completed=(r:RedirectRule)=>intent!=='approved'&&ruleState(r).state===intent
 if(rule&&intent==='revoked'&&completed(rule))return result(rule)
 if(intent==='approved')insist(!rule,'redirect_state','This redirect draft has already been approved.',409)
 else insist(rule&&rule.revoked_at===null,'redirect_state','Approve the exact draft before verifying or revoking its redirect.',409)
 const draft=rule?publishedDraft(rule):JSON.parse(saved!) as RedirectDraft
 const guards=[agentCommitGuard(env,value,stamp)]
 if(intent!=='revoked') {
  if(intent==='approved')insist(draft.siteVersion===value.version,'redirect_stale','Site settings changed after the draft was prepared. Prepare a new draft.',409)
  const c=await redirectConnection(env,actor,value,draft.connectionId)
  insist(draft.siteOrigin===value.origin,'redirect_connection','The site origin changed. Prepare a new draft.',409)
  insist(redirectPath(draft.source,c.public_prefix)&&redirectPath(draft.destination,c.public_prefix),'redirect_path','The stored paths are no longer eligible.')
  guards.push(statement(env,`INSERT INTO vane_guard(value) SELECT EXISTS(SELECT 1 FROM vane_proxy_connections
   WHERE id=? AND site_id=? AND credential_hash=? AND revoked_at IS NULL)`,c.id,value.id,c.credential_hash))
  if(rule){
   insist(rule.approved_by===actor.id,'redirect_approval','The previous owner’s approval no longer applies. Prepare a new draft.',409)
   if(completed(rule))return result(rule)
  }
  const [source,target]=await Promise.all([probe(value.origin,draft.source),probe(value.origin,draft.destination)])
  insist(target?.ok,'redirect_destination','The destination must answer successfully on this site.',409)
  if(intent==='approved'){
   if(source?.status!==404) {
    const latest=await read()
    insist(!latest,'redirect_state','This redirect draft has already been approved.',409)
    insist(false,'redirect_source','The source must still answer HTTP 404 before approval.',409)
   }
   guards.push(statement(env,`INSERT INTO vane_guard(value) SELECT COUNT(*)<? AND NOT COALESCE(MAX(r.source IN (?,?) OR r.destination=?),0)
    FROM vane_redirect_rules r JOIN vane_proxy_connections c ON c.id=r.connection_id AND c.site_id=r.site_id
    WHERE r.site_id=? AND r.site_origin=? AND ${activeRedirects}`,redirectLimit,draft.source,draft.destination,draft.source,value.id,value.origin))
  }else{
   const expected=new URL(draft.destination,value.origin).href
   insist(source?.status===307&&(source.location===expected||source.location===draft.destination),
    'redirect_unverified','The live URL did not return the approved redirect. Check your Next.js setup and try again.',409)
  }
 }
 const at=clock()
 const next:RedirectRule={id,site_id:value.id,connection_id:draft.connectionId,site_origin:draft.siteOrigin,
  source:draft.source,destination:draft.destination,approved_by:rule?.approved_by??actor.id,approved_at:rule?.approved_at??at,
  verified_at:intent==='verified'?at:rule?.verified_at??null,revoked_at:intent==='revoked'?at:null}
 if(rule)guards.push(statement(env,`INSERT INTO vane_guard(value) SELECT EXISTS(SELECT 1 FROM vane_redirect_rules
  WHERE id=? AND site_id=? AND verified_at IS ? AND revoked_at IS NULL)`,id,value.id,rule.verified_at))
 const write=rule?statement(env,'UPDATE vane_redirect_rules SET verified_at=?,revoked_at=? WHERE id=? AND site_id=?',next.verified_at,next.revoked_at,id,value.id)
  :statement(env,`INSERT INTO vane_redirect_rules(id,site_id,connection_id,site_origin,source,destination,approved_by,approved_at) VALUES(?,?,?,?,?,?,?,?)`,
   id,value.id,draft.connectionId,draft.siteOrigin,draft.source,draft.destination,actor.id,at)
 try {
  await atomic(env,actor,[...guards,write,
   auditStatement(env,actor.id,`agent.redirect.${intent}`,value.id,id),
   ...(intent==='verified'?[statement(env,"INSERT INTO vane_annotations(id,site_id,day,kind,text,url,author,at) VALUES(?,?,?,'agent-change',?,?,?,?)",
    'redirect:'+id,value.id,localDay(at,value.config.timeZone??'UTC'),`Redirect verified: ${draft.source} → ${draft.destination}`,new URL(draft.destination,value.origin).href,actor.id,at)]:[])])
 }catch(error){
  const latest=await read()
  if(latest&&completed(latest))return result(latest)
  if(latest&&intent==='approved')insist(false,'redirect_state','This redirect draft has already been approved.',409)
  if(error instanceof Error&&error.message.includes('CHECK constraint failed'))insist(false,'redirect_conflict','The draft, site or connection changed, or an active redirect conflicts. Refresh and review the current rules.',409)
  throw error
 }
 return result(next)
}
