import type { JsonSchemaObject, ToolContext, ToolDefinition } from '../../modules/agent-door/index.ts'
import { allow, inScope, insist, site, statement, type Actor, type Env, type Site } from '../core'
import { investigateInstrumentation, verifyInstrumentationFix } from '../instrumentation'
import { commitSelector, selectorPlan } from '../instrumentation/selector'
import { agentHistoryStamp } from '../agent-fence'
import { comparison } from '../agent/results'
import { goalHistory, goalRule, ruleRevisions } from '../goal-outcome'
import { localMidnight } from '../periods'
import { doorActor } from './people'

type Args=Record<string,unknown>
export type Recheck=(ctx:ToolContext)=>Promise<boolean>
const id={type:'string',minLength:1,maxLength:100}
const date={type:'string',pattern:'^\\d{4}-\\d{2}-\\d{2}$'}
function input(required:string[],options:Args={}):JsonSchemaObject {
 return {type:'object',properties:{site_id:id,...options},required:['site_id',...required],additionalProperties:false} as JsonSchemaObject
}

async function access(env:Env,ctx:ToolContext,args:Args,read=false) {
 const actor=await doorActor(env,ctx.person),siteId=String(args.site_id)
 inScope(actor,siteId)
 allow(actor,read?'viewer':'admin')
 insist(ctx.scopes.includes('vane:read'),'insufficient_scope','Tracking evidence requires vane:read.',403)
 return {actor,value:await site(env,siteId)}
}

// A crawl can span a Stop, revocation or team change. Bind the final transaction
// to the running Business and policy sequence observed before the network reads.
async function trackingFence(env:Env,ctx:ToolContext,actor:Actor,value:Site,recheck:Recheck) {
 const siteId=value.id,stamp=await agentHistoryStamp(env,siteId)
 const state=await env.DB.prepare(`SELECT b.rev,json_extract(s.envelope,'$.seq') AS seq
  FROM bs_settings b,agent_door_state s WHERE b.singleton=1 AND s.id=1 AND b.stopped=0 AND s.local_paused=0
  AND json_extract(s.envelope,'$.paused')=0`).first<{rev:number;seq:number}>()
 insist(state&&ctx.consent,'agents_paused','A running Business and current consent are required.',403)
 return async()=>{
  const current=await doorActor(env,ctx.person)
  inScope(current,siteId)
  insist(current.access===actor.access&&await recheck(ctx),'sponsor_unavailable','Authority changed during the check. Request fresh access.',403)
  const active=`
   EXISTS(SELECT 1 FROM agent_door_agents WHERE id=? AND sponsor=? AND revoked=0)
   AND EXISTS(SELECT 1 FROM bs_settings WHERE singleton=1 AND stopped=0 AND rev=?)
   AND EXISTS(SELECT 1 FROM agent_door_state WHERE id=1 AND local_paused=0
    AND json_extract(envelope,'$.seq')=? AND json_extract(envelope,'$.paused')=0
    AND json_extract(envelope,'$.exp')>unixepoch()
    AND NOT EXISTS(SELECT 1 FROM json_each(envelope,'$.revoked.agents') WHERE value=?)
    AND NOT EXISTS(SELECT 1 FROM json_each(envelope,'$.revoked.consents') WHERE value=?))
   AND EXISTS(SELECT 1 FROM vane_sites WHERE id=? AND version=?)
   AND (SELECT COUNT(*) FROM vane_deletions WHERE site_id=?)=?`
  const params=[ctx.agent.id,actor.id,state.rev,state.seq,ctx.agent.id,ctx.consent,siteId,value.version,siteId,stamp]
  insist(await statement(env,'SELECT 1 WHERE '+active,...params).first(),'stale','Authority, settings or evidence changed. Recheck the site.',409)
  return statement(env,`INSERT INTO vane_guard(value) SELECT CASE WHEN ${active}
   AND EXISTS(SELECT 1 FROM oa_operators o WHERE o.id=? AND o.role=? AND o.status='active'
    AND (o.role='owner' OR (o.role='admin'
     AND NOT EXISTS(SELECT 1 FROM vane_agency_members WHERE operator_id=o.id)
     AND NOT EXISTS(SELECT 1 FROM vane_grants g WHERE g.operator_id=o.id AND g.site_ids IS NOT NULL
      AND NOT EXISTS(SELECT 1 FROM json_each(g.site_ids) WHERE value=?)))))
   THEN 1 ELSE 0 END`,...params,actor.id,actor.role,siteId)
 }
}

export function trackingTools(env:Env,recheck:Recheck,native:<T>(fn:()=>Promise<T>)=>Promise<T>):ToolDefinition[] {
 const base={scope:'vane:repair',readOnly:false,classes:['standard'] as ['standard'],clauses:['AGENT-001','API-004'],outputSchema:{type:'object'},untrusted:true,
  classify:async(args:Args,ctx:ToolContext)=>{
   await native(()=>access(env,ctx,args))
   return [{class:'standard' as const,facts:{measure:1}}]
  }}
 const investigate=(capture:boolean):ToolDefinition=>({
  ...base,scope:capture?'vane:repair':'vane:read',readOnly:!capture,
  classify:async(args,ctx)=>{
   await native(()=>access(env,ctx,args,!capture))
   return [{class:'standard',facts:{measure:1}}]
  },
  name:capture?'vane.tracking.capture':'vane.tracking.diagnose',title:capture?'Save tracking evidence':'Diagnose tracking',
  description:(capture?'With vane:read and vane:repair save structural evidence and a local draft. Capture a healthy baseline, then capture again after a rename. Use run_id for repair. Requires admin or owner.':'Read native arrivals. Admins and owners also inspect public pages without saving a scan. Instead supply fix_id, compared_from and compared_to for matched weekdays before a verified fix against ended from/to after verification.')+
   ' Use 1–31 site days, to exclusive. page_limit bounds the crawl (default 50), never the traffic totals. No connected source reads. Static matches cannot prove execution.',
  inputSchema:input(['from','to'],{from:date,to:date,page_limit:{type:'integer',minimum:1,maximum:500},...capture?{}:{fix_id:id,compared_from:date,compared_to:date}}),
  summary:async(args,ctx)=>native(async()=>{
   const {value}=await access(env,ctx,args)
   return {target:{id:value.id,name:value.name},items:[`Save public tracking evidence for ${args.from} to ${args.to} exclusive, up to ${args.page_limit??50} pages`]}
  }),
  run:async(args,ctx)=>native(async()=>{
   const {actor,value}=await access(env,ctx,args,!capture)
   const fence=await trackingFence(env,ctx,actor,value,recheck)
   if(args.fix_id||args.compared_from||args.compared_to){
    insist(args.fix_id&&args.compared_from&&args.compared_to&&!args.page_limit,'range','Supply fix_id and both comparison dates. Omit page_limit for measurement.')
    const measurement=await comparison(env,actor,{siteId:value.id,fixId:args.fix_id,from:args.from,to:args.to,comparedFrom:args.compared_from,comparedTo:args.compared_to})
    await fence()
    return {result:measurement}
   }
   const history=await goalHistory(env,value),zone=value.config.timeZone??'UTC'
   const report=await investigateInstrumentation(env,actor,{siteId:value.id,from:args.from,to:args.to,pageLimit:args.page_limit},{capture,fence})
   const goals=report.goals.map(g=>{
    const rules=ruleRevisions(history,g.name,goalRule(value.config,g.name))
    const count=(n:number,loads:number,from:string,to:string)=>{
     const active=rules?.some(r=>r.since<localMidnight(to,zone)&&(r.until===null||r.until>localMidnight(from,zone)))
     return n>0||(loads>0&&active)?n:null
    }
    return {name:g.name,count:count(g.count,report.pageviews.count,report.from,report.to),
     previous:count(g.previous,report.pageviews.previous,report.comparedFrom,report.comparedTo)}
   })
   if(!capture)await fence()
   const {id,scanId,problems,...detail}=report
   const observed=report.pageviews.count>0,previous=report.pageviews.previous>0
   return {result:{...detail,...capture?{run_id:id,scan_id:scanId}:{},consent:value.config.consent,time_zone:value.config.timeZone??'UTC',
    pageviews:{count:observed?report.pageviews.count:null,previous:previous?report.pageviews.previous:null},
    goals,funnels:report.funnels.map(f=>({...f,steps:f.steps.map(s=>({...s,visits:observed?s.visits:null,previous:previous?s.previous:null}))})),
    problems:problems.filter(p=>p.kind!=='silent-goal'||goals.some(g=>g.name===p.name&&g.count===0)).map(p=>!capture&&p.evidence.includes('#scan-')?{...p,evidence:'Transient public page inspection'}:p)}}
  })
 })
 return [investigate(false),investigate(true),{
  ...base,name:'vane.tracking.repair',title:'Apply or reverse a selector repair',classes:['live'],
  description:'Apply one captured selector addition to an existing event. Supply rollback_fix_id with its original run_id to reverse it. Requires vane:read and vane:repair plus an owner sponsor or an owner approval under company policy. No source edits, deployment, consent or goal changes. Verify separately.',
  inputSchema:input(['run_id'],{run_id:id,rollback_fix_id:id}),
  classify:async(args,ctx)=>{
   await native(()=>access(env,ctx,args))
   return [{class:'live',facts:{measure:1,service:'Vane event selectors'}}]
  },
  summary:async(args,ctx)=>native(async()=>{
   const {value}=await access(env,ctx,args)
   const plan=await selectorPlan(env,value,String(args.run_id),String(args.rollback_fix_id??''))
   return {target:{id:value.id,name:value.name},items:[value.origin+' version '+value.version+' consent '+value.config.consent,
    (plan.rollback?'Reverse ':'Apply ')+plan.change.name+' across the site: '+plan.from+' → '+plan.to,
    'Structural candidate only. Confirm the control still serves the intended action. Run '+plan.run.id]}
  }),
  run:async(args,ctx)=>native(async()=>{
   const {actor,value}=await access(env,ctx,args)
   const fence=await trackingFence(env,ctx,actor,value,recheck)
   const approvers=ctx.approvers.map(a=>a.id)
   const owner=actor.role==='owner'?actor.id:(await env.DB.prepare("SELECT id FROM oa_operators WHERE role='owner' AND status='active' AND id IN (SELECT value FROM json_each(?))").bind(JSON.stringify(approvers)).first<{id:string}>())?.id
   insist(owner,'forbidden','A site administrator needs company approval by the current owner.',403)
   const plan=await selectorPlan(env,value,String(args.run_id),String(args.rollback_fix_id??''))
   return {result:await commitSelector(env,actor,value,plan,fence,{agent:ctx.agent.id,operation:ctx.operationId,owner,approvers})}
  })
 },{
  ...base,name:'vane.tracking.verify',title:'Verify a tracking repair',
  description:'With vane:read and vane:repair recheck deployed pages and fresh accepted payloads on a new load. Save a verification annotation once. Retry missing evidence with a new idempotency_key.',
  inputSchema:input(['fix_id'],{fix_id:id}),
  summary:async(args,ctx)=>native(async()=>{
   const {value}=await access(env,ctx,args)
   return {target:{id:value.id,name:value.name},items:['Verify repair '+args.fix_id+' and annotate confirmed recovery']}
  }),
  run:async(args,ctx)=>native(async()=>{
   const {actor,value}=await access(env,ctx,args)
   return {result:await verifyInstrumentationFix(env,actor,{siteId:value.id,fixId:args.fix_id},await trackingFence(env,ctx,actor,value,recheck))}
  })
 }]
}
