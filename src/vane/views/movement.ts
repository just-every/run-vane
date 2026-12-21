import { day } from '../core'
import { clock } from '../clock'
import { localDay } from '../visitors'
import { escape, field, hidden, operation, panel, count } from './html'
import type { ViewData } from './types'
import type { Citation } from '../movement'
import type { Annotation } from '../definitions'
const figure=(n:number|null)=>n===null?'unknown':count(n)
function citation(c:Citation):string {
 return `<a href="${escape(c.href)}" rel="noreferrer nofollow">${escape(c.label)}</a>: ${figure(c.then)} → ${figure(c.now)} ${escape(c.unit)} (${figure(c.denominatorThen)} → ${figure(c.denominatorNow)} ${escape(c.denominatorUnit)}).`
}
function noteComparison(current: Annotation[]) {
 const notes = new Map(current.filter(n => n.kind === 'note' && n.id).map(n => [n.id, n]))
 return (saved: Annotation) => {
  if (saved.kind !== 'note') return ''
  if (!saved.id) return ' · No saved note ID. Identity unknown.'
  const now = notes.get(saved.id)
  if (!now) return ' · Absent from the current chart range. It may have moved or been retired.'
  if (now.day === saved.day && now.text === saved.text) return ' · Same day and text on the current chart.'
  return ` · Current chart: ${escape(now.day)} — ${escape(now.text)}`
 }
}

export function movementPanel(data:ViewData):string {
 if(!data.site||data.actor.role!=='owner')return ''
 const r=data.report,today=localDay(clock(),data.site.config.timeZone??'UTC'),to=r.to<today?r.to:today,from=r.from<to?r.from:day(Date.parse(to)-7*86400000),length=Date.parse(to)-Date.parse(from),beforeTo=from,beforeFrom=day(Date.parse(from)-length)
 const form=`<form method="post" action="/app/action">${operation('movement.explain',data.site.id)}<div class="vane-form-grid">${field('Investigation start','from',from,'type="date" required')}${field('Investigation end (excluded)','to',to,'type="date" required')}${field('Compared start','comparedFrom',r.to<=today?r.previousFrom:beforeFrom,'type="date" required')}${field('Compared end (excluded)','comparedTo',r.to<=today?r.previousTo:beforeTo,'type="date" required')}</div><p>Compare 1–31 ended local days with an earlier window of the same length. Vane ranks hypotheses from native observations (imported history is excluded because its collection coverage is unknown), finalized search data and your explicitly connected aggregate sender. Figures stay in this installation; no model or outside service receives them.</p><button>Investigate why numbers moved</button></form>`
 const investigations=data.movement??[]
 const saved=investigations.find(m=>m.from===r.from&&m.to===r.to&&m.comparedFrom===r.previousFrom&&m.comparedTo===r.previousTo)
 const launchIds=(notes:Annotation[])=>JSON.stringify(notes.filter(note=>note.kind==='launch').map(note=>note.id).sort())
 const launchPostsChanged=saved&&launchIds(saved.annotations)!==launchIds(r.annotations??[])
 if(launchPostsChanged)return `<div id="movement">${panel('Investigate the change',`<p>Launch posts in this window changed. Run the investigation again to update the evidence.</p>${form}`)}</div>`
 const latest=saved
 const compareNote = noteComparison(latest ? r.annotations ?? [] : [])
 const time = latest?.snapshot.capturedAt
 const stamp = time ? `<time datetime="${time}">${time.replace('T', ' ').replace('Z', ' UTC')}</time>` : 'time unknown'
 const snapshotHeader = `<h3>Saved investigation · ${stamp}</h3>
  <p>Historical snapshot. Corrections and retirements do not update this evidence. Check <a href="#notes">current chart annotations</a> for these dates. As a current owner, use “Investigate why numbers moved” below to save a fresh investigation.</p>`
 const launchChecks=latest?.launchChecks?.length?`<h3>Launch posts without supporting traffic</h3><ul data-movement-launch-checks>${latest.launchChecks.map(check=>`<li>${citation(check.evidence)} ${escape(check.reason)}</li>`).join('')}</ul>`:''
 const result=latest?`<div data-movement-result="${escape(latest.id)}">${snapshotHeader}<p>Native observations only · imported history excluded.</p><p>${escape(latest.statement)}</p>${latest.hypotheses.length?`<ol>${latest.hypotheses.map(h=>`<li data-movement-category="${escape(h.category)}"><h3>${escape(h.title)}</h3><p>Confidence: ${escape(h.confidence)} · ${escape(h.category.replaceAll('-',' '))}</p><ul>${h.evidence.map(c=>`<li>${citation(c)}</li>`).join('')}</ul><p><strong>What would disprove it:</strong> ${escape(h.disprove)}</p><p>${escape(h.limitation)}</p></li>`).join('')}</ol>`:'<p>No supported hypothesis was found. Missing coverage is not a cause.</p>'}${launchChecks}<h3>What is unknown</h3><ul data-movement-unknown>${latest.unknown.map(u=>`<li>${escape(u)}</li>`).join('')}</ul><h3>Historical annotations · ${escape(latest.timeZone)}</h3><ul data-movement-annotations>${latest.annotations.map(a=>`<li>${escape(a.day)} · ${escape(a.kind)}: ${escape(a.text)}${compareNote(a)}${a.url?` <a href="${escape(a.url)}" rel="noreferrer nofollow">${a.kind==='launch'?'Open post':'Source'}</a>`:''}</li>`).join('')||'<li>No dated annotations in this window.</li>'}</ul>${latest.context.length?`<h3>Calendar context</h3><ul>${latest.context.map(c=>`<li>${escape(c.day)}: ${escape(c.label)}</li>`).join('')}</ul>`:''}</div>`:'<p>No saved investigation for these exact dates and comparison. Choose ended days below.</p>'
 return `<div id="movement">${panel('Investigate the change',`${result}${form}`)}</div>`
}
export function evidencePanel(data:ViewData):string {
 if(!data.agentEvidence||data.actor.role!=='owner')return ''
 return panel('Incoming aggregate evidence',`${data.agentEvidenceToken?`<p>Copy this credential now; it is shown only in this response.</p><pre class="vane-code"><code data-agent-evidence-token>${escape(data.agentEvidenceToken)}</code></pre>`:''}<p>${data.agentEvidence.enabled?'A sender credential is enabled. Creating another revokes the current one.':'Off. No sender can report evidence until you explicitly approve it.'}</p><p>Accept anonymous daily completed orders / checkout attempts, checkout errors / requests and availability failures / checks from your own sender. This credential authenticates that sender; Vane does not independently verify a provider or the figures. No order ID, customer, raw event or visitor field is accepted. No outbound request is made.</p><form method="post" action="/app/action">${operation('movement.evidence.configure',data.site.id)}${hidden('enabled','on')}<label class="vane-check"><input type="checkbox" name="confirm" required> I approve receiving anonymous daily aggregates from my chosen sender</label><button>${data.agentEvidence.enabled?'Rotate evidence credential':'Enable aggregate evidence'}</button></form>${data.agentEvidence.enabled?`<form method="post" action="/app/action">${operation('movement.evidence.configure',data.site.id)}${hidden('enabled','off')}<button class="vane-secondary">Revoke evidence credential</button></form>`:''}`)
}
