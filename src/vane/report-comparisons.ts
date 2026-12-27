import type { PageRow } from './visits'

// DASH-008 compares the first count column. Only the requested Stats table
// needs the other figures from the matching row. Keep composite keys intact.
export function withPrevious<T extends Record<string,any>>(now:T[],then:T[],keys:string[],field:string,includeFigures=false) {
 const key=(row:T)=>JSON.stringify(keys.map(k=>row[k]))
 const prior=new Map(then.map(row=>[key(row),row]))
 return now.map(row=>{
  const old=prior.get(key(row))
  return {...row,previous:Number(old?.[field]??0),...(includeFigures?{compared:old}:{})}
 })
}

// A page can disappear entirely. Keep the original ranking first, followed
// by the missing paths in comparison order. No observations means no rate.
export function comparedPages(now:PageRow[],then:PageRow[]) {
 const active=new Set(now.map(row=>row.path))
 const quiet=then.filter(row=>!active.has(row.path)).map((row):PageRow=>({
  path:row.path,visitors:0,pageviews:0,visits:0,conversions:0,revenue:0,
  bounceRate:null,conversionRate:null,medianDuration:null,averageDuration:null,
  medianTimeOnPage:null,averageTimeOnPage:null,
  ...('scrollSamples' in row?{scrollSamples:0}:{}),averageScrollDepth:null,reached75Share:null,
 }))
 return now.concat(quiet)
}
