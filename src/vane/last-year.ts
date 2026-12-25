import { rows, type Env, type Site } from './core'
import { createInsightsService } from './reports'
import { daysBetween, importedTotals } from './movein/imported-totals'

const shift=(day:string,days:number)=>new Date(Date.parse(day)+days*86400000).toISOString().slice(0,10)
const WORDS:Record<string,string>={sessions:'sessions',screenPageViews:'page views',keyEvents:'key events',sum_of_daily_totalUsers:'daily users added up',sum_of_daily_activeUsers:'daily active users added up',visits:'visits',pageviews:'pageviews',sum_of_daily_visitors:'daily visitors added up'}
const shown=(value:number)=>value.toLocaleString('en-US')

/** The matching period a year earlier, from what Vane collected or what an import brought, each in its own words.
 * Weeks and days move back 364 days so Monday meets Monday. A month meets the same month. Nothing held means no line.
 * Without `sales` no goal is named. */
export async function lastYearLines(env:Env,value:Site,frequency:string,from:string,to:string,now:number,sales=true):Promise<string[]> {
 const back=(day:string)=>frequency==='monthly'?`${Number(day.slice(0,4))-1}${day.slice(4)}`:shift(day,-364)
 const [then,until]=[back(from),back(to)],head=`Same ${frequency==='monthly'?'month':frequency==='daily'?'weekday':'week'} last year, ${then} to ${shift(until,-1)}`
 const [cells]=await rows<{days:number}>(env,'SELECT COUNT(DISTINCT day) AS days FROM vane_analytics_cells WHERE site_id=? AND day>=? AND day<? AND n>0',value.id,then,until)
 const native:string[]=[]
 if(cells!.days){
  const r=await createInsightsService(env,value,now,{from:then,to:until,imported:'off'}).list() as any
  const span=daysBetween(then,until),began=await beganIn(env,value.id,then,until),outages=(r.trackingOutages??[]).length
  const part=(cells!.days<span?` Vane counted visits on ${cells!.days} of these ${span} days.`:'')+(began?` Counting began on ${began}, which can be only part of a day.`:'')+(outages?` ${outages===1?'A tracking outage is':`${outages} tracking outages are`} on record in it, so it is not a whole one.`:'')
  native.push(`${head}: ${shown(r.visitors)} visitors, ${shown(r.visits)} visits, ${shown(r.pageviews)} pageviews${!sales?'':r.goals===null?', goal conversions not measured':`, ${shown(r.goals)} goal conversions`}.${part}`,'')
 }
 // Days Vane counted itself never come from an import, so both lines can stand together.
 return native.concat((await importedTotals(env,value.id,then,until)).flatMap(({source,property,currency,days_held,days_in_window,totals,measures_missing_on_some_days},_,all)=>{
  const some=new Map(measures_missing_on_some_days?.map(m=>[m.measure,m.days]))
  const parts=Object.entries(WORDS).filter(([key])=>totals[key]!==undefined&&(sales||key!=='keyEvents')).map(([key,word])=>`${shown(totals[key]!)} ${word}${some.has(key)?` on only ${some.get(key)} of these days`:''}`)
  return parts.length?[`${head}, from ${[source,...(all.length>1?[property,currency]:[])].filter(Boolean).join(' ')}: ${parts.join(', ')}${days_held<days_in_window?` (${days_held} of ${days_in_window} days held)`:''}. Imported figures: ${source} counts in its own way, so read the direction, not the exact gap.`,'']:[]
 }))
}

/** The day counting began, when it lies in the period before: that period is shorter than this one, so a rise from it can be nothing but that. */
export async function beganIn(env:Env,siteId:string,from:string,to:string):Promise<string|null> {
 const [first]=await rows<{d:string|null}>(env,`SELECT MIN(d) AS d FROM (SELECT MIN(day) AS d FROM vane_analytics_cells WHERE site_id=?1 AND n>0
  UNION ALL SELECT MIN(day) FROM vane_admission WHERE site_id=?1 UNION ALL SELECT MIN(day) FROM vane_import_events WHERE site_id=?1)`,siteId)
 return first?.d&&first.d>=from&&first.d<to?first.d:null
}

/** Why the period before has no figure, so a missing period is not printed as zero. Null when something was, or could have been, counted. */
export async function missingBefore(env:Env,siteId:string,before:string):Promise<string|null> {
 const [found]=await rows<{held:number;admitted:number;erased:number}>(env,`SELECT
  EXISTS(SELECT 1 FROM vane_analytics_cells WHERE site_id=?1 AND day<?2 AND n>0) OR EXISTS(SELECT 1 FROM vane_import_events WHERE site_id=?1 AND day<?2) AS held,
  EXISTS(SELECT 1 FROM vane_admission WHERE site_id=?1 AND day<?2) AS admitted,
  EXISTS(SELECT 1 FROM vane_deletions WHERE site_id=?1 AND before_day>=?2) AS erased`,siteId,before)
 return found!.held?null:found!.erased?'history was erased':found!.admitted?null:'nothing was collected'
}
