import { atomic, insist, role, rows, statement, uid, VaneError, type Actor, type Env, type Site, type NativeBatch } from './core'
import { auditStatement } from './audit'
import { clock } from './clock'
import { createInsightsService } from './reports'
// DASH-010: a roll-up combines several sites in every report, filter and breakdown. It never de-duplicates people
// across sites: METRIC-001 hashes the site ID into every visitor hash, so visitors and visits are each site's own
// counts summed. Pageviews and goal conversions are exact sums; bounce rate, visit duration and conversion rate are
// recomputed from the combined visits. Ranges use the first member's time zone, and each event keeps its own site's
// local date. Goals are the members' goals by name, and owner grouping rules apply in member order.
export interface Rollup { id:string; name:string; sites:Site[] }
interface Definition { id:string; name:string; site_ids:string[] }

// Membership is ordered. Never derive a smaller report by dropping inaccessible,
// missing or repeated IDs. In particular, don't expose even the name of such a view.
export async function visibleRollups(env:Env,actor:Actor,id?:string):Promise<Definition[]> {
 const list=await rows<{id:string;name:string;site_ids:string}>(env,`
  SELECT id,name,site_ids FROM vane_rollups r
  WHERE (?1 IS NULL OR id=?1) AND json_valid(site_ids)
   AND NOT EXISTS(
    SELECT 1 FROM json_each(r.site_ids) m
    WHERE m.type!='text' OR NOT EXISTS(SELECT 1 FROM vane_sites s WHERE s.id=m.value)
     OR (?2 IS NOT NULL AND m.value NOT IN (SELECT value FROM json_each(?2) WHERE type='text'))
   )
  ORDER BY created_at,id`,id??null,actor.sites?JSON.stringify(actor.sites):null)
 return list.flatMap(row=>{
  const ids=JSON.parse(row.site_ids)
  return Array.isArray(ids)&&ids.length>=2&&new Set(ids).size===ids.length
   ? [{id:row.id,name:row.name,site_ids:ids}] : []
 })
}

export async function rollups(env:Env,actor:Actor,available:Site[]):Promise<Rollup[]> {
 const byId=new Map(available.map(s=>[s.id,s]))
 return (await visibleRollups(env,actor)).flatMap(({id,name,site_ids})=>
  site_ids.every(key=>byId.has(key))?[{id,name,sites:site_ids.map(key=>byId.get(key)!)}]:[])
}

export async function rollup(env:Env,actor:Actor,id:string):Promise<Rollup> {
 const [view]=await visibleRollups(env,actor,id)
 insist(view,'rollup_missing','Roll-up unavailable.',actor.sites?403:404)
 const members=await rows<Site>(env,'SELECT s.* FROM json_each(?) m JOIN vane_sites s ON s.id=m.value ORDER BY m.key',JSON.stringify(view.site_ids))
 insist(members.length===view.site_ids.length,'rollup_missing','Roll-up unavailable.',404)
 return {id,name:view.name,sites:members.map(s=>({...s,config:JSON.parse(s.config_json)}))}
}

export async function rollupInput(env:Env,actor:Actor,label:unknown,ids:unknown) {
 const name=typeof label==='string'?label.trim():''
 insist(name&&name.length<=80&&!/[\u0000-\u001f\u007f<>@]/.test(name),'name','Enter a short roll-up name.')
 insist(Array.isArray(ids)&&ids.length>=2&&ids.every(id=>typeof id==='string'&&id.trim()===id&&id)&&new Set(ids).size===ids.length,
  'sites','Choose at least two distinct sites.')
 const siteIds=JSON.stringify(ids)
 // D1 rows are limited to 2 MB. Reserve space for name, actor, UUID, timestamp and record header.
 insist(new TextEncoder().encode(siteIds).length<=2_000_000-1024,'rollup_size','The member list exceeds the storage limit for one roll-up.',413)
 const allowed=actor.sites&&new Set(actor.sites)
 const count=await statement(env,'SELECT COUNT(*) AS n FROM vane_sites WHERE id IN (SELECT value FROM json_each(?))',siteIds).first<number>('n')
 insist(count===ids.length&&(!allowed||ids.every(id=>allowed.has(id))),'rollup_missing','Roll-up unavailable.',403)
 return {name,siteIds,count}
}

type Delegation={guard:D1PreparedStatement;operationId:string;write:NativeBatch}
export async function saveRollup(env:Env,actor:Actor,input:Awaited<ReturnType<typeof rollupInput>>,delegation?:Delegation) {
 const {name,siteIds,count}=input,id=uid()
 const roles=delegation?['owner','admin']:['owner']
 // Check the exact set again in the same transaction as the view and audit.
 // One JSON parameter avoids D1's 100-bound-values limit even for large groups.
 const members=statement(env,`INSERT INTO vane_guard(value) SELECT CASE WHEN
  (SELECT COUNT(*) FROM vane_sites WHERE id IN (SELECT value FROM json_each(?1)))=?2
  AND EXISTS(SELECT 1 FROM oa_operators o WHERE o.id=?3 AND o.role=?4 AND (
   o.role='owner' OR (o.role='admin'
    AND NOT EXISTS(SELECT 1 FROM vane_agency_members WHERE operator_id=o.id)
    AND (EXISTS(SELECT 1 FROM vane_grants g WHERE g.operator_id=o.id AND
      (g.site_ids IS NULL OR NOT EXISTS(SELECT value FROM json_each(?1) EXCEPT SELECT value FROM json_each(g.site_ids))))
     OR (NOT EXISTS(SELECT 1 FROM vane_grants WHERE operator_id=o.id)
      AND NOT EXISTS(SELECT 1 FROM vane_scim_users WHERE operator_id=o.id))))))
  THEN 1 ELSE 0 END`,siteIds,count,actor.id,actor.role)
 await atomic(env,actor,[
  statement(env,'INSERT INTO vane_rollups(id,name,site_ids,created_by,created_at) VALUES(?,?,?,?,?)',id,name,siteIds,actor.id,clock()),
  ...(delegation?[delegation.guard]:[]),members,
  auditStatement(env,actor.id,'rollup.create',id,delegation?`Agent operation ${delegation.operationId}, ${count} sites`:`${name}: ${count} sites`)
 ],roles,delegation?.write)
 return id
}

export async function createRollup(env:Env,actor:Actor,input:Record<string,any>):Promise<string> {
 role(actor)
 const keys=Object.keys(input).filter(key=>key.startsWith('site_'))
 insist(keys.every(key=>input[key]==='on'),'sites','Choose a valid set of sites.')
 return saveRollup(env,actor,await rollupInput(env,actor,input.name,keys.map(key=>key.slice(5))))
}
// The roll-up reads as one site: the first member's time zone and the members' goals, rules and switches.
export function rollupSite(r:Rollup):Site {
 const first=r.sites[0]!.config,goals={},scrollGoals={}
 for(const {config} of r.sites) {
  Object.assign(goals,config.goals)
  Object.assign(scrollGoals,config.scrollGoals)
 }
 return {...r.sites[0]!,id:r.id,name:r.name,config:{...first,goals,scrollGoals,origins:[],sourceRules:r.sites.flatMap(s=>s.config.sourceRules??[]),autoEvents:[...new Set(r.sites.flatMap(s=>s.config.autoEvents??[]))],searchParam:r.sites.map(s=>s.config.searchParam).find(Boolean),signalCounter:r.sites.some(s=>s.config.signalCounter)}}
}
// Split by site: every table lists each member's own rows, labelled with the site's name, over the roll-up's dates.
const TABLES:Record<string,string>={sources:'label',campaigns:'label',pages:'label',goalBreakdown:'label',devices:'label',browsers:'label',browserVersions:'label',systems:'label',systemVersions:'label',screens:'label',channels:'label',sourceVisits:'label',referrers:'label',utmSources:'label',utmMediums:'label',utmCampaigns:'label',utmTerms:'label',utmContents:'label',automaticEvents:'label',missingPathReferrers:'path',topPages:'path',entryPages:'path',exitPages:'path',hostnames:'path',sourceReferrers:'source'}
export async function rollupReport(env:Env,r:Rollup,range:Record<string,any>,split:boolean) {
 try {
  return await combined(env,r,range,split)
 } catch(error) {
  if(error instanceof Error && !(error instanceof VaneError) &&
   /SQLITE_NOMEM|SQLITE_TOOBIG|too many (subrequests|sql variables|requests)|statement too long|too (large|big)|exceeded.*limit|limit exceeded/i.test(error.message))
   throw new VaneError('rollup_size','This report exceeded a runtime or query limit. Try a combined view, fewer sites or a shorter range.',413)
  throw error
 }
}

async function combined(env:Env,r:Rollup,range:Record<string,any>,split:boolean) {
 const site=rollupSite(r),now=clock()
 const report=await createInsightsService(env,site,now,range as any,r.sites.map(s=>s.id)).list()
 const rollup={id:r.id,name:r.name,sites:r.sites.map(s=>({id:s.id,name:s.name})),split}
 if(!split)return {...report,rollup}
 const dates={...range,period:null,from:report.from,to:report.to,compare:'custom',compareFrom:report.previousFrom,compareTo:report.previousTo,weekdays:null}
 // A split needs a full set of queries per site. Keep just the labelled rows
 // from each report, in member order. A failed part fails the whole response.
 const tables:Record<string,any[]>={}
 for(const table of Object.keys(TABLES))tables[table]=[]
 const terms:any[]=[],startPages:any[]=[]
 for(const s of r.sites) {
  const config={...s.config,goals:site.config.goals,scrollGoals:site.config.scrollGoals}
  const part:any=await createInsightsService(env,{...s,config},now,dates as any).list()
  const append=(target:any[],rows:any[],key:string)=>{
   for(const row of rows)target.push({...row,[key]:`${s.name} · ${row[key]}`})
  }
  for(const [table,key] of Object.entries(TABLES))append(tables[table]!,part[table],key)
  append(terms,part.siteSearch.terms,'term')
  append(startPages,part.siteSearch.startPages,'path')
 }
 return {...report,...tables,siteSearch:{...report.siteSearch,terms,startPages},rollup}
}
