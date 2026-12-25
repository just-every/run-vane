import { agentWrite } from './write'
import { businessFence, type Recheck } from './business-fence'
import type { JsonSchemaObject, ToolContext, ToolDefinition } from '../../modules/agent-door/index.ts'
import { goalAddresses } from '../cutover/address'
import { allow, inScope, insist, rows, site, statement, type Actor, type Env, type Site } from '../core'
import { investigateInstrumentation, verifyInstrumentationFix } from '../instrumentation'
import { commitSelector, selectorPlan } from '../instrumentation/selector'
import { agentHistoryStamp } from '../agent-fence'
import { comparison } from '../agent/results'
import { goalHistory, goalRule, ruleRevisions } from '../goal-outcome'
import { localMidnight } from '../periods'
import { namedPath } from '../paths'
import { doorActor } from './people'
import { alertStates } from '../traffic-alerts'
import { excludedLoads } from './stats-status'
import { handover } from './handover'

type Args=Record<string,unknown>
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
 const business=await businessFence(env,ctx)
 const fence=async()=>{
  const current=await doorActor(env,ctx.person)
  inScope(current,siteId)
  insist(current.access===actor.access&&await recheck(ctx),'sponsor_unavailable','Authority changed during the check. Request fresh access.',403)
  const active=`${business.active}
   AND EXISTS(SELECT 1 FROM vane_sites WHERE id=? AND version=?)
   AND (SELECT COUNT(*) FROM vane_deletions WHERE site_id=?)=?`
  const params=[...business.params,siteId,value.version,siteId,stamp]
  insist(await statement(env,'SELECT 1 WHERE '+active,...params).first(),'stale','Authority, settings or evidence changed. Recheck the site.',409)
  return statement(env,`INSERT INTO vane_guard(value) SELECT CASE WHEN ${active}
   AND EXISTS(SELECT 1 FROM oa_operators o WHERE o.id=? AND o.role=? AND o.status='active'
    AND (o.role='owner' OR (o.role='admin'
     AND NOT EXISTS(SELECT 1 FROM vane_agency_members WHERE operator_id=o.id)
     AND NOT EXISTS(SELECT 1 FROM vane_grants g WHERE g.operator_id=o.id AND g.site_ids IS NOT NULL
      AND NOT EXISTS(SELECT 1 FROM json_each(g.site_ids) WHERE value=?)))))
   THEN 1 ELSE 0 END`,...params,actor.id,actor.role,siteId)
 }
 const beforeFetch=ctx.confirmRead && (async()=>{
  await fence()
  await ctx.confirmRead!()
 })
 return {check:fence,write:agentWrite(ctx),beforeFetch}
}

// The newest page load Vane counted, so that an agent can recognise its own test visit. To the minute and no finer: a
// second would single out one visitor's load, and a private code in its path is only labelled.
async function newestLoad(env:Env,siteId:string,from:string,to:string) {
 const [load]=await rows<{at:number;path:string}>(env,`SELECT at,path FROM vane_events WHERE site_id=? AND day>=? AND day<?
  AND kind='pageview' AND import_job IS NULL AND at IS NOT NULL ORDER BY day DESC,at DESC LIMIT 1`,siteId,from,to)
 return load?{at:new Date(load.at).toISOString().slice(0,16)+'Z',page:namedPath(load.path)}:null
}

export function trackingTools(env:Env,recheck:Recheck,native:<T>(fn:()=>Promise<T>)=>Promise<T>):ToolDefinition[] {
 const base={scope:'vane:repair',readOnly:false,classes:['standard'] as ['standard'],clauses:['AGENT-001','API-004'],outputSchema:{type:'object'},untrusted:true,presentAnswer:true,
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
  description:(capture?'With vane:read and vane:repair save structural evidence and a local draft. Capture a healthy baseline, then capture again after a rename. Use run_id for repair. Requires admin or owner.':'Read native arrivals, with excluded counting the page loads that reached Vane but were left out, by reason. pageviews.newest is the newest counted page load, with its page and its UTC minute (null when none arrived). To prove a test visit, read the count first, open the page once, then read again: the count is higher and newest names your page and minute. Another visitor on the same page in that minute looks the same. Counts that describe people are rounded down to fives, null below five. Your own automated or headless check appears there as bot, never as a visit. Admins and owners also inspect public pages without saving a scan: the ones the sitemap lists, the busiest ones Vane counted in the last 28 days, which unlisted campaign pages often are, and the home page. When the tag or the visitor consent it needs is missing, handover.request is a message to send as it is: it holds the exact tag and says who does what. handover.check says how to confirm it. For each page or scroll goal, address.looks_like says whether its address answers with the same page as the home page or as an invented address, where the goal counts anybody who opens it. goals[].count is every matching page load or event, so a reload counts twice. goals[].visits is the visits with one, as vane.stats.query counts page and scroll goals: report that. Read `unknown` for pages that were not inspected and why. Instead supply fix_id, compared_from and compared_to for matched weekdays before a verified fix against ended from/to after verification.')+
   ' Use 1–31 site days, to exclusive. page_limit bounds the crawl (default 50), never the traffic totals. No connected source reads. Static matches cannot prove execution.',
  inputSchema:input(['from','to'],{from:date,to:date,page_limit:{type:'integer',minimum:1,maximum:500},...capture?{}:{fix_id:id,compared_from:date,compared_to:date}}),
  summary:!capture?undefined:async(args,ctx)=>native(async()=>{
   const {value}=await access(env,ctx,args)
   return {target:{id:value.id,name:value.name},items:[`Save public tracking evidence for ${args.from} to ${args.to} exclusive, up to ${args.page_limit??50} pages`]}
  }),
  run:async(args,ctx)=>native(async()=>{
   const {actor,value}=await access(env,ctx,args,!capture)
   const fence=await trackingFence(env,ctx,actor,value,recheck)
   if(args.fix_id||args.compared_from||args.compared_to){
    insist(args.fix_id&&args.compared_from&&args.compared_to&&!args.page_limit,'range','Supply fix_id and both comparison dates. Omit page_limit for measurement.')
    const measurement=await comparison(env,actor,{siteId:value.id,fixId:args.fix_id,from:args.from,to:args.to,comparedFrom:args.compared_from,comparedTo:args.compared_to})
    await fence.check()
    return {result:measurement}
   }
   const [history,excluded]=await Promise.all([goalHistory(env,value),excludedLoads(env,value.id,String(args.from),String(args.to))]),zone=value.config.timeZone??'UTC'
   const report=await investigateInstrumentation(env,actor,{siteId:value.id,from:args.from,to:args.to,pageLimit:args.page_limit},{capture,fence})
   const goals=report.goals.map(g=>{
    const rules=ruleRevisions(history,g.name,goalRule(value.config,g.name))
    const count=(n:number,loads:number,from:string,to:string)=>{
     const active=rules?.some(r=>r.since<localMidnight(to,zone)&&(r.until===null||r.until>localMidnight(from,zone)))
     return n>0||(loads>0&&active)?n:null
    }
    return {name:g.name,count:count(g.count,report.pageviews.count,report.from,report.to),
     // Matches without a visit, such as server events that name no page load, leave the visits unknown.
     visits:g.count&&!g.visits?null:count(g.visits??0,report.pageviews.count,report.from,report.to),
     previous:count(g.previous,report.pageviews.previous,report.comparedFrom,report.comparedTo)}
   })
   const opened=!capture&&(actor.access==='owner'||actor.access==='admin')?await goalAddresses(value,report.goals.map(({name})=>({name,rule:goalRule(value.config,name)})),fence.beforeFetch):undefined
   const newest=await newestLoad(env,value.id,report.from,report.to)
   if(!capture)await fence.check()
   const {id,scanId,problems,unread,countedLately,taggedElsewhere,lapsedSince,tagManager,...detail}=report
   // An omitted field, not an empty one: no handover means nothing is known to be missing.
   const missing=handover(env,value,report,actor.access==='owner'||actor.access==='admin')
   const alerts=!capture&&actor.access!=='viewer'?await alertStates(env,value):undefined
   const observed=report.pageviews.count>0,previous=report.pageviews.previous>0
   return {result:{...detail,...capture?{run_id:id,scan_id:scanId}:missing?{handover:missing}:{},consent:value.config.consent,time_zone:value.config.timeZone??'UTC',
    pageviews:{count:observed?report.pageviews.count:null,previous:previous?report.pageviews.previous:null,newest},excluded,...alerts?{alerts}:{},
    goals:goals.map(g=>opened?.has(g.name)?{...g,address:opened.get(g.name)}:g),funnels:report.funnels.map(f=>({...f,steps:f.steps.map(s=>({...s,visits:observed?s.visits:null,previous:previous?s.previous:null}))})),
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
  readsExisting:async(args,ctx)=>native(async()=>{
   const {value}=await access(env,ctx,args)
   return !!await statement(env,'SELECT 1 FROM vane_instrumentation_fixes WHERE site_id=? AND id=? AND verified_at IS NOT NULL',value.id,args.fix_id).first()
  }),
  description:'With vane:read and vane:repair recheck deployed pages and fresh accepted payloads on a new load. Save a verification annotation once. Retry missing evidence with a new idempotency_key.',
  inputSchema:input(['fix_id'],{fix_id:id}),
  summary:async(args,ctx)=>native(async()=>{
   const {value}=await access(env,ctx,args)
   return {target:{id:value.id,name:value.name},items:[ctx.idempotencyKey===null?'Read verified repair '+args.fix_id:'Verify repair '+args.fix_id+' and annotate confirmed recovery']}
  }),
  run:async(args,ctx)=>native(async()=>{
   const {actor,value}=await access(env,ctx,args)
   return {result:await verifyInstrumentationFix(env,actor,{siteId:value.id,fixId:args.fix_id},{...await trackingFence(env,ctx,actor,value,recheck),readExisting:ctx.idempotencyKey===null})}
  })
 }]
}
