import { resendAnchor, type GrowthOpportunity } from '../agent/brief-view'
import { escape, hidden, operation, panel, shortDay, timeOfDay } from './html'
import { localDay } from '../visitors'
const LABELS:Record<string,string>={entries:'Entry visits',exits:'Exit visits',visits:'Visits',conversions:'Converting visits',rate:'Conversion rate (%)',siteRate:'Site conversion rate (%)',measured:'Measured page loads',lcpMilliseconds:'LCP at the 75th percentile (ms)',peerVisits:'Peer visits',peerConversions:'Converting peer visits',peerRate:'Peer conversion rate (%)',clicks:'Search clicks',impressions:'Search impressions',position:'Average search position',ctr:'Search click-through fraction',entered:'Visits entering the prior step',reached:'Visits reaching this step'}
import type { ViewData } from './types'
function opportunity(o:GrowthOpportunity,siteId:string) {
 const resend=o.resend
 const plan=resend?`<p>Suggested send time <time datetime="${new Date(resend.sendAt).toISOString()}">${escape(shortDay(localDay(resend.sendAt,resend.timeZone)))}, ${escape(timeOfDay(resend.sendAt,resend.timeZone))} (${escape(resend.timeZone)})</time></p><p>${escape(resend.audience)}</p><p class="vane-help">Local draft awaiting owner review.</p>`:''
 return `<li${resend?` id="${escape(resendAnchor(o.draftId))}"`:''}><h4>${escape(o.title)}</h4><dl>${Object.entries(o.figures).map(([k,v])=>`<dt>${escape(LABELS[k]??k)}</dt><dd>${escape(v)}</dd>`).join('')}</dl>${plan}<a href="${escape(o.evidence)}">Review source figures</a> · <a href="${escape(o.draft)}">Review local draft</a><form action="/app/action" method="post">${operation('agent.dismiss',siteId)}${hidden('type',o.type)}<button class="vane-secondary" type="submit">Dismiss ${escape(o.type)}</button></form></li>`
}
export function growthPanel(data:ViewData){
 if(data.actor.role!=='owner'||!data.site)return '';
 const siteId=data.site.id
 return panel('Weekly growth briefs',`<p>Each ended Monday-to-Monday week creates local drafts only. Figures support hypotheses, not predicted lift. Search needs at least 100 impressions and position 4–20. Slow pages have LCP above 2,500 ms and convert below measured faster pages with at least five visits each.</p>${(data.growth??[]).map(b=>`<article><h3>${escape(b.from)} to ${escape(b.to)} (end exclusive)</h3><p>${escape(b.coverage)}</p>${b.shortfall?`<p>${escape(b.shortfall)}</p>`:''}<ul>${b.opportunities.map((o:GrowthOpportunity)=>opportunity(o,siteId)).join('')}</ul></article>`).join('')||'<p>No ended-week brief yet. The next scheduled check prepares one.</p>'}`)
}
