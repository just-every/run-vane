import type { ImportSite, MoveinEnvironment } from './types'
import { MoveinError } from './types'
import { isWithheld, withheldMark } from './withheld'
import { canonicalJson } from '../../modules/import-kit/src/provenance/identity.ts'
import { jsonChunks } from '../../modules/import-kit/src/d1/sets.ts'
import type { AggregateRecord } from './aggregate-types'
import { PROVIDERS } from './imported-totals'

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

/** Name the service that holds the days, so the owner's choice between the two can be made. */
export function everyDayHeld(skipped:HeldDay[]) {
 const days=skipped.map(s=>s.day).sort()
 return new MoveinError('EVERY_DAY_ALREADY_HELD',409,`Every day of this file, ${days[0]} to ${days.at(-1)}, is already held from ${[...new Set(skipped.map(s=>PROVIDERS[s.provider]??s.provider))].join(' and ')}. Reports show one earlier service a day, so nothing counts twice.`)
}

// D1 refuses one bound value over 2 MB.
const VALUE_BYTES=1_000_000

/** Google revises its newest days for a day or two, and Plausible counts the day of an export on, so a later export can restate a held row. Say which days, before review. */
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

const SOURCE_DETAILS=new Set(['date','sourceProperty','sourceTimeZone','sourceCoverage','currency'])

/** Whether a label is kept depends on the site's settings and on the reader, so one source row can come back under its
 * withheld mark, or without it, and would stand beside itself. A kept label is compared by the mark it would have had. */
export async function refuseRelabelled(env:MoveinEnvironment,site:ImportSite,aggregates:AggregateRecord[]) {
 const labels=(d:Record<string,string>)=>Object.entries(d).filter(([name])=>!SOURCE_DETAILS.has(name)),marked=(d:Record<string,string>)=>labels(d).some(([,label])=>isWithheld(label))
 const plain=(d:Record<string,string>)=>canonicalJson(Object.fromEntries(labels(d)))
 const same=(day:string,report:string,d:Record<string,string>)=>canonicalJson([day,report,d.sourceProperty??'',Object.fromEntries(labels(d).map(([name,label])=>[name,isWithheld(label)?label:withheldMark(site.label_key,day,name,label)]))])
 const provider=aggregates[0]?.provider,rows=aggregates.filter(r=>labels(r.dimensions).length)
 if(!rows.length)return
 const {results}=await env.DB.prepare(`SELECT day,report,dimensions_json,import_job AS job FROM vane_import_reports WHERE site_id=?1 AND provider=?5 AND day IN (SELECT value FROM json_each(?2)) AND report IN (SELECT value FROM json_each(?3))
  AND (dimensions_json LIKE '%"(withheld %' OR day IN (SELECT value FROM json_each(?4)))`).bind(site.id,...[rows,rows.map(r=>({day:r.report})),rows.filter(r=>marked(r.dimensions))].map(list=>JSON.stringify([...new Set(list.map(r=>r.day))])),provider).all<{day:string;report:string;dimensions_json:string;job:string}>()
 if(!results.length)return
 const held=new Map(results.map(r=>{const d=JSON.parse(r.dimensions_json) as Record<string,string>;return [same(r.day,r.report,d),{text:plain(d),job:r.job}]})),days=new Set(results.map(r=>r.day))
 const twice=rows.filter(r=>{const other=days.has(r.day)?held.get(same(r.day,r.report,r.dimensions)):undefined;return other&&other.text!==plain(r.dimensions)})
 if(!twice.length)return
 const on=[...new Set(twice.map(r=>r.day))].sort(),jobs=[...new Set(twice.map(r=>held.get(same(r.day,r.report,r.dimensions))!.job))]
 throw new MoveinError('IMPORT_LABELS_CHANGED',409,`${twice.length} rows are already held, on ${on.length} days from ${on[0]} to ${on.at(-1)}, with a label withheld in one copy and kept in the other (import ${jobs.slice(0,3).join(', ')}). Applying this file would count them twice.`)
}

/** The connected reader and a CSV can both bring one Google day. The rows differ only in what each says about its source, so a reader counts one,
 * the one whose coverage Google stated, with any measure only the other copy brought. Other properties are other traffic and stay apart. */
export function oneCopy<T extends {day:string;report:string;dimensions:Record<string,string>;metrics_json:string}>(held:T[]):T[] {
 const kept=new Map<string,T>()
 for(const row of held){
  const {sourceTimeZone,sourceCoverage,currency,...own}=row.dimensions,key=canonicalJson([row.day,row.report,own]),other=kept.get(key)
  const [first,second]=other?.dimensions.sourceCoverage==='unknown'&&sourceCoverage!=='unknown'?[row,other]:[other??row,row]
  // A day in another time zone, or money in another currency, is not the same measure.
  const alike=first.dimensions.sourceTimeZone===second.dimensions.sourceTimeZone&&first.dimensions.currency===second.dimensions.currency
  kept.set(key,first===second||!alike?first:{...first,metrics_json:JSON.stringify({...JSON.parse(second.metrics_json),...JSON.parse(first.metrics_json)})})
 }
 return [...kept.values()]
}
