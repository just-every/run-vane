import { insist, rows, site, sites, type Env, type Site } from './core'
import { createInsightsService, type ValidateFilters } from './reports'
import { campaignNote, type CampaignReport } from './report-comparisons'
import type { NotMeasured } from './measured'
import { clock } from './clock'
import { removedTags } from './exclusions'
import { localMidnight, PERIODS } from './periods'
import { periodNotes } from './period-notes'
import { FILTER_OPS } from './segments'
import { goalHistory, goalRule, ruleRevisions } from './goal-outcome'
import { EVENT_LIMITS, RATE_LIMITS } from './api-keys'
// API-001: the Stats API answers from the same report service as the dashboard, so its figures are the dashboard's.
// A range is the site's local dates; `to` is exclusive in /api/v1/stats as on the dashboard, and inclusive in the
// Plausible-compatible date_range, as Plausible's is.
export const BREAKDOWNS:Record<string,string>={channel:'channels',source:'sourceVisits',referrer:'referrers',utm_source:'utmSources',utm_medium:'utmMediums',utm_campaign:'utmCampaigns',utm_term:'utmTerms',utm_content:'utmContents',device:'devices',browser:'browsers',os:'systems',screen:'screens',page:'topPages',entry_page:'entryPages',exit_page:'exitPages',hostname:'hostnames',country:'countries',region:'regions',city:'cities',metro:'metros'}
export const METRICS:Record<string,string>={visitors:'visitors',visits:'visits',pageviews:'pageviews',bounce_rate:'bounceRate',visit_duration:'averageDuration',views_per_visit:'pagesPerVisit',conversion_rate:'conversionRate'}
const PREVIOUS:Record<string,string>={visitors:'previousVisitors',visits:'previousVisits',pageviews:'previousPageviews',bounce_rate:'previousBounceRate'}
export interface StatsQuery { from?:string|null; to?:string|null; period?:string|null; compare?:string|null; compareFrom?:string|null; compareTo?:string|null; filters:string[]; segment?:string|null; searchQuery?:string|null; searchProvider?:string|null; imported?:string|null }
export async function report(env:Env,value:Site,query:StatsQuery,comparisonTable?:string,validateFilters?:ValidateFilters) {
 return createInsightsService(env,value,clock(),{from:query.from??null,to:query.to??null,period:query.period??null,compare:query.compare??null,compareFrom:query.compareFrom??null,compareTo:query.compareTo??null,filters:query.filters,segment:query.segment??null,searchQuery:query.searchQuery??null,searchProvider:query.searchProvider??null,imported:query.imported??null}).list(comparisonTable,validateFilters) as Promise<any>
}
// A breakdown row's label and its figures, in the shape the dashboard table shows them.
// A US metro row's value is its code, which filters match, beside metro_code and metro_name (null when unnamed).
function breakdown(report:any,table:string,metrics:string[],hosts:boolean) {
 let rows:any[]=report[table]
 // Pages counts accepted loads, including untimed history. Do not join a
 // path total to each hostname when the detail table splits that path.
 if(table==='topPages'&&!hosts&&metrics.includes('pageviews')){
  const details=new Map(rows.map(row=>[row.path,row]))
  rows=report.pages.map(({label,count,previous}:{label:string,count:number,previous:number})=>{
   const detail=details.get(label)
   return {...detail,path:label,pageviews:count,compared:{...detail?.compared,pageviews:previous}}
  })
 }
 return rows.map(({label,path,key,compared,scrollSamples,...row})=>{
  const previousMetrics=Object.fromEntries(metrics.map(metric=>{
   const field=METRICS[metric]!
   const count=field==='visitors'||field==='visits'||field==='pageviews'
   return [metric,compared?.[field]??(count&&Object.hasOwn(row,field)?0:null)]
  }))
  // A figure that was asked for and is not in this row is unknown, so the row says null instead of leaving it out.
  for(const metric of metrics)if(!Object.hasOwn(row,METRICS[metric]!))row[METRICS[metric]!]=null
  // Preserve the dashboard's visitor comparison for multi-metric clients.
  const previous=metrics.length===1?previousMetrics[metrics[0]!]:row.previous??null
  return {value:row.metro_code??label??path??key,...row,previous,previousMetrics}
 })
}
// The tables count different things: a browser row counts page loads, not visits. Name what was asked for and no row has.
const lacking=(rows:any[],metrics:string[],dimension:string)=>rows.length?metrics.filter(metric=>!rows.some(row=>Object.hasOwn(row,METRICS[metric]!)))
 .map(metric=>({metric,reason:`Vane does not break ${metric} down by ${dimension}, so it is null in every row. Ask without a dimension for the total.`})):[]
// Use the report's parsed filters (including saved segments) and primary site dates.
// A second filter can hide every conversion, so validate names independently of the kept visits.
const requireExactGoals=(env:Env,value:Site):ValidateFilters=>async(filters,from,to,timeZone)=>{
 const names=filters.filter(f=>f.dimension==='goal'&&f.op==='is').map(f=>f.value)
 if(!names.length)return
 const start=localMidnight(from,timeZone),end=localMidnight(to,timeZone)
 const history=await goalHistory(env,value)
 const missing=names.filter(name=>{
  const current=goalRule(value.config,name),revisions=ruleRevisions(history,name,current)
  // A moved site can have a current rule without any dated approvals.
  if(revisions===null)return current===null
  return !revisions.some(r=>r.since<end&&(r.until===null||r.until>start))
 })
 if(!missing.length)return
 // A site transfer carries native events but leaves the approvals behind. Only a
 // retained goal on this site in this range is evidence, never a pageview or an import.
 const observed=await rows<{kind:string}>(env,`SELECT DISTINCT kind FROM vane_analytics_cells
  WHERE site_id=? AND day>=? AND day<? AND n>0 AND kind!='pageview'
    AND kind IN (SELECT value FROM json_each(?))`,value.id,from,to,JSON.stringify(missing))
 insist(missing.every(name=>observed.some(row=>row.kind===name)),'goal_not_configured','An exact goal filter is unavailable for this site and date range. Check the goal name and case.')
}

// What a report mail says beside its figures: time that was not measured, time that looks as if it was not, and one visitor who
// made much of a day. A caller sees no chart, so a figure that may be too low says so in the answer that carries it.
// Without a comparison in the answer nothing is said of the period before.
const figureNotes=async(env:Env,value:Site,r:any,compared=true)=>{
 const {known,looks,looksBefore,busy}=await periodNotes(env,value,compared?r:{...r,previousFrom:r.from,previousTo:r.from,previousTrackingOutages:[]},clock(),name=>name)
 return {now:[...known,...looks,...busy],before:looksBefore}
}
export async function statsV1(env:Env,url:URL,{notes=false}={}) {
 const value=await site(env,url.searchParams.get('site_id')??'');
 const query:StatsQuery={from:url.searchParams.get('from'),to:url.searchParams.get('to'),period:url.searchParams.get('period'),compare:url.searchParams.get('compare'),compareFrom:url.searchParams.get('compare_from'),compareTo:url.searchParams.get('compare_to'),filters:url.searchParams.getAll('filter'),segment:url.searchParams.get('segment'),searchQuery:url.searchParams.get('search_query'),searchProvider:url.searchParams.get('search_provider'),imported:url.searchParams.get('imported')};
 insist(!query.imported||['on','off'].includes(query.imported),'imported','Use imported=on or imported=off.');
 const metrics=[...new Set((url.searchParams.get('metrics')||'visitors,visits,pageviews,bounce_rate').split(','))];
 insist(metrics.every(m=>Object.hasOwn(METRICS,m)),'metrics',`Ask for metrics among ${Object.keys(METRICS).join(', ')}.`);
 const dimension=url.searchParams.get('dimension');insist(!dimension||Object.hasOwn(BREAKDOWNS,dimension),'dimension',`Break down by one of ${Object.keys(BREAKDOWNS).join(', ')}.`);
 const table=dimension?BREAKDOWNS[dimension]:undefined
 const r=await report(env,value,query,table,requireExactGoals(env,value))
 const rowsOf=table?breakdown(r,table,metrics,Boolean(value.config.origins?.length)):[]
 const lacks=table?lacking(r[table],metrics,dimension!):[]
 const carries=(field:string)=>rowsOf.some(row=>Object.hasOwn(row,field))
 const gaps=(why:NotMeasured,rows=true)=>{
  const {conversions,revenue,visit_duration}=why,shown={...(visit_duration&&rows&&metrics.includes('visit_duration')?{visit_duration}:{}),...(conversions&&(metrics.includes('conversion_rate')||rows&&carries('conversions'))?{conversions}:{}),...(revenue&&rows&&carries('revenue')?{revenue}:{})}
  return Object.keys(shown).length?{not_measured:shown}:{}
 }
 // A visit without this tag has no row. Say how many, so the rows and the total agree.
 const tagged=dimension?.startsWith('utm_')?{
  untagged:{visits:Number(r.visits)-rowsOf.reduce((n,row)=>n+Number(row.visits??0),0)},
  removed_tags:await removedTags(env,value.id,dimension,r.from,r.to),
 }:{}
 const evidence:CampaignReport['campaignEvidence']|undefined=dimension==='utm_campaign'?r.campaignEvidence:undefined
 const earlierCampaigns=evidence?{
  requested:Boolean(query.compare),visit_evidence:evidence.compared,
  untagged:{visits:r.campaignComparison.find((row:{campaign:string|null})=>row.campaign===null)?.previousVisits??0},
 }:{}
 const said=notes?await figureNotes(env,value,r):{now:[],before:[]}
 if(notes&&evidence){
  const selected=campaignNote(evidence.selected,'selected'),compared=campaignNote(evidence.compared,'compared')
  if(selected)said.now.push(selected)
  if(compared)said.before.push(compared)
 }
 return {site_id:value.id,from:r.from,to:r.to,time_zone:r.timeZone,...(said.now.length?{notes:said.now}:{}),compare:{mode:r.compare,from:r.previousFrom,to:r.previousTo,...earlierCampaigns,...(said.before.length?{notes:said.before}:{}),...gaps(r.previousNotMeasured,false)},filters:r.filterParams,segment:r.segment,search_query:r.searchQuery,search_provider:r.searchProvider,
  results:Object.fromEntries(metrics.map(m=>[m,r[METRICS[m]!]??null])),previous:Object.fromEntries(metrics.filter(m=>PREVIOUS[m]).map(m=>[m,r[PREVIOUS[m]!]])),
  imported:!r.importedOff,transport:r.transport,
  ...gaps(r.notMeasured),...(table?{dimension,breakdown:rowsOf,...(lacks.length?{unavailable:lacks}:{})}:{}),...tagged,
  ...(evidence?{visit_evidence:evidence.selected}:{})};
}
// Plausible Stats API v2 compatibility: POST /api/v2/query with site_id (the site's ID or its hostname), metrics,
// date_range, dimensions (at most one), filters ([op, dimension, [value]]) and include.comparisons.
const PLAUSIBLE_DIMENSIONS:Record<string,string>={'visit:channel':'channel','visit:source':'source','visit:referrer':'referrer','visit:utm_source':'utm_source','visit:utm_medium':'utm_medium','visit:utm_campaign':'utm_campaign','visit:utm_term':'utm_term','visit:utm_content':'utm_content','visit:device':'device','visit:browser':'browser','visit:os':'os','visit:screen':'screen','event:page':'page','visit:entry_page':'entry_page','visit:exit_page':'exit_page','event:hostname':'hostname','visit:country_name':'country','visit:region_name':'region','visit:city_name':'city'}
const PLAUSIBLE_FILTERS:Record<string,string>={'visit:channel':'channel','visit:source':'source','visit:referrer':'referrer','visit:utm_source':'utm_source','visit:utm_medium':'utm_medium','visit:utm_campaign':'utm_campaign','visit:utm_term':'utm_term','visit:utm_content':'utm_content','visit:device':'device','visit:browser':'browser','visit:os':'os','visit:screen':'screen','event:page':'page','visit:entry_page':'entry','event:hostname':'hostname','event:goal':'goal','visit:country_name':'country','visit:region_name':'region','visit:city_name':'city'}
const PLAUSIBLE_OPS:Record<string,keyof typeof FILTER_OPS>={is:'is',is_not:'is_not',contains:'contains',contains_not:'not_contains',matches:'matches'}
const PLAUSIBLE_RANGES:Record<string,string>={day:'today','7d':'7d','30d':'30d','month':'month','year':'year','12mo':'12mo','all':'all'}
const DAY=86400000,next=(d:string)=>new Date(Date.parse(d)+DAY).toISOString().slice(0,10),before=(d:string)=>new Date(Date.parse(d)-DAY).toISOString().slice(0,10)
export async function plausibleQuery(env:Env,body:any,canRead:(siteId:string)=>void) {
 insist(body&&typeof body==='object','query','Send a JSON query.');
 const all=await sites(env),value=all.find(s=>s.id===body.site_id||new URL(s.origin).hostname===body.site_id);
 // A key learns nothing about sites it does not cover, not even whether they exist.
 canRead(value?.id??'');insist(value,'site_missing','Site not found.',404);
 const metrics:string[]=Array.isArray(body.metrics)?body.metrics.map(String):[];insist(metrics.length>0&&metrics.every(m=>Object.hasOwn(METRICS,m)),'metrics',`Ask for metrics among ${Object.keys(METRICS).join(', ')}.`);
 const dimensions:string[]=Array.isArray(body.dimensions)?body.dimensions.map(String):[];insist(dimensions.length<=1&&dimensions.every(d=>Object.hasOwn(PLAUSIBLE_DIMENSIONS,d)),'dimensions',`Use at most one dimension among ${Object.keys(PLAUSIBLE_DIMENSIONS).join(', ')}.`);
 const range=body.date_range,query:StatsQuery={filters:[]};
 if(Array.isArray(range)){insist(range.length===2&&range.every((d:unknown)=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)),'date_range','A date_range is [first day, last day], both included.');query.from=range[0];query.to=next(range[1])}
 else{insist(Object.hasOwn(PLAUSIBLE_RANGES,String(range)),'date_range',`Use a date_range among ${Object.keys(PLAUSIBLE_RANGES).join(', ')} or [first day, last day].`);query.period=PLAUSIBLE_RANGES[String(range)]!;insist(Object.hasOwn(PERIODS,query.period),'date_range','Unknown range.')}
 const {filters=[]}=body;
 insist(Array.isArray(filters),'filters','Send filters as an array.');
 for(const filter of filters){
  insist(Array.isArray(filter)&&filter.length===3,'filters','Each filter is [operator, dimension, [one value]].');
  const [op,dimension,values]=filter;
  insist(typeof op==='string'&&Object.hasOwn(PLAUSIBLE_OPS,op)&&typeof dimension==='string'&&Object.hasOwn(PLAUSIBLE_FILTERS,dimension),'filters','Use is, is_not, contains, contains_not or matches with a supported filter dimension.');
  insist(Array.isArray(values)&&values.length===1&&typeof values[0]==='string'&&values[0].trim().length>0,'filters','Each filter value list must contain one non-empty string.');
  query.filters.push(`${PLAUSIBLE_FILTERS[dimension]}:${PLAUSIBLE_OPS[op]}:${values[0]}`);
 }
 insist(body.include?.imports===undefined||typeof body.include.imports==='boolean','imports','include.imports is true or false.');if(body.include?.imports===false)query.imported='off';
 const comparisons=body.include?.comparisons;
 if(comparisons!==undefined){
  const mode=comparisons?.mode;
  insist(mode==='previous_period'||mode==='year_over_year','comparisons','Compare with previous_period or year_over_year.');
  query.compare=mode==='previous_period'?'previous':'year';
 }
 const dimension=dimensions[0]?PLAUSIBLE_DIMENSIONS[dimensions[0]]!:null;
 const table=dimension?BREAKDOWNS[dimension]!:null;
 const comparisonTable=query.compare&&(table==='sourceVisits'||table==='utmCampaigns')?table:undefined;
 const r=await report(env,value,query,comparisonTable);
 const figures=(source:any)=>metrics.map(m=>source[METRICS[m]!]??null);
 const emptyCounts={visitors:0,visits:0,pageviews:0};
 // V2 lists current rows only, even when V1 shows pages or campaigns that went quiet.
 const results=table?(r[table] as any[]).filter(row=>table==='utmCampaigns'?row.visits:table!=='topPages'||row.pageviews).map(row=>{
  const dimensions=[row.label??row.path];
  return {dimensions,metrics:figures(row),...(comparisonTable?{
   comparison:{dimensions,metrics:figures(row.compared??emptyCounts)},
  }:{})};
 }):[{dimensions:[],metrics:figures(r),...(query.compare?{comparison:{dimensions:[],metrics:metrics.map(m=>PREVIOUS[m]?r[PREVIOUS[m]!]:null)}}:{})}];
 // Plausible's own field for why a metric is null.
 const warnings=Object.fromEntries([...(table?lacking(r[table],metrics,dimension!):[]).map(({metric,reason})=>[metric,{code:'not_available',warning:reason}]),
  ...(metrics.includes('conversion_rate')&&r.notMeasured.conversions?[['conversion_rate',{code:'not_measured',warning:r.notMeasured.conversions}]]:[]),
  ...(metrics.includes('visit_duration')&&r.notMeasured.visit_duration?[['visit_duration',{code:'not_measured',warning:r.notMeasured.visit_duration}]]:[])]);
 const said=await figureNotes(env,value,r,Boolean(query.compare)),notes=[...said.now,...said.before]
 return {results,meta:{time_zone:r.timeZone,imports_included:!r.importedOff,transport:r.transport,...(notes.length?{notes}:{}),...(Object.keys(warnings).length?{metric_warnings:warnings}:{})},query:{site_id:body.site_id,metrics,date_range:[r.from,before(r.to)],dimensions,filters}};
}
// The two Stats tools and the HTTP description give the same check before anyone adds visit counts.
export const CAMPAIGN_VISITS = 'For ordinary utm_campaign reads, request visits. Omitting compare gives the previous period with compare.requested false. '
 + 'Check visit_evidence and compare.visit_evidence. "observed" means at least one native visit matched. '
 + '"no_matches" means the site recorded visits but none matched the filters. '
 + '"no_visits" means no native visit was recorded in that window. Withhold the comparison even if the count reads 0. No value proves full coverage. '
 + 'When compare.visit_evidence is "observed", sum previousMetrics.visits for every label, including earlier-only campaigns, and compare.untagged.visits to check previous.visits.'
export function openApi(origin:string) {
 const limits=`Per key: ${RATE_LIMITS.burst.requests} requests per ${RATE_LIMITS.burst.seconds}-second window and ${RATE_LIMITS.hourly.requests} per clock hour (UTC); over either, 429 with Retry-After.`;
 const err={description:'Refused, with {error, message}.'};
 return {openapi:'3.1.0',info:{title:'Vane Stats and Sites API',version:'1',description:`Read-only statistics with a site-scoped Stats API key, and site provisioning with an owner's provisioning key, both sent as Authorization: Bearer. ${limits}`},servers:[{url:origin}],
  'x-rate-limits':RATE_LIMITS,'x-event-limits':EVENT_LIMITS,components:{securitySchemes:{key:{type:'http',scheme:'bearer'}}},security:[{key:[]}],
  paths:{
   '/api/v1/stats':{get:{summary:'Totals, an optional breakdown and the compared period, as the dashboard shows them',parameters:[
    {name:'site_id',in:'query',required:true,schema:{type:'string'}},{name:'metrics',in:'query',schema:{type:'string',description:`Comma-separated: ${Object.keys(METRICS).join(', ')}`}},
    {name:'search_query',in:'query',schema:{type:'string',description:'A fetched source query label; selects native organic landing visits, not individual searchers'}},{name:'search_provider',in:'query',schema:{type:'string',enum:['google','bing']}},
    {name:'dimension',in:'query',schema:{type:'string',enum:Object.keys(BREAKDOWNS)}},{name:'period',in:'query',schema:{type:'string',enum:Object.keys(PERIODS)}},
    {name:'from',in:'query',schema:{type:'string',format:'date'}},{name:'to',in:'query',schema:{type:'string',format:'date',description:'Exclusive, in the site time zone'}},
    {name:'compare',in:'query',schema:{type:'string',enum:['previous','year','custom'],default:'previous'}},{name:'compare_from',in:'query',schema:{type:'string',format:'date'}},{name:'compare_to',in:'query',schema:{type:'string',format:'date'}},
    {name:'filter',in:'query',schema:{type:'array',items:{type:'string',description:`dimension:op:value, op among ${Object.keys(FILTER_OPS).join(', ')}. goal:is:name is case-sensitive. An unavailable exact goal returns 400 goal_not_configured without counts.`}},style:'form',explode:true},{name:'segment',in:'query',schema:{type:'string',description:'A saved segment ID'}},{name:'imported',in:'query',schema:{type:'string',enum:['on','off'],description:'off leaves imported history out of every figure'}}],
    responses:{'200':{description:'Statistics. Each breakdown row has previousMetrics keyed by requested metric. Traffic totals and supported visit counts stay numeric even in a window without observations. Unavailable figures can be null. Conversions are null while the site has no goal, and revenue is null while no event sends an amount: not_measured says why, here and in compare. visit_duration is the average over the visits whose end is known. A visit of one page load without an engagement signal (a bounce) has none, so it is left out, and the figure is null when every visit bounced. unavailable names each requested metric this dimension has no rows for. For one metric, previous is its compared value. For multiple metrics, previous retains the dashboard visitor count. notes, here and in compare, says in sentences why figures may be too low or misleading: a tracking outage on record, a day on which the site began or stopped asking for consent, maintenance hours, hours in which the site, a hostname or a page sent nothing though visitors usually arrive, a first day that is only part of a day, or one visitor who made much of a day. It is absent when nothing is known. Pages include paths seen only in the compared period. '+CAMPAIGN_VISITS+' With a UTM dimension, untagged.visits counts visits without that tag, so the rows and untagged add up to the visits. removed_tags.page_loads counts page loads across the site whose tag looked personal and was removed, or null when none was counted. Counts reflect observed activity only.'},'400':err,'401':err,'403':err,'429':err}}},
   '/api/v2/query':{post:{summary:'Plausible Stats API v2-compatible query',requestBody:{content:{'application/json':{schema:{type:'object',required:['site_id','metrics','date_range'],properties:{site_id:{type:'string'},metrics:{type:'array',items:{type:'string',enum:Object.keys(METRICS)}},date_range:{oneOf:[{type:'string',enum:Object.keys(PLAUSIBLE_RANGES)},{type:'array',items:{type:'string',format:'date'},description:'First and last day, both included'}]},dimensions:{type:'array',maxItems:1,items:{type:'string',enum:Object.keys(PLAUSIBLE_DIMENSIONS)}},filters:{type:'array'},include:{type:'object',properties:{comparisons:{type:'object',required:['mode'],properties:{mode:{type:'string',enum:['previous_period','year_over_year']}}},imports:{type:'boolean',description:'false leaves imported history out of every figure'}}}}}}}},responses:{'200':{description:'Results. Source and UTM campaign rows include the compared metrics when requested. A metric that is null throughout has its reason in meta.metric_warnings. meta.notes says why figures may be too low, as notes does in /api/v1/stats.'},'400':err,'401':err,'403':err,'429':err}}},
   '/api/v1/events':{post:{summary:`Server-side and mobile pageviews and custom events with a site's events token: one event, or {events:[...]} with up to 100, each with the script's fields, type pageview or event, and the visitor's client_ip and user_agent (used in memory only, never stored). An Idempotency-Key header makes a repeat within 24 hours answer the first results again. Per token: ${EVENT_LIMITS.burst.requests} requests per ${EVENT_LIMITS.burst.seconds} seconds and ${EVENT_LIMITS.events.events} events per clock hour (UTC); over either, 429 with Retry-After.`,parameters:[{name:'Idempotency-Key',in:'header',schema:{type:'string',maxLength:200}}],responses:{'200':{description:'Per-event results'},'400':err,'401':err,'403':err,'409':err,'413':err,'429':err}}},
   '/api/v1/mcp':{post:{summary:'Model Context Protocol (Streamable HTTP, one JSON-RPC message per request, JSON answers) with a Stats API key: list_sites and query_stats read; write tools need an agent grant',responses:{'200':{description:'JSON-RPC response'},'202':{description:'Notification accepted'},'401':err,'429':err}}},
   '/api/v1/export-schema.json':{get:{summary:'The scheduled warehouse export’s published schema (no key needed)',security:[],responses:{'200':{description:'Schema'}}}},
   '/api/v1/sites':{post:{summary:'Create a site (provisioning key)',responses:{'201':{description:'Created'},'400':err,'401':err,'403':err,'429':err}}},
   '/api/v1/sites/{site_id}/goals':{post:{summary:'Add a page goal to a site (provisioning key)',responses:{'201':{description:'Created'},'400':err,'401':err,'403':err,'429':err}}},
   '/api/v1/sites/{site_id}/shared-links':{post:{summary:'Create a read-only shared link (provisioning key); its URL is returned once',responses:{'201':{description:'Created'},'400':err,'401':err,'403':err,'429':err}}},
  }};
}
