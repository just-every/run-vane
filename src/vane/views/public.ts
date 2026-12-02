import { FOLD_BELOW } from '../locations'
import { importedReportsPanel, type DisplayReport } from './imported-reports'
import { isPlausibleSiteReport } from '../movein/plausible-site-export'
import { SHARED_PLAUSIBLE_HISTORY } from '../public-reports'
import type { AggregateRecord } from '../movein/aggregate-types'
import { proxyCoverage } from './proxy-coverage'
import { importRangeLabels } from './import-ranges'
import { breakdown, count, escape, panel } from './html'
import { revenuePanel } from './revenue'
import { publicLocationTables } from './locations'
import { conversionTable, dimensionTable, pageTable, percent, tile } from './tables'
// SHARE-002: only the reports the owner chose, for a signed-out reader. Revenue (CONV-006) appears only in the revenue
// report, when the owner chose it; the other reports' rows carry no revenue column.
const bare=(rows:any[]=[])=>rows.map(({revenue,revenuePerVisitor,currency,...row})=>row)
// Imported city IDs identify places just as native city names do. Determine eligibility
// for the selected range, then fold small cities within each source day and region.
function publicPlausibleReports(records: AggregateRecord[]): DisplayReport[] {
 const visible: DisplayReport[] = []
 const cities = records.filter(r => r.provider === 'plausible' && r.report === 'Plausible.imported_locations')
 const totals = new Map<string,number>()
 const cityKey = (r: AggregateRecord) => JSON.stringify([r.dimensions.country,r.dimensions.region,r.dimensions.city])
 for (const row of cities) {
  const key = cityKey(row)
  totals.set(key, Math.min(FOLD_BELOW, (totals.get(key) ?? 0) + row.metrics.visitors!))
 }
 const folded = new Map<string,DisplayReport & { metrics: Record<string,bigint> }>()
 for (const row of records) {
  if (row.provider !== 'plausible' || !isPlausibleSiteReport(row.report)) continue
  if (row.report !== 'Plausible.imported_locations' || totals.get(cityKey(row))! >= FOLD_BELOW) {
   visible.push(row)
   continue
  }
  const key = JSON.stringify([row.day,row.dimensions.country,row.dimensions.region])
  let group = folded.get(key)
  if (!group) {
   group = {...row,dimensions:{...row.dimensions,city:'Other cities'},metrics:{}}
   folded.set(key,group)
   visible.push(group)
  }
  for (const [name,value] of Object.entries(row.metrics)) group.metrics[name] = (group.metrics[name] ?? 0n) + BigInt(value)
 }
 return visible
}
const sections:Record<string,(report:any)=>string>={
 [SHARED_PLAUSIBLE_HISTORY]:r=>importedReportsPanel(publicPlausibleReports(r.importedReports??[])),
 totals:r=>`<div class="vane-metrics">${tile('Unique visitors',count(r.visitors),'Distinct daily visitor hashes, summed over the days.','unique-visitors')}${tile('Visits',count(r.visits),`Runs of one visitor hash’s page loads with no gap over ${r.visitTimeout} minutes.`,'visits')}${tile('Pageviews',count(r.pageviews),'Accepted page loads.','pageviews')}${tile('Goal conversions',count(r.goals),`Conversion rate ${percent(r.conversionRate)} of unique visitors.`,'conversions')}</div>`,
 sources:r=>breakdown('Sources',r.sources),
 campaigns:r=>breakdown('Campaigns',r.campaigns),
 pages:r=>pageTable('Top pages',bare(r.topPages))+pageTable('Entry pages',bare(r.entryPages))+pageTable('Exit pages',bare(r.exitPages)),
 goals:r=>breakdown('Goals',r.goalBreakdown)+conversionTable(r.goalBreakdown),
 devices:r=>[['Devices',r.devices],['Browsers',r.browsers],['Operating systems',r.systems],['Screen sizes',r.screens]].map(([title,rows])=>dimensionTable(title,bare(rows))).join(''),
 locations:r=>publicLocationTables(r,bare),
 revenue:r=>revenuePanel(r)||panel('Revenue','<p class="vane-empty">No revenue recorded in this period or the compared one.</p>'),
}
// IMPORT-007: a reader of a public page or shared link switches imported history on or off for every report on it.
const importSwitch=(report:any)=>{
 if(!report.importedOff&&!report.imported&&!report.importedReports?.length)return ''
 const query=new URLSearchParams({from:report.from,to:report.to,...(report.importedOff?{}:{imported:'off'})})
 return `<p class="vane-help" data-imported-state="${report.importedOff?'off':'on'}">${report.importedOff?'Imported history is left out.':'Imported history is included and counts as unknown coverage.'} <a href="?${escape(query.toString())}" data-imported-switch>${report.importedOff?'Include imported history':'Leave imported history out'}</a></p>`
}
export function publicStats(site:{name:string},keys:string[],report:any,installationOrigin=''):string {
  return `<h1>${escape(site.name)}</h1>${panel('Reporting period',`<p>${escape(report.from)} to ${escape(report.to)} (end exclusive, ${escape(report.timeZone)}).</p>${importSwitch(report)}${importRangeLabels(report)}`)}${keys.map(key=>sections[key]!(report)).join('')}<dl>${proxyCoverage(report.transport)}</dl><p class="vane-help">Counts come from Vane’s cookie-free collection: <a href="${escape(installationOrigin)}/methodology">how Vane measures</a>.</p>`
}
