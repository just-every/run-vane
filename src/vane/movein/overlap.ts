import type { MoveinEnvironment } from './types'
import { MoveinError } from './types'
import { canonicalJson } from '../../modules/import-kit/src/provenance/identity.ts'
import { jsonChunks } from '../../modules/import-kit/src/d1/sets.ts'
import type { AggregateRecord } from './aggregate-types'

export interface HeldDay { day:string; provider:string }
export const providers=['matomo','plausible','ga4','fathom','umami','simple','posthog']

/** Ask the small job/source index first. A whole export from the same provider
 * must not repeatedly scan millions of its own rows on every continuation. */
export async function heldByOthers(env:MoveinEnvironment,siteId:string,provider:string,days:string[]):Promise<HeldDay[]> {
 if(!days.length)return []
 const dates=JSON.stringify([...new Set(days)])
 const found=await env.DB.prepare(`SELECT DISTINCT day,provider FROM (
 SELECT day,provider FROM vane_import_reports WHERE site_id=?1 AND provider!=?2 AND day IN (SELECT value FROM json_each(?3))
 UNION ALL SELECT e.day,s.provider FROM vane_import_sources s CROSS JOIN vane_import_events e ON e.site_id=s.site_id AND e.import_job=s.job_id WHERE s.site_id=?1 AND s.provider!=?2 AND e.day IN (SELECT value FROM json_each(?3))
 UNION ALL SELECT e.day,'umami' AS provider FROM vane_import_events e WHERE ?2!='umami' AND e.site_id=?1 AND e.day IN (SELECT value FROM json_each(?3)) AND NOT EXISTS(SELECT 1 FROM vane_import_sources s WHERE s.site_id=e.site_id AND s.job_id=e.import_job)
 ) ORDER BY day,provider`).bind(siteId,provider,dates).all<HeldDay>()
 return found.results
}
export function carriedSkips(input:any):string[] {
 if(input?.skipped===undefined)return []
 if(!Array.isArray(input.skipped)||input.skipped.length>500)throw new MoveinError('INVALID_AGGREGATE')
 return input.skipped.map((s:any)=>{
  if(!s||typeof s.day!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(s.day)||!providers.includes(s.provider))throw new MoveinError('INVALID_AGGREGATE')
  return s.day
 })
}

// D1 refuses one bound value over 2 MB.
const VALUE_BYTES=1_000_000

/** Google revises its newest days for a day or two, so a later export can restate a held row. Say which days, before review. */
export async function refuseChangedRows(env:MoveinEnvironment,siteId:string,aggregates:AggregateRecord[]) {
 const results:{day:string;job:string;n:number}[]=[]
 for(const wanted of jsonChunks(aggregates.map(r=>[r.id,canonicalJson(r.metrics)]),VALUE_BYTES))results.push(...(await env.DB.prepare(`SELECT i.day,i.import_job AS job,COUNT(*) AS n FROM json_each(?2) wanted CROSS JOIN vane_import_reports i ON i.id=json_extract(wanted.value,'$[0]') AND i.site_id=?1
  WHERE json(i.metrics_json)!=json_extract(wanted.value,'$[1]') GROUP BY i.day,i.import_job ORDER BY i.day`).bind(siteId,wanted).all<{day:string;job:string;n:number}>()).results)
 if(!results.length)return
 const days=[...new Set(results.map(r=>r.day))].sort(),jobs=[...new Set(results.map(r=>r.job))]
 throw new MoveinError('IMPORT_CHANGED_ROWS_REQUIRE_UNDO',409,`${results.reduce((n,r)=>n+r.n,0)} rows are already held with other figures, on ${days.slice(0,5).join(', ')}${days.length>5?` and ${days.length-5} more days`:''} (import ${jobs.slice(0,3).join(', ')}). Nothing was changed. Undo that import first to bring the newer figures, or send only the days it does not hold.`)
}

/** The same day and label, held under another time zone, currency or coverage, would stand beside this file as a second copy. */
export async function refuseOtherDetails(env:MoveinEnvironment,siteId:string,aggregates:AggregateRecord[]) {
 const own=(r:AggregateRecord)=>{const {sourceTimeZone,sourceCoverage,currency,...rest}=r.dimensions;return canonicalJson(rest)}
 for(const wanted of jsonChunks(aggregates.filter(r=>r.provider==='ga4').map(r=>[r.id,r.day,r.report,own(r)]),VALUE_BYTES)){
 const found=await env.DB.prepare(`SELECT COUNT(DISTINCT i.day) AS days,MIN(i.day) AS first,MAX(i.day) AS last,MIN(i.import_job) AS job FROM json_each(?2) w CROSS JOIN vane_import_reports i ON i.site_id=?1 AND i.day=json_extract(w.value,'$[1]')
  WHERE i.report=json_extract(w.value,'$[2]') AND i.id!=json_extract(w.value,'$[0]') AND json_remove(i.dimensions_json,'$.sourceTimeZone','$.sourceCoverage','$.currency')=json_extract(w.value,'$[3]')`).bind(siteId,wanted).first<{days:number;first:string;last:string;job:string}>()
 if(found?.days)throw new MoveinError('IMPORT_HELD_WITH_OTHER_DETAILS',409,`${found.days} days from ${found.first} to ${found.last} are already held for this report with another time zone, currency or export type (import ${found.job}). Applying this file would keep them twice. Send the same details as that import, leave those days out, or undo it first.`)
 }
}

/** The connected reader and a CSV can both bring one Google day. The rows differ only in what each says about its source, so a reader counts one,
 * the one whose coverage Google stated. Other properties are other traffic and stay apart. */
export function oneCopy<T extends {day:string;report:string;dimensions:Record<string,string>}>(held:T[]):T[] {
 const kept=new Map<string,T>()
 for(const row of held){
  const {sourceTimeZone,sourceCoverage,currency,...own}=row.dimensions,key=canonicalJson([row.day,row.report,own]),other=kept.get(key)
  if(!other||other.dimensions.sourceCoverage==='unknown'&&sourceCoverage!=='unknown')kept.set(key,row)
 }
 return [...kept.values()]
}
