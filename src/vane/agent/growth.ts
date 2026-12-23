import { visibleBrief, type GrowthOpportunity } from './brief-view'
import { report as searchReport } from '../search-console/report'
import { agentCommitGuard, agentHistoryStamp } from '../agent-fence'
import { readEmailCampaigns } from '../analytics/visits/read'
import { allow, inScope, site, atomic, day, uid, insist, rows, statement, type Actor, type Env, type NativeBatch } from '../core'
import { clock } from '../clock'
import { each } from '../each'
import { auditStatement } from '../audit'
import { localDate } from '../annotations'
import { localDay } from '../visitors'
import type { VisitRow } from '../visits'
import { createInsightsService } from '../reports'
import { nextDue } from '../email-reports'
import { agentSite, draftPayload, workStatements } from './drafts'
export const OPPORTUNITIES=['entry-exit','campaign','slow-page','funnel','search'] as const
export async function dismissOpportunity(env:Env,actor:Actor,p:any){const value=await agentSite(env,actor,String(p.siteId??''));insist(OPPORTUNITIES.includes(p.type),'type','Choose an existing opportunity type.');await atomic(env,actor,[statement(env,'INSERT OR IGNORE INTO vane_agent_dismissals(site_id,type,actor,at) VALUES(?,?,?,?)',value.id,p.type,actor.id,clock()),auditStatement(env,actor.id,'agent.dismiss',value.id,p.type)]);return {dismissed:p.type}}
const week="site_id=? AND kind='brief' AND from_day=? AND to_day=?"
export async function hasGrowthBrief(env:Env,actor:Actor,siteId:string,end:unknown){
 const value=await agentSite(env,actor,siteId)
 const to=localDate(end??localDay(clock(),value.config.timeZone??'UTC'))
 return !!await statement(env,`SELECT 1 FROM vane_agent_work WHERE ${week}`,siteId,day(Date.parse(to)-7*86400000),to).first()
}
export async function growthBrief(env:Env,actor:Actor,p:any,preview=false,write?:NativeBatch,readExisting?:boolean){
 const siteId=String(p.siteId??'')
 allow(actor,preview?'viewer':'owner');inScope(actor,siteId)
 const value=await site(env,siteId),now=clock(),timeZone=value.config.timeZone??'UTC'
 const to=localDate(p.to??localDay(now,timeZone)),from=day(Date.parse(to)-7*86400000)
 insist(to<=localDay(now,timeZone),'range','Use an ended local week.')
 const stamp=await agentHistoryStamp(env,value.id)
 const dismissed=new Set((await rows<{type:string}>(env,'SELECT type FROM vane_agent_dismissals WHERE site_id=?',value.id)).map(r=>r.type))
 const savedBrief=async()=>{
  const saved=(await rows<{id:string;payload_json:string}>(env,`SELECT id,payload_json FROM vane_agent_work WHERE ${week} ORDER BY at,id LIMIT 1`,value.id,from,to))[0]
  // The stored payload preserves dismissed drafts for history. Return only the visible brief.
  return saved?visibleBrief({...JSON.parse(saved.payload_json),id:saved.id,siteId:value.id},dismissed):undefined
 }
 const prior=preview?undefined:await savedBrief()
 if(readExisting!==undefined)insist(!!prior===readExisting,'stale','The saved week changed. Check the brief again.',409)
 if(prior)return prior
 const r=await createInsightsService(env,value,now,{from,to,imported:'off'}).list(),candidates:Omit<GrowthOpportunity,'draftId'|'draft'>[]=[]
 const {channels,utmCampaigns}=r as typeof r & {channels:VisitRow[];utmCampaigns:VisitRow[]}
 const siteConversions=channels.reduce((n,c)=>n+c.conversions,0),siteRate=r.visits?Math.round(siteConversions/r.visits*1000)/10:0
 const evidence=`/app/sites/${value.id}?${new URLSearchParams({from,to,imported:'off'})}`
 for(const entry of r.entryPages){const exit=r.exitPages.find(e=>e.path===entry.path);if(entry.visits>=5&&exit&&exit.visits/entry.visits>=.5)candidates.push({type:'entry-exit',title:`Review the next step on ${entry.path}`,figures:{entries:entry.visits,exits:exit.visits},evidence:evidence+'#pages'})}
 if(!dismissed.has('campaign')){
  const newsletters=await readEmailCampaigns(env,value.id,from,to),drafted=new Set<string>()
  for(const c of newsletters){
   if(c.conversions*r.visits<=siteConversions*c.visits)continue
   const resend={campaign:c.label,sendAt:nextDue({frequency:'weekly',weekday:4,hour:9},timeZone,now),timeZone,
    audience:'In your email tool, select only recipients of the original campaign with no recorded open. Exclude unsubscribed and suppressed addresses.'}
   candidates.push({type:'campaign',title:`Draft a newsletter resend for ${c.label}`,figures:{visits:c.visits,conversions:c.conversions,rate:c.conversionRate,siteRate},evidence:evidence+'&'+new URLSearchParams({filter:'channel:is:Email'})+'#sources',resend})
   drafted.add(c.label)
  }
  for(const c of utmCampaigns)if(!drafted.has(c.label)&&c.visits>=5&&c.conversionRate!==null&&r.conversionRate!==null&&c.conversionRate>siteRate)candidates.push({type:'campaign',title:`Review the ${c.label} campaign`,figures:{visits:c.visits,conversions:c.conversions,rate:c.conversionRate,siteRate},evidence:evidence+'#sources'})
 }
 for(const page of r.perf.pages){
  const native=r.topPages.find(p=>p.path===page.label),peers=r.topPages.filter(p=>p.path!==page.label&&p.visits>=5&&r.perf.pages.some(m=>m.label===p.path&&m.measured>=5&&m.lcp!==null&&m.lcp<=2500)),peerVisits=peers.reduce((n,p)=>n+p.visits,0),peerConversions=peers.reduce((n,p)=>n+(p.conversions??0),0),peerRate=peerVisits?Math.round(peerConversions/peerVisits*1000)/10:null;
  if(page.measured>=5&&page.lcp!==null&&page.lcp>2500&&native&&native.visits>=5&&native.conversionRate!==null&&peerRate!==null&&native.conversionRate<peerRate)candidates.push({type:'slow-page',title:`Investigate loading on ${page.label}`,figures:{measured:page.measured,lcpMilliseconds:page.lcp,visits:native.visits,conversions:native.conversions!,rate:native.conversionRate,peerVisits,peerConversions,peerRate},evidence:evidence+'#performance'})
 }
 const search=await searchReport(env,actor,value.id,from,to);
 for(const query of search.queries)if(query.position>=4&&query.position<=20&&query.impressions>=100)candidates.push({type:'search',title:`Review search visibility for ${query.query}`,figures:{clicks:query.clicks,impressions:query.impressions,position:query.position,ctr:query.ctr},evidence:evidence+'&'+new URLSearchParams({searchQuery:query.query,searchProvider:'google'})})
 for(const f of r.funnels)for(let i=1;i<f.steps.length;i++){const before=f.steps[i-1]!,step=f.steps[i]!;if(before.visits>=5&&step.visits<before.visits/2)candidates.push({type:'funnel',title:`Review ${f.name}: ${step.label}`,figures:{entered:before.visits,reached:step.visits},evidence:evidence+'#funnels'})}
 // Prefer one supported candidate per type before filling remaining places.
 const eligible=candidates.filter(c=>!dismissed.has(c.type)),first=[...new Map(eligible.map(c=>[c.type,eligible.find(v=>v.type===c.type)!])).values()],selected=[...first,...eligible.filter(c=>!first.includes(c))].slice(0,5)
 const coverage='Native observed activity and finalized source-limited Search Console aggregates only. Blockers and total audience coverage are unknown; opportunities are hypotheses, not predicted lift.'
 const shortfall=selected.length<3?'Fewer than three supported opportunities; missing evidence is not invented.':null
 if(preview)return {siteId,from,to,coverage,shortfall,opportunities:selected,eligibleCount:eligible.length}
 const opportunities=selected.map(c=>{
  const draftId=uid()
  return {...c,draftId,draft:`/api/vane/agent/work?${new URLSearchParams({siteId:value.id,id:draftId})}`}
 })
 const drafts=opportunities.flatMap(o=>{
  // Source labels may contain characters excluded from manual draft titles.
  const title=o.title.replace(/[\u0000-\u001f\u007f<>]/g,' ').slice(0,280)
  const payload=o.resend?{
   ...draftPayload({title,target:'mango',effect:'Test whether a resend increases newsletter goal conversions.',
    guardrail:'Respect unsubscribe and suppression lists and monitor complaints.',measurement:'Tag the resend separately and compare goal conversions with a holdout.'}),
   resend:o.resend,figures:o.figures,
  }:draftPayload({title,target:'github',effect:'Test whether the proposed page change improves native goal conversion.',guardrail:'Keep consent coverage and page performance stable.',measurement:'Use an experiment with an interval; otherwise compare matched weekdays and report coverage uncertainty.'})
  return workStatements(env,actor,{siteId:value.id,kind:'draft',from,to,payload},o.draftId)
 })
 const id=uid(),payload={from,to,opportunities,coverage,shortfall}
 // Commit the brief and all its drafts together. A competing run can only read the winner's saved week.
 try{
  const brief=workStatements(env,actor,{siteId:value.id,kind:'brief',from,to,payload},id)
  await atomic(env,actor,[brief[0]!,agentCommitGuard(env,value,stamp),
   statement(env,`INSERT INTO vane_guard(value) SELECT CASE WHEN EXISTS(SELECT 1 FROM vane_agent_work WHERE ${week} AND id<>?) THEN 0 ELSE 1 END`,value.id,from,to,id),
   ...drafts,...brief.slice(1)],['owner'],write)
 }catch(error){
  if(write)throw error
  const saved=await savedBrief()
  if(saved)return saved
  throw error
 }
 return {id,siteId:value.id,...payload}
}

// Existing five-minute cron produces the latest ended Monday-to-Monday local week.
// The owner remains the actor; this creates local drafts only and sends nothing.
export async function runGrowthBriefs(env:Env,now:number){
 const owners=await rows<{id:string}>(env,"SELECT id FROM oa_operators WHERE role='owner' AND status='active' ORDER BY id LIMIT 1");if(!owners[0])return;
 const values=await rows<{id:string;config_json:string}>(env,'SELECT id,config_json FROM vane_sites ORDER BY id');
 await each(values,async value=>{const today=localDay(now,JSON.parse(value.config_json).timeZone??'UTC'),weekday=new Date(today+'T00:00:00Z').getUTCDay(),to=day(Date.parse(today)-((weekday+6)%7)*86400000);await growthBrief(env,{id:owners[0].id,role:'owner'},{siteId:value.id,to});})
}
