import { count, escape, hidden, operation, panel } from './html'
import type { AggregateRecord } from '../movein/aggregate-types'

function fathomTotals(records: AggregateRecord[]): string {
 const traffic=records.filter(r=>['Fathom.traffic','Fathom.totals'].includes(r.report)),events=records.filter(r=>['Fathom.events','Fathom.byEventName','Fathom.byCurrencyAndEventName'].includes(r.report))
 const total=(rows:AggregateRecord[],key:string,label:string)=>rows.some(r=>r.metrics[key]!==undefined)
  ? `<dt>${label}</dt><dd>${count(rows.reduce((n,r)=>n+(r.metrics[key]??0),0))}</dd>` : ''
 const revenue=new Map<string,number>()
 for(const r of events)if(r.metrics.revenue!==undefined&&r.dimensions.currency){
  const currency=r.dimensions.currency
  revenue.set(currency,(revenue.get(currency)??0)+Math.round(r.metrics.revenue*100))
 }
 const money=[...revenue].sort(([a],[b])=>a.localeCompare(b)).map(([currency,cents])=>
  `<dt>Event value in ${escape(currency)}</dt><dd>${escape(new Intl.NumberFormat('en',{minimumFractionDigits:2,maximumFractionDigits:2}).format(cents/100))}</dd>`).join('')
 const totals=total(traffic,'pageviews','Pageviews')+total(traffic,'visitors','Sum of daily visitors')+total(events,'completions','Event completions')+money
 return totals?`<dl>${totals}</dl>`:''
}

export function importedReportsPanel(records:AggregateRecord[],siteId?:string,prepare=false):string {
 if(!records.length)return ''
 const fathom=records.filter(r=>r.provider==='fathom')
 if(fathom.length&&fathom.length!==records.length)return importedReportsPanel(records.filter(r=>r.provider!=='fathom'),siteId,prepare)+importedReportsPanel(fathom)
 const groups=new Map<string,AggregateRecord[]>()
 for(const r of records){const group=groups.get(r.report)??[];group.push(r);groups.set(r.report,group)}
 const tables=[...groups].map(([report,rows])=>{
  const dimensions=[...new Set(rows.flatMap(r=>Object.keys(r.dimensions)))],metrics=[...new Set(rows.flatMap(r=>Object.keys(r.metrics)))]
  return `<h3>${escape(report)}</h3><div class="vane-table-scroll" role="region" aria-label="${escape(report)} imported report" tabindex="0"><table><caption>${escape(rows[0]!.report.startsWith('UA.')?'Universal Analytics':({plausible:'Plausible',matomo:'Matomo',ga4:'Google Analytics 4',fathom:'Fathom'} as const)[rows[0]!.provider])} · ${escape(report)}</caption><thead><tr><th scope="col">Date</th>${[...dimensions,...metrics].map(c=>`<th scope="col">${escape(c.replaceAll('_',' '))}</th>`).join('')}</tr></thead><tbody>${rows.map(r=>`<tr><th scope="row">${escape(r.day)}</th>${dimensions.map(k=>`<td>${escape(r.dimensions[k]??'—')}</td>`).join('')}${metrics.map(k=>`<td class="vane-number">${r.metrics[k]===undefined?'—':escape(r.metrics[k])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
 }).join('')
 const definitions=[...new Map(records.filter(r=>r.provider==='matomo').flatMap(r=>r.definitions.map(d=>[d.name,{...d,recordId:r.id}] as const))).values()]
 const goals=definitions.length?`<h3>Goals from Matomo</h3><ul>${definitions.map(d=>`<li><strong>${escape(d.name)}</strong> · ${escape(d.kind)}${d.pattern?` · ${escape(d.pattern)}`:''} · ${escape(d.currency)}${d.incomplete?` · Needs completion: ${escape(d.incomplete)}`:prepare&&siteId?`<form method="post" action="/app/action">${operation('import.goal.prepare',siteId)}${hidden('recordId',d.recordId)}${hidden('name',d.name)}<button type="submit">Prepare ${escape(d.name)} goal</button></form>`:' · Proposed; review after applying the import.'}</li>`).join('')}</ul>`:''
 const google=records.every(r=>r.provider==='ga4');
 if(fathom.length)return panel('Imported Fathom reports',`<p>Fathom’s source counts and values appear separately from Vane’s live metrics. Traffic totals use site-level rows. Site visitors and page uniques use different denominators. The sum of daily visitors can count returning visitors on multiple days. Vane keeps the export’s local calendar date and only the hostname from referrer URLs. Historical consent and sampling are unknown. <a href="https://usefathom.com/docs/start/measurement">Fathom metric definitions</a>.</p>${fathomTotals(fathom)}${tables}`)
 if(google)return panel('Imported Google Analytics reports',`<p>${count(records.length)} source report rows. Coverage is unknown. Source dates and metric definitions are retained. GA4 users can span days and devices; they are not Vane’s daily cookie-free visitor estimates. GA4 sessions and engagement use the source property’s rules; bounce and engagement rates are fractions between 0 and 1. Universal Analytics bounce rate remains a percentage and duration remains seconds. Revenue keeps its source currency. Independent breakdowns are never summed or blended into Vane’s native event totals. Native report filters do not change the source groupings.</p>${tables}`);
 const history=records.some(r=>r.provider==='plausible'&&!['Plausible.conversions','Plausible.properties'].includes(r.report));const plausible=records.every(r=>r.provider==='plausible');return panel(plausible?(history?'Imported Plausible reports':'Imported Plausible definitions'):'Imported Matomo reports',`<p>${count(records.length)} source report rows. Coverage is unknown. ${plausible?'Plausible source reports retain their original visitors, visits, pageviews, rates, duration and dimension definitions. Dashboard CSVs summarize the exported period under the chosen label date; API reads use the chosen source date. Historical visitor journeys cannot be reconstructed.':'Matomo’s visitors, visits, actions, goal conversions and revenue retain Matomo’s definitions and the source site’s local date.'} Each table is independent: its totals are never added to another breakdown or converted into individual visits. ${plausible?'Revenue retains its source currency':'Revenue uses the confirmed site currency'}; rates and percentages remain source values. Vane’s native event totals are shown separately. The controls above filter native events; these source tables keep the source’s own grouping.</p>${tables}${goals}`)
}
