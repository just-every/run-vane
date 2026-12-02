import { canonicalJson, sha256 } from '../../modules/import-kit/src/provenance/identity.ts'
import type { SourceBundle, Json } from '../../modules/import-kit/src/types.ts'
import type { ImportSite, SitePolicy } from './types'
import { MoveinError } from './types'
import { normalizePlausibleHistory } from './plausible-history'
import { normalizePlausible } from './plausible-definitions'
import { normalizeMatomo } from './matomo'
import { normalizeGa4 } from './ga4'
import { namespace } from './policy'
import type { AggregateRecord } from './aggregate-types'
import { carriedSkips, providers, type HeldDay } from './overlap'
import { SITE_EXPORT_MAX_ROWS, isPlausibleSiteReport, parsePlausibleSiteExport, readPlausibleSiteReceipt, siteExportHeld, siteExportReconciliation, validatePlausibleSiteRow } from './plausible-site-export'

export function aggregateSource(document:unknown,site:ImportSite,policy:SitePolicy,skipped:HeldDay[]=[]) {
 let input:any=document
 if(typeof input==='string'){try{input=JSON.parse(input)}catch{return null}}
 const carry=input?.format==='vane-aggregate-preview/1'
 const siteExport=input?.format==='vane-plausible-site-export/1'?parsePlausibleSiteExport(input.files,policy,site.origin,input.archiveName):null
 const sourceReceipt=siteExport?.receipt??(carry?input.siteExport:undefined)
 const parsed=siteExport?siteExport.records:carry?input.records:(normalizeGa4(input,site,policy)??normalizePlausibleHistory(input,site,policy)??normalizePlausible(input,site,policy)??normalizeMatomo(input,site,policy))
 if(parsed===null||parsed===undefined)return null
 if(siteExport&&!parsed.length){
  throw new MoveinError('NO_FULL_HISTORY_ROWS_CARRIED',400,siteExportReconciliation(siteExport.receipt))
 }
 const siteReports=Array.isArray(parsed)&&parsed.length>0&&parsed.every((r:any)=>r?.provider==='plausible'&&isPlausibleSiteReport(r.report))
 if(siteReports!==Boolean(sourceReceipt))throw new MoveinError('INVALID_FULL_HISTORY_RECEIPT')
 if(!Array.isArray(parsed)||!parsed.length||parsed.length>(siteReports?SITE_EXPORT_MAX_ROWS:parsed.every((r:any)=>r?.provider==='ga4')?20000:500))throw new MoveinError('IMPORT_REQUIRES_1_TO_500_REPORT_ROWS')
 let records:AggregateRecord[]=parsed.map((r:any)=>{
  if(!r||!['matomo','plausible','ga4'].includes(r.provider)||!/^\d{4}-\d{2}-\d{2}$/.test(r.day)||!Number.isFinite(Date.parse(r.day))||new Date(r.day).toISOString().slice(0,10)!==r.day||!/^\w+\.\w+$/.test(r.report))throw new MoveinError('INVALID_AGGREGATE')
  // Re-run provider normalization on carries: the hidden form is untrusted too.
  if(!r.dimensions||!r.metrics||!Array.isArray(r.definitions))throw new MoveinError('INVALID_AGGREGATE')
  if(!siteReports&&Object.values(r.dimensions).some(v=>typeof v!=='string'||v.length>200||/[<>@\u0000-\u001f]/.test(v)))throw new MoveinError('INVALID_AGGREGATE_DIMENSION')
  if(Object.values(r.metrics).some(v=>typeof v!=='number'||!Number.isFinite(v)))throw new MoveinError('INVALID_AGGREGATE_METRIC')
  // Every row is revalidated by the provider's allowlists, including a reviewed carry.
  const clean=siteReports?[validatePlausibleSiteRow(r,policy)]:r.provider==='ga4'?normalizeGa4({format:'vane-ga4-normalized/1',records:[r]},site,policy):r.provider==='plausible'?(normalizePlausibleHistory({format:'vane-plausible-history-normalized/1',records:[r]},site,policy)??normalizePlausible({format:'vane-plausible-normalized/1',records:[r]},site,policy)):normalizeMatomo({format:'vane-matomo-normalized/1',records:[r]},site,policy)
  if(!clean?.length)throw new MoveinError('INVALID_AGGREGATE')
  const value=clean[0]!
  const id=sha256(canonicalJson(['vane-report',site.id,value.provider,value.day,value.report,value.dimensions]))
  if(carry&&siteReports&&r.id!==id)throw new MoveinError('PLAUSIBLE_SITE_CARRY_MISMATCH')
  return {...value,id}
 })
 const ids=new Set(records.map(r=>r.id));if(ids.size!==records.length)throw new MoveinError('DUPLICATE_AGGREGATE_ROW')
 // IMPORT-007: days another source holds are left out of this import; `candidates` are the days its caller asks the store about.
 const all=records,declared=carry?carriedSkips(input,siteReports?SITE_EXPORT_MAX_ROWS*(providers.length-1):500):[],held=new Set(skipped.map(s=>s.day))
 records=all.filter(r=>!held.has(r.day))
 const original=sourceReceipt&&readPlausibleSiteReceipt(sourceReceipt,all)
 const siteReceipt=original&&(held.size?siteExportHeld(original,all.filter(r=>held.has(r.day))):original)
 const reviewedHeld: HeldDay[] | undefined = carry && siteReports
   ? declared.map((day,i) => ({day,provider:input.skipped[i].provider})) : undefined
 const reconciliation=siteReceipt?siteExportReconciliation(siteReceipt):undefined
 if(reconciliation&&new TextEncoder().encode(JSON.stringify(reconciliation)).length>1_500_000)
  throw new MoveinError('FULL_HISTORY_RECEIPT_TOO_LARGE',413)
 if(!records.length)throw new MoveinError('EVERY_DAY_ALREADY_HELD',409,reconciliation?{...reconciliation,skipped}:undefined)
 records.sort((a,b)=>a.id.localeCompare(b.id))
 const content=canonicalJson({records,...(siteReceipt?{siteExport:siteReceipt}:{}),...(siteReceipt&&skipped.length?{heldDays:skipped}:{}),policyHash:sha256(site.config_json),policyVersion:site.version}),artifactHash=sha256(content),name='normalized-'+records[0]!.provider+'-reports.json'
 if(siteReceipt&&new TextEncoder().encode(content).length>8_000_000)
  throw new MoveinError('FULL_HISTORY_REVIEW_TOO_LARGE',413)
 const source:SourceBundle={artifacts:[{name,sha256:artifactHash,size:new TextEncoder().encode(content).length}],diagnostics:[],records:records.map((r,i)=>({namespace:namespace(site.id),kind:'aggregate',sourceId:r.id,payload:r as unknown as Json,payloadHash:sha256(canonicalJson(r)),artifactHash,location:{artifact:name,row:i+1}}))}
 // An aggregate is a report row, not a page load. Preview rows show the source measures separately.
 return {source,events:[],discarded:{},aggregates:records,candidates:{days:[...new Set([...all.map(r=>r.day),...declared])],provider:all[0]!.provider},skipped,reviewedHeld,reconciliation,carry:{format:'vane-aggregate-preview/1',records,skipped,...(siteReceipt?{siteExport:siteReceipt}:{})}}
}
