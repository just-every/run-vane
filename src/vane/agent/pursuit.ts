import { agentCommitGuard, agentHistoryStamp } from '../agent-fence'
import { atomic, insist, uid, rows, site, statement, type Actor, type Config, type Env, type Site } from '../core'
import { each } from '../each'
import { investigateMovement } from '../movement'
import { followAction, followChange, type Item, type TrackingOutage } from '../follow-up'
import { healthOf } from '../tracking-health'
import { auditStatement } from '../audit'
import { localDay } from '../visitors'
import { localMidnight } from '../periods'
import { agentSite, saveWork } from './drafts'
export async function pursueAnomaly(env:Env,actor:Actor,p:any){
 const value=await agentSite(env,actor,String(p.siteId??'')),item=(await rows<any>(env,"SELECT * FROM vane_follow_items WHERE id=? AND site_id=? AND state!='resolved'",String(p.itemId??''),value.id))[0]
 insist(item,'item','Choose an unresolved follow-up item from this site.',404)
 const fence={value,stamp:await agentHistoryStamp(env,value.id)}
 const report=await investigateMovement(env,actor,{siteId:value.id,from:p.from,to:p.to,comparedFrom:p.comparedFrom,comparedTo:p.comparedTo})
 const evidence=await saveWork(env,actor,{siteId:value.id,kind:'pursuit',from:report.comparedFrom,to:report.to,payload:{itemId:item.id,investigationId:report.id,hypotheses:report.hypotheses,unknown:report.unknown,state:'awaiting-person',reason:'A person must confirm resolution. Native event recovery alone cannot establish intact collection coverage.'}},uid(),fence)
 await followAction(env,actor,{operation:'follow.comment',id:item.id,text:`Investigation ${report.id}: ${report.hypotheses[0]?.title??'No supported fault found'}. Evidence: /api/vane/agent/work?siteId=${value.id}&id=${evidence.id}. Awaiting a person; no outbound message was sent.`})
 return evidence
}

type TrackingItem=Item&{owner_id:string;outage_json:string;evidence_id:string|null}
const activeOutages=`FROM vane_follow_items i JOIN vane_follow_policy p ON p.site_id=i.site_id
 JOIN oa_operators o ON o.id=p.updated_by
 JOIN vane_alerts a ON a.site_id=i.site_id AND a.id=i.alert_id AND a.metric='silent-site'
 LEFT JOIN vane_agent_work w ON w.site_id=i.site_id AND w.id=i.id AND w.kind='pursuit'
 WHERE i.state<>'resolved' AND i.outage_json IS NOT NULL AND p.ended=0
 AND p.tracking_assignee IS NOT NULL AND o.role='owner' AND o.status='active'`
const nextDay=(d:string)=>new Date(Date.parse(d)+86400000).toISOString().slice(0,10)
const evidenceLink=(item:Item)=>`/api/vane/agent/work?siteId=${item.site_id}&id=${item.id}`
const outageGuard=(env:Env,item:TrackingItem)=>statement(env,`INSERT INTO vane_guard(value)
 SELECT CASE WHEN EXISTS(SELECT 1 ${activeOutages} AND i.id=? AND o.id=? AND w.id IS ?) THEN 1 ELSE 0 END`,
 item.id,item.owner_id,item.evidence_id)

async function investigateOutage(env:Env,value:Site,actor:Actor,item:TrackingItem,outage:TrackingOutage,now:number) {
 const stamp=await agentHistoryStamp(env,value.id)
 const [last,baseline]=await Promise.all([
  rows<{day:string|null}>(env,"SELECT MAX(day) AS day FROM vane_events WHERE site_id=? AND kind='pageview' AND day<?",value.id,outage.day),
  rows<{day:string;n:number}>(env,`SELECT day,COUNT(*) AS n FROM vane_events WHERE site_id=? AND kind='pageview'
   AND day IN (SELECT value FROM json_each(?)) GROUP BY day ORDER BY day DESC`,value.id,JSON.stringify(outage.baseline)),
 ])
 if(baseline.length!==outage.baseline.length||!baseline.length)return
 const deploys=await rows<{id:string;day:string;kind:string;text:string;url:string|null}>(env,`SELECT id,day,kind,text,url FROM vane_annotations
  WHERE site_id=? AND day BETWEEN ? AND ? AND kind IN ('deploy','release') ORDER BY day DESC,at DESC`,value.id,last[0]?.day??outage.day,outage.day)
 const comparedFrom=baseline[0]!.day,to=nextDay(outage.day)
 await investigateMovement(env,actor,{siteId:value.id,from:outage.day,to,comparedFrom,comparedTo:nextDay(comparedFrom)},report=>{
  const payload={itemId:item.id,investigationId:report.id,state:'awaiting-recovery',hypotheses:report.hypotheses,unknown:report.unknown,
   tracking:{day:outage.day,acceptedPageviews:0,baseline,deploys},
   reason:'The site sent no native page loads on the alert day. Deploy annotations are timing evidence. Recovery needs a verified repair and a later full day of observed collection coverage.'}
  const deploy=deploys[0]
  const detail=`No native page loads on ${outage.day} after loads on all ${baseline.length} baseline days. ${deploy
   ?`A ${deploy.kind} annotation on ${deploy.day} overlaps the tracking change.`
   :'No deploy or release was annotated since the last accepted load.'} Awaiting verified recovery. ${evidenceLink(item)}`
  return [agentCommitGuard(env,value,stamp),outageGuard(env,item),
   statement(env,'INSERT INTO vane_agent_work(id,site_id,kind,from_day,to_day,payload_json,created_by,at) VALUES(?,?,?,?,?,?,?,?)',
    item.id,value.id,'pursuit',baseline.at(-1)!.day,to,JSON.stringify(payload),actor.id,now),
   auditStatement(env,actor.id,'agent.pursuit',value.id,item.id),
   ...followChange(env,item,'system','investigate',detail,now,item.state)]
 })
}

function collectionSettings(value:{origin:string;config:Config}) {
 const c=value.config
 return JSON.stringify([value.origin,c.origins??[],c.timeZone??'UTC',c.sampleRate,c.consent,c.consentRegions??[],
  c.consentAdapter??null,c.declinedCounter===true,c.paths,c.rewrites??[],c.excludePaths??[],c.excludeIps??[],
  c.excludeCountries??[],c.queryKeys??[]])
}

async function comparableCollection(env:Env,value:Site,baselineStart:string,recoveryDay:string) {
 const zone=value.config.timeZone??'UTC',start=localMidnight(baselineStart,zone)
 const approvals=await rows<{approved_at:number;payload_json:string}>(env,`SELECT approved_at,payload_json FROM vane_proposals
  WHERE state='approved' AND command IN ('site.create','site.configure') AND json_extract(payload_json,'$.siteId')=?
  AND approved_at<? ORDER BY approved_at,COALESCE(json_extract(payload_json,'$.version'),0),id`,
 value.id,localMidnight(nextDay(recoveryDay),zone))
 const first=approvals.findLastIndex(entry=>entry.approved_at<=start)
 const settings=collectionSettings(value)
 return first>=0&&approvals.slice(first).every(entry=>collectionSettings(JSON.parse(entry.payload_json))===settings)
}

async function measuredConsent(env:Env,siteId:string,days:string[],accepted:number,reached:number) {
 const baseline=await rows<{accepted:number;declined:number}>(env,`WITH loads AS (
  SELECT day,COUNT(*) AS accepted FROM vane_events WHERE site_id=?1 AND kind='pageview'
   AND day IN (SELECT value FROM json_each(?2)) GROUP BY day
 ), declines AS (
  SELECT day,SUM(count) AS declined FROM vane_exclusions WHERE site_id=?1 AND reason='consent-declined'
   AND day IN (SELECT value FROM json_each(?2)) GROUP BY day
 )
 SELECT accepted,COALESCE(declined,0) AS declined FROM loads LEFT JOIN declines USING(day)`,siteId,JSON.stringify(days))
 if(baseline.length!==days.length||reached<20)return null
 const rate=accepted/reached,usual=baseline.reduce((sum,d)=>sum+d.accepted/(d.accepted+d.declined),0)/days.length
 return rate>=usual?{admitted:accepted,reached,rate:rate*100,baselineRate:usual*100,baselineDays:baseline.length}:null
}

async function verifyOutageRecovery(env:Env,value:Site,actor:Actor,item:TrackingItem,outage:TrackingOutage,now:number) {
 const zone=value.config.timeZone??'UTC'
 // The reviewed instrumentation proposal changes the definition version once. Other settings changes
 // make the outage and recovery windows incomparable.
 if(value.version!==outage.version+1||value.config.sampleRate!==100)return
 const stamp=await agentHistoryStamp(env,value.id)
 const [{result:health},deploys,fixes]=await Promise.all([
  healthOf(env,value.id),
  rows<{id:string;day:string;at:number}>(env,`SELECT id,day,at FROM vane_annotations
   WHERE site_id=? AND kind IN ('deploy','release') AND at>? ORDER BY at DESC,id DESC LIMIT 1`,value.id,item.created_at),
  rows<{id:string;created_at:number;approved_at:number;verified_at:number}>(env,`SELECT f.id,f.created_at,p.approved_at,f.verified_at FROM vane_instrumentation_fixes f
   JOIN vane_instrumentation_runs r ON r.id=f.run_id AND r.site_id=f.site_id
   JOIN vane_proposals p ON p.id=f.proposal_id AND p.state='approved'
   WHERE f.site_id=? AND f.created_at>=? AND f.verified_at IS NOT NULL
   AND r.from_day<=? AND r.to_day>? AND json_extract(r.report_json,'$.siteVersion')=?
   AND EXISTS(SELECT 1 FROM json_each(f.draft_json,'$.problems') WHERE json_extract(value,'$.kind')='missing-script')
   ORDER BY f.verified_at DESC,f.id LIMIT 1`,value.id,item.created_at,outage.day,outage.day,outage.version),
 ])
 const deploy=deploys[0],fix=fixes[0]
 if(!health||health.notJudged||!health.pageviews||health.errors.count||health.silentPages.length||health.silentGoals.length||!deploy||!fix
  ||deploy.at<=fix.created_at||deploy.at<fix.approved_at||fix.verified_at<=deploy.at
  ||health.day<=deploy.day||health.day<=localDay(deploy.at,zone))return
 if(!await comparableCollection(env,value,[...outage.baseline].sort()[0]!,health.day))return
 const consent=health.consent&&await measuredConsent(env,value.id,outage.baseline,health.pageviews,health.consent.reached)
 if(value.config.consent==='required'&&!consent)return
 const [paths]=await rows<{expected:number;covered:number}>(env,`WITH usual AS (
  SELECT path FROM vane_events WHERE site_id=?1 AND kind='pageview' AND day IN (SELECT value FROM json_each(?2))
  GROUP BY path HAVING COUNT(DISTINCT day)=?3
 ), recovered AS (
  SELECT DISTINCT path FROM vane_events WHERE site_id=?1 AND kind='pageview' AND day=?4
 )
 SELECT COUNT(*) AS expected,COUNT(recovered.path) AS covered FROM usual LEFT JOIN recovered USING(path)`,
 value.id,JSON.stringify(outage.baseline),outage.baseline.length,health.day)
 if(!paths?.expected||paths.covered!==paths.expected)return
 const recovery={day:health.day,acceptedPageviews:health.pageviews,collectionErrors:health.errors.count,
  consent,baselinePaths:paths.expected,recoveredPaths:paths.covered,fixId:fix.id,verifiedAt:fix.verified_at,deployId:deploy.id}
 const detail=`Verified tracking repair, with ${health.pageviews} native page loads across all ${paths.expected} recurring baseline paths on ${health.day} and no collection errors that day. ${evidenceLink(item)}`
 await atomic(env,actor,[agentCommitGuard(env,value,stamp),outageGuard(env,item),
  statement(env,`INSERT INTO vane_guard(value) SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM vane_annotations
   WHERE site_id=? AND kind IN ('deploy','release') AND (at>? OR (at=? AND id>?)))
   AND EXISTS(SELECT 1 FROM vane_instrumentation_fixes WHERE id=? AND site_id=? AND verified_at=?) THEN 1 ELSE 0 END`,
   value.id,deploy.at,deploy.at,deploy.id,fix.id,value.id,fix.verified_at),
  statement(env,"UPDATE vane_agent_work SET payload_json=json_set(payload_json,'$.state','recovered','$.recovery',json(?)) WHERE id=? AND site_id=?",
   JSON.stringify(recovery),item.id,value.id),
  statement(env,"UPDATE vane_follow_items SET state='resolved',outcome='tracking-fault',resolved_by='system',resolved_at=?,next_action='None' WHERE id=? AND site_id=?",now,item.id,value.id),
  ...followChange(env,item,'system','resolve',detail,now,'resolved','tracking-fault')])
}

export async function runTrackingPursuits(env:Env,now:number) {
 await each(await rows<TrackingItem>(env,`SELECT i.*,o.id AS owner_id,w.id AS evidence_id ${activeOutages} ORDER BY i.created_at`),async item=>{
  const outage=JSON.parse(item.outage_json) as TrackingOutage
  const actor:Actor={id:item.owner_id,role:'owner'}
  try {
   const value=await site(env,item.site_id)
   if(item.evidence_id)await verifyOutageRecovery(env,value,actor,item,outage,now)
   else await investigateOutage(env,value,actor,item,outage,now)
  } catch(error) {
   // A concurrent resolution, opt-out or evidence write can invalidate the scheduled snapshot.
   const [current]=await rows<TrackingItem>(env,`SELECT w.id AS evidence_id ${activeOutages} AND i.id=? AND o.id=?`,item.id,item.owner_id)
   if(current&&current.evidence_id===item.evidence_id)throw error
  }
 })
}
