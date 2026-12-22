import { agentCommitGuard, agentHistoryStamp } from '../agent-fence'
import { auditStatement } from '../audit'
import { clock } from '../clock'
import { atomic, insist, rows, statement, uid, type Actor, type Env, type Site } from '../core'
import { scan, type ScanPage } from '../cutover/scan'
import { cleanSelector } from '../event-definitions'
import { publicAddress, redactPath } from '../paths'
import { runOf, type TrackingFence } from './index'
import { inspectPage, nativeScriptUrls } from './page'

// A door decision covers one existing event binding. Never accept a client-supplied
// config, selector or proposal, or replay the other settings from an old proposal.
interface Change { name:string; before:string; after:string }
export async function selectorPlan(env:Env, value:Site, runId:string, rollback:string) {
 const run=await runOf(env,value.id,runId)
 const problems=run.problems.filter(p=>p.kind==='missing-selector'&&p.replacement)
 const first=problems[0]
 insist(first?.name&&first.target&&first.replacement&&[first.target,first.replacement].every(s=>/^#[A-Za-z][A-Za-z_-]{0,59}$/.test(s))&&problems.every(p=>p.name===first.name&&p.target===first.target&&p.replacement===first.replacement),
  'fix','A single unambiguous renamed control is required. Capture a healthy baseline before a change.')
 const change:Change={name:first.name,before:first.target,after:cleanSelector(first.target+', '+first.replacement)}
 if(rollback){
  const fix=await env.DB.prepare('SELECT draft_json FROM vane_instrumentation_fixes WHERE site_id=? AND run_id=? AND id=?').bind(value.id,runId,rollback).first<{draft_json:string}>()
  insist(fix&&JSON.stringify(JSON.parse(fix.draft_json).selectorRepair)===JSON.stringify(change),'fix','Choose the original selector repair for this run.')
 }
 const version=run.siteVersion+(rollback?1:0)
 const from=rollback?change.after:change.before,to=rollback?change.before:change.after
 const definitions=value.config.eventDefinitions??[]
 const matches=definitions.filter(d=>d.name===change.name&&d.target===from&&d.kind!=='pageview')
 insist(value.version===version&&matches.length===1,'stale','Settings changed. Capture fresh evidence before making another repair.',409)
 const definition={...matches[0]!,target:to}
 const config={...value.config,eventDefinitions:definitions.map(d=>d===matches[0]?definition:d)}
 return {run,change,from,to,config,definition,problems,rollback}
}

export async function commitSelector(env:Env,actor:Actor,value:Site,plan:Awaited<ReturnType<typeof selectorPlan>>,
 fence:TrackingFence,authority:{agent:string;operation:string;owner:string;approvers:string[]}) {
 const {run,change,config,problems,rollback}=plan
 const stamp=await agentHistoryStamp(env,value.id)
 if(!rollback){
  const retained=await rows<{page_limit:number;findings_json:string}>(env,"SELECT page_limit,findings_json FROM vane_cutover_scans WHERE site_id=? AND id=? AND state='complete'",value.id,run.scanId)
  insist(retained.length,'stale','The original scan is unavailable. Capture fresh evidence.',409)
  const pagesAtCapture=JSON.parse(retained[0]!.findings_json) as ScanPage[]
  const urls=await nativeScriptUrls(env,value)
  const check={...value,config:{...value.config,eventDefinitions:[...value.config.eventDefinitions!,plan.definition]}}
  const fresh=await scan(env,actor,{siteId:value.id,pageLimit:retained[0]!.page_limit,pages:problems.flatMap(p=>p.page&&publicAddress(value.config,p.page)?[p.page]:[])},
   html=>inspectPage(html,check,urls),true)
  for(const problem of problems){
   const captured=pagesAtCapture.find(p=>redactPath(new URL(p.url).pathname)===problem.page)?.native
   const control=captured?.controls.find(c=>c.selector===problem.replacement)
   const pages=fresh.pages.filter(p=>redactPath(new URL(p.url).pathname)===problem.page)
   const page=pages[0]?.native
   insist(pages.length===1&&page?.scripts===1&&page.selectors.some(d=>d.name===change.name&&d.target===change.before&&d.matches===0)
    &&page.selectors.some(d=>d.target===plan.to&&d.matches===1)
    &&control&&page.controls.some(c=>c.selector===control.selector&&c.ordinal===control.ordinal&&c.tag===control.tag),
    'stale','The deployed page no longer supports this repair. Check the script and capture fresh evidence.',409)
  }
 }
 const guard=await fence.check(),at=clock(),proposalId=uid(),fixId=rollback||uid()
 const payload={siteId:value.id,version:value.version,name:value.name,origin:value.origin,config,authority,fixId,rollback:!!rollback}
 const changes=problems.map(p=>({page:p.page,before:change.name+': '+change.before,after:change.name+': '+change.after}))
 const draft={...run.draft,changes,manual:[],problems,eventDefinitions:config.eventDefinitions,selectorRepair:change,appliedVersion:value.version+1}
 // Keep the same dated settings history used by Stats, retention and native verification.
 // Autonomous execution has no human approver. Record the decision separately from the sponsor.
 await atomic(env,actor,[
  statement(env,"INSERT INTO vane_proposals(id,command,payload_json,state,prepared_by,created_at,approved_by,approved_at) VALUES(?,'site.configure',?,'approved',?,?,?,?)",proposalId,JSON.stringify(payload),actor.id,at,authority.approvers[0]??null,at),
  guard,agentCommitGuard(env,value,stamp),
  statement(env,"INSERT INTO vane_guard(value) SELECT CASE WHEN EXISTS(SELECT 1 FROM oa_operators WHERE id=? AND role='owner' AND status='active') THEN 1 ELSE 0 END",authority.owner),
  statement(env,'INSERT INTO vane_guard(value) SELECT CASE WHEN EXISTS(SELECT 1 FROM vane_instrumentation_runs WHERE id=? AND site_id=?) THEN 1 ELSE 0 END',run.id,value.id),
  statement(env,'UPDATE vane_sites SET config_json=?,version=version+1 WHERE id=? AND version=?',JSON.stringify(config),value.id,value.version),
  statement(env,'INSERT INTO vane_guard(value) VALUES(changes())'),
  ...rollback?[]:[statement(env,'INSERT INTO vane_instrumentation_fixes(id,site_id,run_id,created_by,created_at,proposal_id,draft_json) VALUES(?,?,?,?,?,?,?)',fixId,value.id,run.id,actor.id,at,proposalId,JSON.stringify(draft))],
  auditStatement(env,actor.id,rollback?'agent.fix.rollback':'agent.fix.apply',value.id,JSON.stringify({fixId,proposalId,...authority})),
  auditStatement(env,actor.id,'settings.change',value.id,'version '+value.version+' to '+(value.version+1))
 ],['owner','admin'],fence.write)
 return {state:rollback?'rolled_back':'applied',fix_id:fixId,run_id:run.id,site_version:value.version+1,at,proposal_id:proposalId}
}
