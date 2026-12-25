import { proxyCoverage } from './proxy-coverage'
import { importRangeLabels } from './import-ranges'
import { breakdown, count, escape, panel } from './html'
import { revenuePanel } from './revenue'
import { publicLocationTables } from './locations'
import { conversionTable, dimensionTable, pageTable, percent, tile } from './tables'
// SHARE-002: only the reports the owner chose, for a signed-out reader. Revenue (CONV-006) appears only in the revenue
// report, when the owner chose it; the other reports' rows carry no revenue column. Conversions are how many sales or leads
// there were, so no report carries them unless the owner chose the goals too.
type Bare=(rows?:any[])=>any[]
const withoutMoney:Bare=(rows=[])=>rows.map(({revenue,revenuePerVisitor,currency,...row})=>row)
const withoutGoals:Bare=(rows=[])=>withoutMoney(rows).map(({conversions,conversionRate,...row})=>row)
const sections:Record<string,(report:any,bare:Bare)=>string>={
 totals:(r,bare)=>`<div class="vane-metrics">${tile('Unique visitors',count(r.visitors),'Distinct daily visitor hashes, summed over the days.','unique-visitors')}${tile('Visits',count(r.visits),`Runs of one visitor hash’s page loads with no gap over ${r.visitTimeout} minutes.`,'visits')}${tile('Pageviews',count(r.pageviews),'Accepted page loads.','pageviews')}${bare===withoutGoals?'':tile('Goal conversions',count(r.goals),r.goals===null?r.notMeasured.conversions:`Conversion rate ${percent(r.conversionRate)} of unique visitors.`,'conversions')}</div>`,
 sources:r=>breakdown('Sources',r.sources),
 campaigns:r=>breakdown('Campaigns',r.campaigns),
 pages:(r,bare)=>pageTable('Top pages',bare(r.topPages))+pageTable('Entry pages',bare(r.entryPages))+pageTable('Exit pages',bare(r.exitPages)),
 goals:r=>breakdown('Goals',r.goalBreakdown)+conversionTable(r.goalBreakdown),
 devices:(r,bare)=>[['Devices',r.devices],['Browsers',r.browsers],['Operating systems',r.systems],['Screen sizes',r.screens]].map(([title,rows])=>dimensionTable(title,bare(rows))).join(''),
 locations:(r,bare)=>publicLocationTables(r,bare),
 revenue:r=>revenuePanel(r,'',false)||panel('Revenue','<p class="vane-empty">No revenue recorded in this period or the compared one.</p>'),
}
// IMPORT-007: a reader of a public page or shared link switches imported history on or off for every report on it.
const importSwitch=(report:any)=>{
 if(!report.importedOff&&!report.imported&&!report.importedReports?.length)return ''
 const query=new URLSearchParams({from:report.from,to:report.to,...(report.importedOff?{}:{imported:'off'})})
 return `<p class="vane-help" data-imported-state="${report.importedOff?'off':'on'}">${report.importedOff?'Imported history is left out.':'Imported history is included and counts as unknown coverage.'} <a href="?${escape(query.toString())}" data-imported-switch>${report.importedOff?'Include imported history':'Leave imported history out'}</a></p>`
}
// SHARE-001: a reader changes the period with links, which every page's policy allows, also inside another site's frame.
const periodLinks=(report:any)=>{
 const back=(days:number)=>new Date(Date.parse(report.to)-days*86_400_000).toISOString().slice(0,10)
 return `<p class="vane-help" data-periods>Show ${([[7,'7 days'],[28,'28 days'],[91,'3 months'],[365,'12 months']] as const).map(([days,name])=>{
  const from=back(days);if(from===report.from)return `<b aria-current="true">${name}</b>`
  return `<a href="?${escape(new URLSearchParams({from,to:report.to,...(report.importedOff?{imported:'off'}:{})}).toString())}">${name}</a>`
 }).join(' · ')}, up to the same day.</p>`
}
export function publicStats(site:{name:string},keys:string[],report:any,installationOrigin='',notes:string[]=[]):string {
  return `<h1>${escape(site.name)}</h1>${panel('Reporting period',`<p>${escape(report.from)} to ${escape(report.to)} (end exclusive, ${escape(report.timeZone)}).</p>${notes.length?`<div data-period-notes><p>Changes here are against ${escape(report.previousFrom)} to ${escape(report.previousTo)} (end exclusive). The two periods are not like for like:</p><ul>${notes.map(note=>`<li>${escape(note)}</li>`).join('')}</ul></div>`:''}${periodLinks(report)}${importSwitch(report)}${importRangeLabels(report)}`)}${keys.map(key=>sections[key]!(report,keys.includes('goals')?withoutMoney:withoutGoals)).join('')}${keys.includes('totals')?`<dl>${proxyCoverage(report.transport)}</dl>`:''}<p class="vane-help">Counts come from Vane’s cookie-free collection: <a href="${escape(installationOrigin)}/methodology">how Vane measures</a>.</p>`
}
