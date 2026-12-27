import { automaticEventCounts, automaticEventReport } from './auto-events'
import { analyticsCellsSource, analyticsUniques, analyticsConverters, analyticsDeviceDimension, analyticsTransport, analyticsReportSeries } from './analytics'
import { dimensionSql } from './analytics/schema'
import { transportCoverage } from './proxy/coverage'
import { importedRanges } from './movein/ranges'
import { consentedReport } from './consented'
import { visitorKey } from './visitor-key'
import { visibleImports } from './movein/cutover'
import { queryPaths as bingQueryPaths } from './bing'
import { queryPaths as googleQueryPaths } from './search-console'
import { aggregateCsvRow, importedReports } from './movein/aggregate-reports'
import { day, insist, rows, type Env, type Site } from './core'
import { campaignComparison, campaignRule, comparedCampaigns, comparedPages, withPrevious, type VisitEvidence } from './report-comparisons'
import { eventsByDay } from './raw/by-day'
import { goalHistory, goalRule, ruleRevisions } from './goal-outcome'
import { clock } from './clock'
import { ENTRY_DIMENSIONS, entryMetrics, pageGroups, visitMetrics } from './visits'
import { searchMetrics } from './search'
import { sourceNameSql } from './sources'
import { sourceCounts } from './analytics/source-counts'
import { filtered, hostFilter } from './hosts'
import { dimensionOf, encodeFilter, filterText, parseFilters, segment, keptVisits, segmentStart, type Filter } from './segments'
import { chartCut, chartDayStart, localMidnight, PERIODS, presetRange, reportComparison, runningCut, upTo, type Period, type Interval } from './periods'
import { METRICS, timeSeries, type Metric } from './series'
import { trackingOutagesFor } from './tracking-outages'
import { journeyHostname, journeys, type JourneyMode } from './journeys'
import { funnelReport } from './funnels'
import { perfReport } from './performance'
import { customReport } from './custom-reports'
import { ECOMMERCE, ECOMMERCE_FUNNEL, checkoutReport, checkoutVisitRange, productReport } from './ecommerce'
import { visitTimeout } from './definitions'
import { annotationsFor } from './annotations'
import { movers, variation, type Explanation } from './explain'
import { convertedSql, revenueTotals } from './revenue'
import { notMeasured, untimedVisits, withUnknowns, type NotMeasured } from './measured'
import { experimentReport } from './experiment-stats'
import { minorDigits } from './ecommerce'
import { locationMetrics, metroPlaces, type LocationLevel } from './locations'
import { metroNaming } from './metro-names'
const occurrenceColumns=(path:string)=>`site_id,day,kind,${path},source,campaign,consent,sample_rate,import_job`
const columns='id,'+occurrenceColumns('path')
export type ValidateFilters = (filters:Filter[],from:string,to:string,timeZone:string)=>Promise<void>
// Adapted from Mango insights/service.ts 7f27217b8ce03aeac9cf4eb3fa0c8eb7ebc28d3f:
// repository facts remain separate from their interpretation and time window.
export function createInsightsService(env:Env,value:Site,now=clock(),range?:{from:string|null,to:string|null,journey?:string|null,journeyHost?:string|null,journeyMode?:string|null,period?:string|null,compare?:string|null,compareFrom?:string|null,compareTo?:string|null,weekdays?:string|null,interval?:string|null,metric?:string|null,group?:string|null,goal?:string|null,host?:string|null,hostOp?:string|null,filters?:string[],segment?:string|null,searchQuery?:string|null,searchProvider?:string|null,imported?:string|null,dashboardPages?:boolean},members?:string[]) {
 // DASH-010: a report covers one site or a roll-up's member sites, bound as a JSON array of site IDs.
 const scope=JSON.stringify(members??[value.id]);
 const hostname=journeyHostname(range?.journeyHost)
 insist(!hostname||range?.journey,'journey','Choose a page path for the journey hostname.')
 // DASH-013: keep the dashboard's page labels identical across aggregate cells,
 // filtered events and the timed comparison. Imports have only their original path.
 const pagePath=range?.dashboardPages&&value.config.origins?.length?"COALESCE(hostname,'')||path AS path":'path'
 const nativeColumns='id,'+occurrenceColumns(pagePath)+',consented_visitor'
 // IMPORT-007: with imported data off (`imported=off`), imported events and source reports leave every figure, comparison and CSV table of this view.
 const importedOff=range?.imported==='off'
 // DASH-013: a Hostname filter narrows every query below; imported history has no hostname, so it leaves the set.
 const host=hostFilter(range?.hostOp,range?.host),base=filtered('vane_events',host),baseSet=host||importedOff?`(SELECT ${nativeColumns},visitor FROM ${base})`:`(SELECT ${nativeColumns},visitor FROM vane_events UNION ALL SELECT ${columns},NULL AS consented_visitor,NULL AS visitor FROM ${visibleImports('vane_import_events')})`;
 // DASH-007: filters, and a saved segment's filters, narrow the set to the kept visits once the range is known (list below).
 const adHoc=parseFilters(range?.filters??[]);insist(!members||!range?.segment,'segment','Saved segments belong to one site; filter a roll-up with filters.');
 let ev=base,eventSet=host||importedOff?`(SELECT ${nativeColumns},visitor FROM ${ev})`:`(SELECT ${nativeColumns},visitor FROM vane_events UNION ALL SELECT ${columns},NULL AS consented_visitor,NULL AS visitor FROM ${visibleImports('vane_import_events')})`;
 // Days are the site's local dates. Explicit start and end dates make a custom range; otherwise a preset
 // (DASH-002) applies, by default the last seven days ending today.
 const timeZone=value.config.timeZone??'UTC',custom=Boolean(range?.from||range?.to),period=(custom?'custom':range?.period||'7d') as Period|'custom';
 insist(custom||Object.hasOwn(PERIODS,period),'period','Choose one of the preset ranges or a custom range.');
 if(custom)insist(Boolean(range!.from&&range!.to)&&[range!.from,range!.to].every(x=>/^\d{4}-\d{2}-\d{2}$/.test(x!)&&Number.isFinite(Date.parse(x!))&&day(Date.parse(x!))===x),'range','Choose valid start and end dates.');
 const firstHistoryDay=()=>rows<{d:string|null}>(env,`SELECT MIN(day) AS d FROM ${host?baseSet:`(SELECT site_id,day FROM vane_analytics_cells WHERE n>0${importedOff?'':` UNION ALL SELECT site_id,day FROM ${visibleImports('vane_import_events')}`}${members?'':' UNION ALL SELECT site_id,day FROM vane_checkout_orders WHERE gross_minor IS NOT NULL'})`} WHERE site_id IN (SELECT value FROM json_each(?))`,scope);
 const preset=async()=>presetRange(period as Period,now,timeZone,period==='all'?(await firstHistoryDay())[0]?.d??null:null);
 const metric=(range?.metric||'visitors') as Metric;insist(Object.hasOwn(METRICS,metric),'metric','Chart one of the listed metrics.');
 // Unique visitors: consented identities once per site across the range, plus cookie-free daily uniques.
 const analyticalRange=(from:string,to:string)=>({siteIds:members??[value.id],from,to});
 const uniques=async(start:string,end:string,events=ev)=>events==='vane_events'?analyticsUniques(env,analyticalRange(start,end)):Number((await rows(env,`SELECT COUNT(*) AS n FROM (SELECT DISTINCT ${visitorKey()} AS identity FROM ${events} WHERE site_id IN (SELECT value FROM json_each(?)) AND day>=? AND day<? AND kind='pageview' AND visitor IS NOT NULL)`,scope,start,end))[0].n);
 // CONV-001: converting visitors use the same consented/daily deduplication as unique visitors.
 const converters=(start:string,end:string,events=ev)=>events==='vane_events'?analyticsConverters(env,analyticalRange(start,end)):rows<{label:string|null,converters:number}>(env,`SELECT kind AS label,COUNT(*) AS converters FROM (SELECT DISTINCT ${visitorKey()} AS identity,kind FROM ${events} WHERE site_id IN (SELECT value FROM json_each(?)) AND day>=? AND day<? AND kind!='pageview' AND visitor IS NOT NULL) GROUP BY kind UNION ALL SELECT NULL,COUNT(*) FROM (SELECT DISTINCT ${visitorKey()} AS identity FROM ${events} WHERE site_id IN (SELECT value FROM json_each(?)) AND day>=? AND day<? AND kind!='pageview' AND visitor IS NOT NULL)`,scope,start,end,scope,start,end);
 const hosts=(value.config.origins??[]).length>0,sourceName=sourceNameSql(value.config.sourceRules),groups=pageGroups(range?.group),goal=range?.goal||null;
 // DASH-004: a selected goal narrows the conversion rate of the page, channel, source and UTM tables.
 insist(goal===null||Object.hasOwn(value.config.goals,goal)||Object.hasOwn(value.config.customGoals??{},goal)||Object.hasOwn(value.config.scrollGoals??{},goal),'goal','Choose one of the site’s goals.');
 return {async list(comparisonTable?:string,validateFilters?:ValidateFilters){
  const saved=range?.segment?await segment(env,value.id,range.segment):null,extra=adHoc.filter(f=>!saved?.filters.some(s=>s.dimension===f.dimension&&s.op===f.op&&s.value===f.value)),filters=[...(saved?.filters??[]),...extra];
  // CONV-006: revenue sums in the site's currency (a roll-up's first site's), converted only at owner-entered rates.
  const scoped=await rows<{id:string,name:string,config_json:string}>(env,'SELECT id,name,config_json FROM vane_sites WHERE id IN (SELECT value FROM json_each(?)) ORDER BY created_at',scope),currency=value.config.currency??'USD',converted=convertedSql(scoped.map(s=>({id:s.id,config:JSON.parse(s.config_json)})),currency),cents=(n:number)=>Math.round(n*10**minorDigits(currency))/10**minorDigits(currency);
  // The entry breakdown uses both expressions in one statement. A roll-up
  // with many source or exchange rules can exceed D1's 100 KB SQL limit
  // even though its ordered IDs fit easily in a single bound JSON value.
  if(members){
   insist(scoped.length===members.length,'rollup_missing','Roll-up unavailable.',404)
   insist(new TextEncoder().encode(sourceName+converted).length<=100_000,'rollup_size','Combined grouping and currency rules exceed the query limit. Choose fewer sites.',413)
  }
  const bounds=custom?{from:range!.from!,to:range!.to!}:await preset(),start=Date.parse(bounds.from),end=Date.parse(bounds.to);
  insist(start<end&&end-start<=3660*86400000,'range','The end date must follow the start, within ten years.');
  const to=day(end),from=day(start);
  // DASH-008: one effective comparison for totals, breakdowns and both chart series.
  const comparison=reportComparison(from,to,range),{previousFrom,previousTo,interval}=comparison;
  const searchQuery=range?.searchQuery??null,searchProvider=range?.searchProvider??null;
  insist(!searchQuery||['google','bing'].includes(searchProvider??''),'search_query','Choose a connected keyword source.');
  insist(!searchQuery||searchQuery.length<=100,'search_query','Choose one of the source query labels.');
  if(filters.length&&validateFilters)await validateFilters(filters,from,to,timeZone)
  const entryPaths=searchQuery?await (searchProvider==='bing'?bingQueryPaths:googleQueryPaths)(env,value.id,searchQuery,from,to):undefined;
  let kept,compared
  if(filters.length||entryPaths!==undefined){
   const receipts=members?null:await checkoutVisitRange(env,value.id,from,to,previousFrom,previousTo)
   const first=segmentStart(from,previousFrom),until=to>previousTo?to:previousTo
   kept=await keptVisits(env,scope,filters,
    receipts?.first&&receipts.first<first?receipts.first:first,
    receipts?.until&&receipts.until>until?receipts.until:until,
    base,value.config.sourceRules,entryPaths)
   ev=kept.events;eventSet=`(SELECT ${nativeColumns},visitor FROM ${ev})`
  }
  try{
  // DASH-008 like with like (periods.ts): with today in the range, the compared period counts up to the same moment of its matching day.
  const cut=runningCut(now,timeZone,from,to,previousFrom,previousTo),setOf=(events:string,through:string)=>host||importedOff||filters.length||entryPaths!==undefined?`(SELECT ${nativeColumns},visitor FROM ${events})`:`(SELECT ${nativeColumns},visitor FROM ${events} UNION ALL SELECT ${columns},NULL AS consented_visitor,NULL AS visitor FROM ${visibleImports('vane_import_events')} WHERE day<='${through}')`
  // Later loads or goals can change whether an earlier entry passes a filter.
  // Qualify the comparison separately so overlapping selected dates stay whole.
  if(cut&&filters.some(f=>dimensionOf(f.dimension)!.scope!=='first')){
   compared=await keptVisits(env,scope,filters,previousFrom,previousTo,upTo(base,cut.thenDay,cut.thenAt),value.config.sourceRules,entryPaths)
  }
  const evNow=ev,evThen=compared?.events??(cut?upTo(ev,cut.thenDay,cut.thenAt):ev),setNow=eventSet,setThen=cut?setOf(evThen,cut.thenDay):eventSet
  // Whole-day occurrence cells describe everything admitted so far today. A
  // running comparison's historical cutoff still requires its timed raw set.
  // Import rows retain their reviewed visibility and one occurrence per row.
  const analytical=ev==='vane_events',aggregateSet=analytical?`(SELECT ${occurrenceColumns(pagePath)},occurrence_count FROM ${analyticsCellsSource()}${importedOff?'':` UNION ALL SELECT ${occurrenceColumns('path')},1 AS occurrence_count FROM ${visibleImports('vane_import_events')}`})`:null;
  const occurrencesNow=aggregateSet??`(SELECT *,1 AS occurrence_count FROM ${setNow})`,occurrencesThen=aggregateSet&&!cut?aggregateSet:`(SELECT *,1 AS occurrence_count FROM ${setThen})`;
  const seriesFor=(from:string,to:string,interval:Interval,set:string,events:string,revenue='NULL')=>events==='vane_events'&&interval!=='hour'?analyticsReportSeries(env,analyticalRange(from,to),interval,timeZone,revenue,!importedOff):timeSeries(env,scope,from,to,interval,timeZone,set,events,revenue);
  // COVERAGE-001: a partly tracked hour has no reliable conversion count. Each compared range uses its own real hours.
  const chartSeriesFor=async(from:string,to:string,set:string,events:string,through?:number)=>{
   const start=chartDayStart(from,timeZone),end=Math.min(chartDayStart(to,timeZone),through===undefined?Infinity:through+1);
   const [buckets,outages]=await Promise.all([seriesFor(from,to,interval,set,events,converted),trackingOutagesFor(env,scope,start,end)]);
   if(interval!=='hour'||!outages.length)return {buckets,outages};
   return {outages,buckets:buckets.map(bucket=>{
    const at=start+Number(bucket.key)*3600000;
    return at<end&&outages.some(outage=>outage.start_at<at+3600000&&outage.end_at>at)?{...bucket,conversions:null}:bucket;
   })};
  };
  const count=async(start:string,end:string,kind:boolean,set=setNow)=>Number((await rows(env,`SELECT COALESCE(SUM(occurrence_count),0) AS n FROM ${set===setNow?occurrencesNow:occurrencesThen} WHERE site_id IN (SELECT value FROM json_each(?)) AND day>=? AND day<? AND kind${kind?'=':'!='}'pageview'`,scope,start,end))[0].n);
  // DASH-006: page loads and daily-unique visitors per derived device, browser, operating system and screen class.
  const dimension=(column:string,from:string,to:string,events:string)=>events==='vane_events'?analyticsDeviceDimension(env,analyticalRange(from,to),column):rows<{label:string,visitors:number,pageviews:number}>(env,`SELECT ${column} AS label,COUNT(DISTINCT CASE WHEN visitor IS NOT NULL THEN ${visitorKey()} END) AS visitors,COUNT(*) AS pageviews FROM ${events} WHERE site_id IN (SELECT value FROM json_each(?)) AND day>=? AND day<? AND kind='pageview' AND device IS NOT NULL GROUP BY label ORDER BY pageviews DESC,label`,scope,from,to);
  // Every breakdown row carries its count in the compared period, and lists rows seen in either period.
  const group=async(column:string,goals=false)=>rows<{label:string,count:number,previous:number}>(env,`SELECT label,SUM(n) AS count,SUM(p) AS previous FROM (SELECT ${column} AS label,occurrence_count AS n,0 AS p FROM ${occurrencesNow} WHERE site_id IN (SELECT value FROM json_each(?5)) AND day>=?1 AND day<?2 AND kind${goals?'!=':'='}'pageview' UNION ALL SELECT ${column},0,occurrence_count FROM ${occurrencesThen} WHERE site_id IN (SELECT value FROM json_each(?5)) AND day>=?3 AND day<?4 AND kind${goals?'!=':'='}'pageview') GROUP BY label ORDER BY count DESC,previous DESC,label`,from,to,previousFrom,previousTo,scope);
  // The tables measured over visits, devices, searches and automatic events, for one period.
  const tables=async(from:string,to:string,ev:string,eventCut?:{day:string;at:number})=>{const [engagement,devices,browsers,browserVersions,systems,systemVersions,screens,siteSearch,entries,automaticEvents]=await Promise.all([visitMetrics(env,scope,from,to,groups,goal,ev,hosts,converted),dimension('device',from,to,ev),dimension('browser',from,to,ev),dimension("browser||' '||COALESCE(browser_version,'')",from,to,ev),dimension('os',from,to,ev),dimension("os||' '||COALESCE(os_version,'')",from,to,ev),dimension("COALESCE(screen,'Unknown')",from,to,ev),searchMetrics(env,scope,from,to,ev),entryMetrics(env,scope,from,to,goal,sourceName,ev,converted),automaticEventCounts(env,scope,from,to,host,filters.length>0,eventCut)]);return {engagement,devices,browsers,browserVersions,systems,systemVersions,screens,siteSearch,entries,automaticEvents}};
  // DASH-011: the journey through the chosen page, by default the most loaded one.
  const journey=async()=>{
   const path=range?.journey||(await rows<{path:string}>(env,evNow==='vane_events'?`SELECT ${dimensionSql('path')} AS path FROM vane_analytics_cells WHERE site_id IN (SELECT value FROM json_each(?)) AND day>=? AND day<? AND kind='pageview' AND timed>0 GROUP BY path ORDER BY SUM(timed) DESC,path LIMIT 1`:`SELECT path FROM ${evNow} WHERE site_id IN (SELECT value FROM json_each(?)) AND day>=? AND day<? AND kind='pageview' AND at IS NOT NULL GROUP BY path ORDER BY COUNT(*) DESC,path LIMIT 1`,scope,from,to))[0]?.path
   if(!path)return null
   const mode=(range?.journeyMode||'page') as JourneyMode;
   const [now,then]=await Promise.all([journeys(env,scope,from,to,evNow,path,mode,hostname),journeys(env,scope,previousFrom,previousTo,evThen,path,mode,hostname)]);
   // DASH-008: each journey row carries its visits in the compared period.
   const key=(row:{steps:string[]})=>row.steps.join('\u0000');
   const selected=range?.dashboardPages&&range.journey?{selected:true}:{}
   return {...now,...selected,previousVisits:then.visits,next:withPrevious(now.next.map(r=>({...r,key:key(r)})),then.next.map(r=>({...r,key:key(r)})),['key'],'visits'),previous:withPrevious(now.previous.map(r=>({...r,key:key(r)})),then.previous.map(r=>({...r,key:key(r)})),['key'],'visits'),nextSteps:withPrevious(now.nextSteps,then.nextSteps,['step'],'reached'),previousSteps:withPrevious(now.previousSteps,then.previousSteps,['step'],'reached')}};
  // CONV-005: a site's funnels over the range and the compared period, with the report's hostname filter (roll-ups have none).
  // PERF-001: p75 page performance by page and device class, each row with its measured page loads then (DASH-008).
  const [perfNow,perfThen]=await Promise.all([perfReport(env,scope,from,to,evNow,hosts),perfReport(env,scope,previousFrom,previousTo,evThen,hosts)]),perf={pages:withPrevious(perfNow.pages,perfThen.pages,['label'],'measured'),devices:withPrevious(perfNow.devices,perfThen.devices,['label'],'measured')};
  // CONV-002: custom events and properties, each row with its count in the compared period (DASH-008).
  const [customNow,customThen]=await Promise.all([customReport(env,scope,from,to,evNow),customReport(env,scope,previousFrom,previousTo,evThen)]),eventTables={customEvents:withPrevious(customNow.customEvents,customThen.customEvents,['name'],'events'),eventProps:withPrevious(customNow.eventProps,customThen.eventProps,['name','key','value'],'events'),pageProps:withPrevious(customNow.pageProps,customThen.pageProps,['key','value'],'pageviews')};
  // CONV-007: the product report, each row with its purchased quantity in the compared period (DASH-008), and the
  // ready-made ecommerce funnel after the site's own funnels once either period has a standard ecommerce event.
  const [productsNow,productsThen]=await Promise.all([productReport(env,scope,from,to,evNow),productReport(env,scope,previousFrom,previousTo,evThen)]),products=withPrevious(productsNow,productsThen,['sku','name','category','currency'],'purchased');
  const checkout=members?null:await checkoutReport(env,value,from,to,evNow);
  // Checkout deliveries carry local dates, so their comparisons use whole order days.
  const checkoutOrders=checkout?{...checkout,previous:await checkoutReport(env,value,previousFrom,previousTo,ev)}:null;
  const shop=[...customNow.customEvents,...customThen.customEvents].some(r=>(ECOMMERCE as readonly string[]).includes(r.name));
  // EXPERIMENT-001: a site's split tests over the range (roll-ups have none).
  const experiments=members?[]:await experimentReport(env,value.id,from,to,evNow,value.config.experiments);
  const funnels=members?[]:await funnelReport(env,scope,{from,to},{from:previousFrom,to:previousTo},evNow,[...(value.config.funnels??[]),...(shop?[ECOMMERCE_FUNNEL]:[])],evThen);
  const [journey_,chart,previousChart,visitors,previousVisitors,pageviews,goals,previousPageviews,previousGoals,current,before,sources,campaigns,pages,goalCounts,converting,signals,coverage,exclusions,deletions]=await Promise.all([journey(),chartSeriesFor(from,to,setNow,evNow,cut?.at),chartSeriesFor(previousFrom,previousTo,setThen,evThen,cut?.thenAt),uniques(from,to,evNow),uniques(previousFrom,previousTo,evThen),count(from,to,true),count(from,to,false),count(previousFrom,previousTo,true,setThen),count(previousFrom,previousTo,false,setThen),tables(from,to,evNow),tables(previousFrom,previousTo,evThen,cut?{day:cut.thenDay,at:cut.thenAt}:undefined),sourceCounts(env,scope,{set:occurrencesNow,from,to},{set:occurrencesThen,from:previousFrom,to:previousTo},value.config.sourceRules),group('campaign'),group('path'),group('kind',true),converters(from,to,evNow),rows(env,'SELECT COALESCE(SUM(count),0) AS n FROM vane_signals WHERE site_id IN (SELECT value FROM json_each(?)) AND day>=? AND day<?',scope,from,to),rows(env,`SELECT COALESCE(SUM(occurrence_count),0) AS imported,SUM(CASE WHEN sample_rate IS NULL OR consent='unknown' THEN occurrence_count ELSE 0 END) AS unknownCoverage FROM ${occurrencesNow} WHERE site_id IN (SELECT value FROM json_each(?)) AND day>=? AND day<? AND import_job IS NOT NULL`,scope,from,to),rows<{reason:string,count:number}>(env,'SELECT reason,SUM(count) AS count FROM vane_exclusions WHERE site_id IN (SELECT value FROM json_each(?)) AND day>=? AND day<? GROUP BY reason ORDER BY reason',scope,from,to),rows<{reason:string,beforeDay:string,at:number}>(env,'SELECT reason,before_day AS beforeDay,at FROM vane_deletions WHERE site_id IN (SELECT value FROM json_each(?)) AND before_day>? ORDER BY at',scope,from)]);
  // DASH-009 (with METRIC-004's definition versions): the annotations dated inside the range, for the charts they affect.
  const annotations=await annotationsFor(env,scoped.map(s=>({id:s.id,name:s.name,config:JSON.parse(s.config_json)})),from,to,Boolean(members)),timeout=members?null:visitTimeout(value.config);
  // REPORT-003: the largest movers with their totals, the range's annotations, coverage that changed, and each day's
  // place against the day-of-week baseline (ranges up to 31 days; the baseline needs the 8 weeks before the range).
  const dailyVariation=Date.parse(to)-Date.parse(from)<=31*86400000
  const [daily,firstDay,previousSignals,previousExclusions,previousCoverage]=await Promise.all([
   dailyVariation?seriesFor(day(Date.parse(from)-56*86400000),to,'day',setNow,evNow):Promise.resolve(null),
   dailyVariation?firstHistoryDay():Promise.resolve([]),
   rows(env,'SELECT COALESCE(SUM(count),0) AS n FROM vane_signals WHERE site_id IN (SELECT value FROM json_each(?)) AND day>=? AND day<?',scope,previousFrom,previousTo),
   rows<{reason:string,count:number}>(env,'SELECT reason,SUM(count) AS count FROM vane_exclusions WHERE site_id IN (SELECT value FROM json_each(?)) AND day>=? AND day<? GROUP BY reason',scope,previousFrom,previousTo),
   rows(env,`SELECT COALESCE(SUM(occurrence_count),0) AS imported FROM ${occurrencesThen} WHERE site_id IN (SELECT value FROM json_each(?)) AND day>=? AND day<? AND import_job IS NOT NULL`,scope,previousFrom,previousTo)])
  // DASH-005: countries, regions and cities, each visit under its first page load's location, with the selected goal's
  // conversions and rate (CONV-004) and the compared period's visitors; they join the explanation's movers by unique visitors.
  // US metro areas key on the code; names come from the site's approved table now (metro-names.ts), and an unnamed
  // code's observed place (display only, never returned by an API) comes from this range's visits.
  const naming=await metroNaming(env,members??[value.id])
  const [placesNow,placesThen,observedPlaces]=await Promise.all([locationMetrics(env,scope,from,to,goal,evNow,converted,naming),locationMetrics(env,scope,previousFrom,previousTo,goal,evThen,converted,naming),metroPlaces(env,scope,from,to,evNow)])
  const LEVELS:[LocationLevel,string][]=[['countries','Country'],['regions','Region'],['cities','City'],['metros','US metro area']],places=Object.fromEntries(LEVELS.map(([level])=>[level,withPrevious(placesNow[level],placesThen[level],['label','country','region','metro_code'],'visitors',comparisonTable===level)])) as Record<LocationLevel,ReturnType<typeof withPrevious<any>>>
  const placeName=(r:any)=>[r.label,r.region??r.country].filter(Boolean).join(', ')
  const deviceRows=withPrevious(current.devices,before.devices,['label'],'visitors'),channelRows=withPrevious(current.entries.channels,before.entries.channels,['label'],'visits'),named=campaigns.filter(r=>r.label!=='none')
  const reasonsNow=new Map(exclusions.map(r=>[r.reason,Number(r.count)])),reasonsThen=new Map(previousExclusions.map(r=>[r.reason,Number(r.count)]))
  const coverageChanges=[...[...new Set([...reasonsNow.keys(),...reasonsThen.keys()])].sort().map(reason=>({label:reason,now:reasonsNow.get(reason)??0,then:reasonsThen.get(reason)??0})),{label:'privacy-signals',now:Number(signals[0].n),then:Number(previousSignals[0].n)},{label:'imported',now:Number(coverage[0].imported),then:Number(previousCoverage[0].imported)}].filter(c=>c.now!==c.then)
  const closed=daily?Object.fromEntries((await rows<{day:string,label:string}>(env,'SELECT day,label FROM vane_closed_days WHERE site_id IN (SELECT value FROM json_each(?))',scope)).map(r=>[r.day,r.label])):{}
  const missedTimes=daily?await trackingOutagesFor(env,scope,localMidnight(day(Date.parse(from)-56*86400000),timeZone),localMidnight(to,timeZone)):[]
  const missedDay=(d:string)=>missedTimes.length>0&&missedTimes.some(o=>o.start_at<localMidnight(day(Date.parse(d)+86400000),timeZone)&&o.end_at>localMidnight(d,timeZone))
  const explain:Explanation={movers:[
   ...movers('Channel','visits',channelRows.map(r=>({label:r.label,now:r.visits,then:r.previous})),current.engagement.visits,before.engagement.visits),
   ...movers('Page','pageviews',pages.map(r=>({label:r.label,now:Number(r.count),then:Number(r.previous)})),pageviews,previousPageviews),
   ...movers('Campaign','pageviews',named.map(r=>({label:r.label,now:Number(r.count),then:Number(r.previous)})),named.reduce((n,r)=>n+Number(r.count),0),named.reduce((n,r)=>n+Number(r.previous),0)),
   ...movers('Device','unique visitors',deviceRows.map(r=>({label:r.label,now:Number(r.visitors),then:r.previous})),deviceRows.reduce((n,r)=>n+Number(r.visitors),0),deviceRows.reduce((n,r)=>n+r.previous,0)),
   ...LEVELS.flatMap(([level,name])=>movers(name,'unique visitors',places[level].map(r=>({label:placeName(r),now:Number(r.visitors),then:r.previous})),places[level].reduce((n,r)=>n+Number(r.visitors),0),placesThen[level].reduce((n,r)=>n+r.visitors,0))),
  ],annotations,coverage:coverageChanges,variation:daily?variation(daily,from,to,firstDay[0]?.d??null,closed,missedDay):null};
  const {engagement,devices,browsers,browserVersions,systems,systemVersions,screens,siteSearch,entries,automaticEvents}=current,previousEngagement=before.engagement;
  // Device visits are attributed to the first page load in each period.
  const deviceFigures=(period:typeof current)=>{
   const visits=new Map(period.entries.deviceVisits.map(row=>[row.label,row]))
   return period.devices.map(r=>{
    const v=visits.get(r.label)
    return {...r,visits:v?.visits??0,conversions:v?.conversions??0,conversionRate:v?.conversionRate??null,revenue:v?.revenue??0,currency,revenuePerVisitor:v&&r.visitors?cents(v.revenue/Number(r.visitors)):null}
   })
  }
  const dimensions=Object.fromEntries((['devices','browsers','browserVersions','systems','systemVersions','screens'] as const).map(name=>[
   name,withPrevious(name==='devices'?deviceFigures(current):current[name],name==='devices'&&comparisonTable===name?deviceFigures(before):before[name],['label'],'visitors',comparisonTable===name)
  ]))
  const campaignRows=comparedCampaigns(entries.utmCampaigns,before.entries.utmCampaigns)
  const selectedGoal=!members&&goal&&campaignRows.length?goal:null
  const revisions=selectedGoal?ruleRevisions(await goalHistory(env,value),selectedGoal,goalRule(value.config,selectedGoal)):null
  const campaignRules=selectedGoal?{
   selected:campaignRule(revisions,entries.utmCampaigns,timeZone,from,to,cut?.at),
   compared:campaignRule(revisions,before.entries.utmCampaigns,timeZone,previousFrom,previousTo,cut?.thenAt),
  }:null
  const entryTables=Object.fromEntries((Object.keys(ENTRY_DIMENSIONS) as (keyof typeof ENTRY_DIMENSIONS)[]).map(name=>{
   if(name==='utmCampaigns'){
    // The engagement table lists named entries. Stats also needs rows
    // that only had visits in the compared period.
    const named=campaignRows.filter(row=>row.label!=='none')
    return [name,comparisonTable===name?named:named.filter(row=>row.visits).map(({compared,...row})=>
     campaignRules?.selected.state==='inactive'?{...row,conversions:null,conversionRate:null}:row)]
   }
   return [name,withPrevious(entries[name],before.entries[name],['label'],'visitors',comparisonTable===name)]
  }));
  const conversionRate=(n:number)=>visitors?Math.round(n/visitors*1000)/10:null,convertersOf=(label:string|null)=>Number(converting.find(r=>r.label===label)?.converters??0);
  const goalBreakdown=goalCounts.map(row=>({...row,converters:convertersOf(row.label),conversionRate:conversionRate(convertersOf(row.label))}));
  // CONV-006: total revenue, orders (events carrying converted revenue), average order value and revenue per visitor,
  // with the compared period's revenue, unconverted revenue by currency and the owner's rates in effect.
  const [money,previousMoney]=await Promise.all([revenueTotals(env,scope,from,to,evNow,converted),revenueTotals(env,scope,previousFrom,previousTo,evThen,converted)]);
  const rates=scoped.filter(s=>(JSON.parse(s.config_json).currency??'USD')===currency).flatMap(s=>(JSON.parse(s.config_json).rates??[]).filter((r:any)=>r.from<to).map((r:any)=>({site:s.name,...r})));
  // What nothing counted is unknown in every total, table, export and chart below, and is never a zero.
  const [missing,missingBefore]=await notMeasured(env,scoped.map(s=>({id:s.id,config:JSON.parse(s.config_json)})),[{from,to},{from:previousFrom,to:previousTo}],[money,previousMoney]) as [NotMeasured,NotMeasured];
  Object.assign(missing,untimedVisits(engagement));Object.assign(missingBefore,untimedVisits(previousEngagement));
  const revenue={currency,total:missing.revenue?null:money.revenue,previous:missingBefore.revenue?null:previousMoney.revenue,orders:missing.revenue?null:money.orders,previousOrders:missingBefore.revenue?null:previousMoney.orders,averageOrderValue:money.orders?cents(money.revenue/money.orders):null,perVisitor:visitors&&!missing.revenue?cents(money.revenue/visitors):null,unnamedOrders:money.unnamedOrders,sent:money.sent,unconverted:money.unconverted,rates};
  const goalRows=goalBreakdown.map(g=>({...g,previous:missingBefore.conversions?null:g.previous}));
  const known=<T extends object>(row:T)=>{const {compared}=row as {compared?:object};return {...withUnknowns(row,missing),...(compared?{compared:withUnknowns(compared,missingBefore)}:{})}};
  const perVisitor=<T extends {revenue:number,visitors:number}>(r:T)=>known({...r,currency,revenuePerVisitor:r.visitors?cents(r.revenue/r.visitors):null});
  for(const name of Object.keys(entryTables))entryTables[name]=(entryTables[name] as any[]).map(perVisitor) as any;
  // A zero in a filtered visit set cannot tell us whether the site saw any visits.
  // Only then look outside the filters, at native loads eligible for visits, with
  // the same cutoff as the figures. Imported pageviews cannot establish a visit.
  const evidence=async(visits:number,start:string,end:string,events=eventsByDay):Promise<VisitEvidence>=>{
   if(visits)return 'observed'
   if(!host&&!filters.length&&entryPaths===undefined)return 'no_visits'
   const [load]=await rows(env,`SELECT 1 FROM ${events} WHERE site_id=? AND day>=? AND day<? AND kind='pageview'
     AND import_job IS NULL AND visitor IS NOT NULL AND at IS NOT NULL LIMIT 1`,value.id,start,end)
   return load?'no_matches':'no_visits'
  }
  const campaignReport=members?{}:campaignComparison(campaignRows,campaignRules,engagement,previousEngagement,missing,missingBefore,{
   selected:await evidence(engagement.visits,from,to),
   compared:await evidence(previousEngagement.visits,previousFrom,previousTo,cut?upTo(eventsByDay,cut.thenDay,cut.thenAt):eventsByDay),
  })
  dimensions.devices=dimensions.devices!.map(known) as typeof dimensions.devices;
  const bucketsKnown=(buckets:typeof chart.buckets,gap:NotMeasured)=>buckets.map(b=>withUnknowns(b,gap));
  const locations=Object.fromEntries(LEVELS.map(([level])=>[level,places[level].map(perVisitor)]));
  const difference=pageviews-previousPageviews,{visits,timedPageviews,...visit}=engagement;
  // An entry or exit can disappear while the page itself still gets visits.
  // Stats entry_page needs the same earlier entries as the dashboard.
  const [topPages,entryPages,exitPages,hostnames]=(['topPages','entryPages','exitPages','hostnames'] as const).map(name=>withPrevious(
   name==='topPages'||(range?.dashboardPages&&name!=='hostnames')||(name==='entryPages'&&comparisonTable===name)
    ?comparedPages(engagement[name],previousEngagement[name]):engagement[name],
   previousEngagement[name],['path'],'visitors',comparisonTable===name).map(perVisitor));
  // METRIC-002: views per visitor divides the page loads that carry a visitor hash by the daily uniques.
  const ranges=importedOff?[]:await importedRanges(env,members??[value.id],from,to);
  const sourceReports=importedOff?[]:await importedReports(env,members??[value.id],from,to);
  const {consented,previousConsented}=await consentedReport(env,scope,
   {from,to,events:evNow},{from:previousFrom,to:previousTo,events:evThen},goal);
  const transport=await (analytical?analyticsTransport(env,analyticalRange(from,to)):transportCoverage(env,scope,from,to,evNow))
  return {checkoutOrders,transport,transportCoverage:[{channel:'First-party proxy',pageviews:transport.proxy,share:transport.proxyShare},{channel:'Direct',pageviews:transport.direct,share:transport.directShare},{channel:'Unknown historical transport',pageviews:transport.unknown,share:transport.unknownShare}],consented,previousConsented,consentedCohorts:consented.cohorts.flatMap(c=>c.weeks.map(w=>({cohort:c.week,cohortSize:c.visitors,week:w.week+1,activeVisitors:w.returning,retention:w.retention,complete:w.complete}))),consentedAttribution:consented.attribution,searchQuery,searchProvider,importedRanges:ranges,importedOff,importedReports:sourceReports,importedSourceRows:sourceReports.map(aggregateCsvRow),visitors,previousVisitors,visits,previousVisits:previousEngagement.visits,pageviews,previousPageviews,pagesPerVisit:visit.pagesPerVisit,viewsPerVisitor:visitors?Math.round(timedPageviews/visitors*100)/100:null,bounces:visit.bounces,bounceRate:visit.bounceRate,previousBounceRate:previousEngagement.bounceRate,medianDuration:visit.medianDuration,previousMedianDuration:previousEngagement.medianDuration,averageDuration:visit.averageDuration,topPages,entryPages,exitPages,...entryTables,...campaignReport,...locations,metroNames:{labels:naming.labels,public:naming.public},metroPlaces:observedPlaces,sourceReferrers:withPrevious(entries.sourceReferrers,before.entries.sourceReferrers,['source','referrer'],'visits'),...dimensions,siteSearch:{...siteSearch,terms:withPrevious(siteSearch.terms,before.siteSearch.terms,['term'],'searches'),startPages:withPrevious(siteSearch.startPages,before.siteSearch.startPages,['path'],'searches')},...automaticEventReport(automaticEvents,before.automaticEvents),converters:missing.conversions?null:convertersOf(null),conversionRate:missing.conversions?null:conversionRate(convertersOf(null)),notMeasured:missing,previousNotMeasured:missingBefore,goal,host,hostnames,...eventTables,products,revenue,experiments,filters:filters.map(f=>({...f,text:filterText(f)})),filterParams:extra.map(encodeFilter),segment:saved?{id:saved.id,name:saved.name}:null,group:groups.map(g=>g.pattern===g.label?g.pattern:`${g.pattern}=${g.label}`).join('\n'),goals:missing.conversions?null:goals,previousGoals:missingBefore.conversions?null:previousGoals,from,to,...comparison,timeZone,period,metric,series:bucketsKnown(chart.buckets,missing),previousSeries:bucketsKnown(previousChart.buckets,missingBefore),...(chart.outages.length||previousChart.outages.length?{trackingOutages:chart.outages,previousTrackingOutages:previousChart.outages}:{}),running:chartCut(cut,interval,from,previousFrom,timeZone),journey:journey_,sources,campaigns,pages,goalBreakdown:goalRows,imported:Number(coverage[0].imported),privacySignals:Number(signals[0].n),exclusions:exclusions.map(r=>({reason:r.reason,count:Number(r.count)})),deletedHistory:deletions,complete:false,signalCounter:value.config.signalCounter===true,unknownCoverage:Number(coverage[0].unknownCoverage??0),visitTimeout:timeout,annotations,explain,funnels,perf,explanation:`${from} to ${to} (end exclusive, ${timeZone}): ${pageviews} accepted page loads; ${previousFrom} to ${previousTo}: ${previousPageviews}. Difference: ${difference>=0?'+':''}${difference}. Goal events: ${missing.conversions?"not measured":goals}, previously ${missingBefore.conversions?"not measured":previousGoals}. Unique visitors: ${visitors}, previously ${previousVisitors}, consented visitors deduplicated across days within each site, plus daily uniques without a consented identifier. Visits: ${visits}, previously ${previousEngagement.visits}, each a run of one visitor hash's page loads with no gap over ${timeout===null?'each site’s visit timeout':`${timeout} minutes`}${annotations.some(a=>a.kind==='definition')?' (the visit definition changed in this range; see the chart annotations)':''}. Consent exclusions, blockers, sampling, collection limits, imports and deleted history can change these totals. Collection coverage is not measured, so this comparison does not establish a change in total traffic.`};
  }finally{await Promise.all([kept?.release(),compared?.release()])}
 }};
}
