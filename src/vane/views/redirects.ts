import { escape, field, hidden, operation, panel } from './html'
import type { ViewData } from './types'

export function redirectSettings(data:ViewData) {
 if (!data.site || data.actor.role!=='owner') return ''
 const {site,report}=data
 const connections=(data.proxyConnections??[]).filter(c=>!c.revokedAt && c.mode==='external' && c.siteOrigin===site.origin && c.hostname===new URL(site.origin).hostname)
 const draftForm=connections.length&&report?`<form action="/app/action" method="post">${operation('redirect.draft',site.id)}
  ${hidden('from',report.from)}${hidden('to',report.to)}
  <label>Next.js connection<select name="connectionId">${connections.map(c=>`<option value="${escape(c.id)}">${escape(c.hostname+c.publicPrefix)}</option>`).join('')}</select></label>
  <div class="vane-form-grid">${field('Broken path','source',data.brokenPath??'','required placeholder="/pricng"')}
  ${field('Destination path (optional)','destination','','placeholder="/pricing"')}</div>
  <p class="vane-help">Leave the destination blank to suggest a close match from recorded pageviews in this period.</p><button>Draft redirect</button></form>`
  : '<p>Add a first-party proxy connection on this site’s primary origin and install its self-hosted Next.js setup to publish redirects.</p>'
 const drafts=(data.redirects??[]).map(d=>{
  const connected=connections.some(c=>c.id===d.connectionId)&&d.siteOrigin===site.origin
  const needsNewDraft=d.state==='draft-only'&&d.siteVersion!==site.version
  const ownerChanged=d.approvedBy!==undefined&&d.approvedBy!==data.actor.id
  const form=(action:string,label:string)=>`<form action="/app/action" method="post">${operation(action,site.id)}${hidden('id',d.id)}<button class="vane-secondary">${label}</button></form>`
  const state={'draft-only':'Draft awaiting owner approval',approved:'Approved · awaiting live verification',verified:'Live redirect verified',revoked:'Revoked'}[d.state]
  const reason=d.state==='revoked'?'':ownerChanged?' · Approval ended with ownership transfer':!connected?' · Connection unavailable':needsNewDraft?' · Site settings changed. Prepare a new draft':''
  return `<li id="redirect-${escape(d.id)}"><h3>${escape(d.title)}</h3><p>${state}${reason}.${d.events!==undefined?` ${d.events} recorded 404 events.`:''}</p>
   <dl><dt>Expected effect</dt><dd>${escape(d.effect)}</dd><dt>Guardrail</dt><dd>${escape(d.guardrail)}</dd><dt>Measurement</dt><dd>${escape(d.measurement)}</dd></dl>
   ${connected&&!needsNewDraft&&d.state==='draft-only'?form('redirect.approve','Approve and publish redirect'):''}
   ${connected&&!ownerChanged&&d.state==='approved'?form('redirect.verify','Verify live redirect'):''}
   ${d.state==='approved'||d.state==='verified'?form('redirect.revoke','Revoke redirect'):''}</li>`
 })
 return `<div id="redirects">${panel('Broken URL redirects',`${draftForm}${drafts.length?`<ul class="vane-plain-list">${drafts.join('')}</ul>`:''}`)}</div>`
}
