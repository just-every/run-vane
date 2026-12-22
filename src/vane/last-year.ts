import { rows, type Env, type Site } from './core'
import { createInsightsService } from './reports'
import { daysBetween, importedTotals } from './movein/imported-totals'

const shift=(day:string,days:number)=>new Date(Date.parse(day)+days*86400000).toISOString().slice(0,10)
const WORDS:Record<string,string>={sessions:'sessions',screenPageViews:'page views',keyEvents:'key events',sum_of_daily_totalUsers:'daily users added up',sum_of_daily_activeUsers:'daily active users added up',visits:'visits',pageviews:'pageviews',sum_of_daily_visitors:'daily visitors added up'}
const shown=(value:number)=>value.toLocaleString('en-US')

/** The matching period a year earlier, from what Vane collected or what an import brought, each in its own words.
 * Weeks and days move back 364 days so Monday meets Monday. A month meets the same month. Nothing held means no line. */
export async function lastYearLines(env:Env,value:Site,frequency:string,from:string,to:string,now:number):Promise<string[]> {
 const back=(day:string)=>frequency==='monthly'?`${Number(day.slice(0,4))-1}${day.slice(4)}`:shift(day,-364)
 const [then,until]=[back(from),back(to)],head=`Same ${frequency==='monthly'?'month':frequency==='daily'?'weekday':'week'} last year, ${then} to ${shift(until,-1)}`
 const [cells]=await rows<{days:number}>(env,'SELECT COUNT(DISTINCT day) AS days FROM vane_analytics_cells WHERE site_id=? AND day>=? AND day<? AND n>0',value.id,then,until)
 const native:string[]=[]
 if(cells!.days){
  const r=await createInsightsService(env,value,now,{from:then,to:until}).list() as any
  const span=daysBetween(then,until),part=cells!.days<span?` Vane counted visits on ${cells!.days} of these ${span} days.`:''
  native.push(`${head}: ${shown(r.visitors)} visitors, ${shown(r.visits)} visits, ${shown(r.pageviews)} pageviews, ${shown(r.goals)} goal conversions.${part}`,'')
 }
 // Days Vane counted itself never come from an import, so both lines can stand together.
 return native.concat((await importedTotals(env,value.id,then,until)).flatMap(({source,property,days_held,days_in_window,totals},_,all)=>{
  const parts=Object.entries(WORDS).filter(([key])=>totals[key]!==undefined).map(([key,word])=>`${shown(totals[key]!)} ${word}`)
  return parts.length?[`${head}, from ${source}${all.length>1&&property?` ${property}`:''}: ${parts.join(', ')}${days_held<days_in_window?` (${days_held} of ${days_in_window} days held)`:''}. Imported figures: ${source} counts in its own way, so read the direction, not the exact gap.`,'']:[]
 }))
}

/** Whether anything could have been counted in the period before, so a missing period is not printed as zero. */
export const collectedBefore=async(env:Env,siteId:string,before:string)=>(await rows(env,`SELECT 1 FROM vane_analytics_cells WHERE site_id=?1 AND day<?2 AND n>0
 UNION ALL SELECT 1 FROM vane_admission WHERE site_id=?1 AND day<?2
 UNION ALL SELECT 1 FROM vane_import_events WHERE site_id=?1 AND day<?2 LIMIT 1`,siteId,before)).length>0
