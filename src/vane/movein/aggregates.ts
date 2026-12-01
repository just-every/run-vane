import { canonicalJson, sha256 } from '../../modules/import-kit/src/provenance/identity.ts'
import type { SourceBundle, Json } from '../../modules/import-kit/src/types.ts'
import type { ImportSite, SitePolicy } from './types'
import { MoveinError } from './types'
import { normalizePlausibleHistory } from './plausible-history'
import { normalizePlausible } from './plausible-definitions'
import { normalizeMatomo } from './matomo'
import { normalizeGa4 } from './ga4'
import { normalizeFathom } from './fathom'
import { namespace } from './policy'
import type { AggregateRecord } from './aggregate-types'
import { carriedSkips, type HeldDay } from './overlap'

export function aggregateSource(document:unknown,site:ImportSite,policy:SitePolicy,skipped:HeldDay[]=[]) {
 let input:any=document
 if(typeof input==='string'){try{input=JSON.parse(input)}catch{return null}}
 const carry=input?.format==='vane-aggregate-preview/1'
 const parsed=carry?input.records:(normalizeFathom(input,policy)??normalizeGa4(input,site,policy)??normalizePlausibleHistory(input,site,policy)??normalizePlausible(input,site,policy)??normalizeMatomo(input,site,policy))
 if(parsed===null||parsed===undefined)return null
 if(!Array.isArray(parsed)||!parsed.length||parsed.length>(parsed.every((r:any)=>r?.provider==='ga4')?20000:500))throw new MoveinError('IMPORT_REQUIRES_1_TO_500_REPORT_ROWS')
 let records:AggregateRecord[]=parsed.map((r:any)=>{
  if(!r||!['matomo','plausible','ga4','fathom'].includes(r.provider)||!/^\d{4}-\d{2}-\d{2}$/.test(r.day)||!Number.isFinite(Date.parse(r.day))||new Date(r.day).toISOString().slice(0,10)!==r.day||!/^\w+\.\w+$/.test(r.report))throw new MoveinError('INVALID_AGGREGATE')
  // Re-run provider normalization on carries: the hidden form is untrusted too.
  if(!r.dimensions||!r.metrics||!Array.isArray(r.definitions))throw new MoveinError('INVALID_AGGREGATE')
  if(Object.values(r.dimensions).some(v=>typeof v!=='string'||v.length>200||/[<>@\u0000-\u001f]/.test(v)))throw new MoveinError('INVALID_AGGREGATE_DIMENSION')
  if(Object.values(r.metrics).some(v=>typeof v!=='number'||!Number.isFinite(v)))throw new MoveinError('INVALID_AGGREGATE_METRIC')
  // Every row is revalidated by the provider's allowlists, including a reviewed carry.
  const clean=r.provider==='fathom'?normalizeFathom({format:'vane-fathom-normalized/1',records:[r]},policy):r.provider==='ga4'?normalizeGa4({format:'vane-ga4-normalized/1',records:[r]},site,policy):r.provider==='plausible'?(normalizePlausibleHistory({format:'vane-plausible-history-normalized/1',records:[r]},site,policy)??normalizePlausible({format:'vane-plausible-normalized/1',records:[r]},site,policy)):normalizeMatomo({format:'vane-matomo-normalized/1',records:[r]},site,policy)
  if(!clean?.length)throw new MoveinError('INVALID_AGGREGATE')
  const value=clean[0]!
  // Currency describes the value of a Fathom event total, not a second event group.
  const group=value.report==='Fathom.events'?{event_name:value.dimensions.event_name}:value.dimensions
  return {...value,id:sha256(canonicalJson(['vane-report',site.id,value.provider,value.day,value.report,group]))}
 })
 if(records.some(r=>r.provider==='fathom')&&!records.every(r=>r.provider==='fathom'))throw new MoveinError('INVALID_AGGREGATE')
 const ids=new Set<string>();
 for(const record of records){
  if(ids.has(record.id))throw new MoveinError(record.provider==='fathom'&&record.dimensions.referrer
   ?'DUPLICATE_FATHOM_REFERRER_HOSTNAME':'DUPLICATE_AGGREGATE_ROW')
  ids.add(record.id);
 }
 // IMPORT-007: days another source holds are left out of this import; `candidates` are the days its caller asks the store about.
 const all=records,declared=carry?carriedSkips(input):[],held=new Set(skipped.map(s=>s.day))
 records=all.filter(r=>!held.has(r.day))
 if(!records.length)throw new MoveinError('EVERY_DAY_ALREADY_HELD',409)
 records.sort((a,b)=>a.id.localeCompare(b.id))
 const content=canonicalJson({records,policyHash:sha256(site.config_json),policyVersion:site.version}),artifactHash=sha256(content),name='normalized-'+records[0]!.provider+'-reports.json'
 const source:SourceBundle={artifacts:[{name,sha256:artifactHash,size:new TextEncoder().encode(content).length}],diagnostics:[],records:records.map((r,i)=>({namespace:namespace(site.id),kind:'aggregate',sourceId:r.id,payload:r as unknown as Json,payloadHash:sha256(canonicalJson(r)),artifactHash,location:{artifact:name,row:i+1}}))}
 // An aggregate is a report row, not a page load. Preview rows show the source measures separately.
 return {source,events:[],discarded:{},aggregates:records,candidates:{days:[...new Set([...all.map(r=>r.day),...declared])],provider:all[0]!.provider},skipped,carry:{format:'vane-aggregate-preview/1',records,skipped}}
}
