import { canonicalJson, sha256 } from '../../modules/import-kit/src/provenance/identity.ts'
import type { SourceBundle, Json } from '../../modules/import-kit/src/types.ts'
import type { ImportSite, SitePolicy } from './types'
import { MoveinError } from './types'
import { normalizePlausibleHistory } from './plausible-history'
import { readPlausibleAnswer, readPlausibleCsv } from './plausible-dated'
import { normalizePlausible, plausibleDefinitionNotes } from './plausible-definitions'
import { normalizeMatomo } from './matomo'
import { normalizeGa4 } from './ga4'
import { looksLikeGa4Csv, normalizeGa4Csv } from './ga4-csv'
import { fathomReportName, readFathomCsv, validateFathomRecord } from './fathom'
import { isFathomDashboardReport, normalizeFathom } from './fathom-dashboard'
import { namespace } from './policy'
import type { AggregateRecord } from './aggregate-types'
import { carriedSkips, type HeldDay } from './overlap'

const GA4_WRAP='This is a Google Analytics 4 CSV, which does not name its property. As a JSON document, send {"format":"vane-ga4-csv/1","property":"properties/123","time_zone":"Europe/Lisbon","currency":"EUR","csv":"…"} with the property ID, reporting time zone and currency from GA4 Admin > Property details.'

export function aggregateSource(document:unknown,site:ImportSite,policy:SitePolicy,skipped:HeldDay[]=[]) {
 let input:any=document
 let csv:AggregateRecord[]|null=null,dated:ReturnType<typeof readPlausibleCsv>=null
 if(typeof input==='string'){try{input=JSON.parse(input)}catch{// Plausible's headings are exact, and Fathom's reader refuses any other dated CSV.
  dated=readPlausibleCsv(input,policy,site.label_key);if(!dated)csv=readFathomCsv(input,policy);if(!csv&&!dated){if(looksLikeGa4Csv(input))throw new MoveinError('GA4_CSV_NEEDS_PROPERTY',400,GA4_WRAP);return null}}}
 const carry=input?.format==='vane-aggregate-preview/1'
 const ga4Csv=normalizeGa4Csv(input,policy,site.label_key)
 if(!csv&&!dated)dated=readPlausibleAnswer(input,policy,site.label_key)
 const parsed=csv??ga4Csv?.records??dated?.records??(carry?input.records:(normalizeFathom(input,policy)??normalizeGa4(input,site,policy)??normalizePlausibleHistory(input,site,policy)??normalizePlausible(input,site,policy)??normalizeMatomo(input,site,policy)))
 if(parsed===null||parsed===undefined)return null
 if(!Array.isArray(parsed)||!parsed.length||parsed.length>(parsed.every((r:any)=>['ga4','plausible'].includes(r?.provider))?20000:500))throw new MoveinError('IMPORT_REQUIRES_1_TO_500_REPORT_ROWS')
 let records:AggregateRecord[]=parsed.map((r:any)=>{
  if(!r||!['matomo','plausible','ga4','fathom'].includes(r.provider)||!/^\d{4}-\d{2}-\d{2}$/.test(r.day)||!Number.isFinite(Date.parse(r.day))||new Date(r.day).toISOString().slice(0,10)!==r.day||!/^\w+\.\w+$/.test(r.report))throw new MoveinError('INVALID_AGGREGATE')
  // Re-run provider normalization on carries: the hidden form is untrusted too.
  if(!r.dimensions||!r.metrics||!Array.isArray(r.definitions))throw new MoveinError('INVALID_AGGREGATE')
  if(Object.values(r.dimensions).some(v=>typeof v!=='string'||v.length>200||/[<>@\u0000-\u001f]/.test(v)))throw new MoveinError('INVALID_AGGREGATE_DIMENSION')
  if(Object.values(r.metrics).some(v=>typeof v!=='number'||!Number.isFinite(v)))throw new MoveinError('INVALID_AGGREGATE_METRIC')
  // Every row is revalidated by the provider's allowlists, including a reviewed carry.
  const clean=r.provider==='fathom'?(isFathomDashboardReport(r.report)?normalizeFathom({format:'vane-fathom-normalized/1',records:[r]},policy):[validateFathomRecord(r,policy)]):r.provider==='ga4'?normalizeGa4({format:'vane-ga4-normalized/1',records:[r]},site,policy):r.provider==='plausible'?(normalizePlausibleHistory({format:'vane-plausible-history-normalized/1',records:[r]},site,policy)??normalizePlausible({format:'vane-plausible-normalized/1',records:[r]},site,policy)):normalizeMatomo({format:'vane-matomo-normalized/1',records:[r]},site,policy)
  if(!clean?.length)throw new MoveinError('INVALID_AGGREGATE')
  const value=clean[0]!
  let { report, dimensions } = value
  if (value.provider === 'fathom' && isFathomDashboardReport(report)) {
   // The two upload forms share the same source groups. Currency describes an
   // event's value and cannot distinguish otherwise identical event groups.
   const { currency, domain, ...group } = dimensions
   dimensions = domain === undefined ? group : { ...group, hostname: domain }
   report = fathomReportName(Object.keys(dimensions), 'event_name' in dimensions)
  }
  return {...value,id:sha256(canonicalJson(['vane-report',site.id,value.provider,value.day,report,dimensions]))}
 })
 if (records.some(record => record.provider !== records[0]!.provider)) throw new MoveinError('MIXED_AGGREGATE_PROVIDERS')
 const ids=new Set(records.map(r=>r.id));if(ids.size!==records.length)throw new MoveinError('DUPLICATE_AGGREGATE_ROW')
 // IMPORT-007: days another source holds are left out of this import; `candidates` are the days its caller asks the store about.
 const all=records,declared=carry?carriedSkips(input):[],held=new Set(skipped.map(s=>s.day))
 records=all.filter(r=>!held.has(r.day))
 if(!records.length)throw new MoveinError('EVERY_DAY_ALREADY_HELD',409)
 records.sort((a,b)=>a.id.localeCompare(b.id))
 const content=canonicalJson({records,policyHash:sha256(site.config_json),policyVersion:site.version}),artifactHash=sha256(content),name='normalized-'+records[0]!.provider+'-reports.json'
 const source:SourceBundle={artifacts:[{name,sha256:artifactHash,size:new TextEncoder().encode(content).length}],diagnostics:[],records:records.map((r,i)=>({namespace:namespace(site.id),kind:'aggregate',sourceId:r.id,payload:r as unknown as Json,payloadHash:sha256(canonicalJson(r)),artifactHash,location:{artifact:name,row:i+1}}))}
 // An aggregate is a report row, not a page load. Preview rows show the source measures separately.
 return {source,events:[],discarded:ga4Csv?.notes??dated?.notes??plausibleDefinitionNotes(input)??{},aggregates:records,candidates:{days:[...new Set([...all.map(r=>r.day),...declared])],provider:all[0]!.provider},skipped,carry:{format:'vane-aggregate-preview/1',records,skipped}}
}
