import { localMinute, NOTE_LENGTH, type TrackingOutage } from '../tracking-outages'
import { escape, field, hidden, operation } from './html'
import type { ViewData } from './types'

export function outageRange(outage: TrackingOutage, timeZone: string): string {
  const format = new Intl.DateTimeFormat('en-US', {
    timeZone, month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
  })
  return `${format.format(outage.start_at)} – ${format.format(outage.end_at)}`
}

export function trackingOutageSettings(data: ViewData): string {
  if (!data.trackingOutages) return ''
  const siteId = data.site.id, zone = data.site.config.timeZone ?? 'UTC'
  const fields = (start = '', end = '', note = '') => `${field(`Outage starts (${zone})`, 'start', start, 'type="datetime-local" required')}
      ${field(`Outage ends (${zone})`, 'end', end, 'type="datetime-local" required')}
      ${field('Note for your team (optional)', 'note', note, `maxlength="${NOTE_LENGTH}"`)}`
  const windows = data.trackingOutages.map(outage => {
    const range = outageRange(outage, zone)
    return `<tr><th scope="row">${escape(range)}</th><td>${escape(outage.note ?? '')}</td><td><details><summary aria-label="Correct tracking outage ${escape(range)}">Correct</summary><form action="/app/action" method="post" class="vane-filter">${operation('tracking-outage.correct', siteId)}${hidden('id', outage.id)}${hidden('clock', 'site')}
      ${fields(localMinute(outage.start_at, zone), localMinute(outage.end_at, zone), outage.note ?? '')}
      <button type="submit">Save correction</button></form></details>
      <form action="/app/action" method="post">${operation('tracking-outage.remove', siteId)}${hidden('id', outage.id)}<button type="submit" class="vane-secondary" aria-label="Remove tracking outage ${escape(range)}">Remove</button></form></td></tr>`
  }).join('')
  return `<section class="vane-panel" id="tracking-outages"><h2>Tracking outages</h2>
    <p>Record when this site, or a part of it, lost tracking. Times are in ${escape(zone)}. Any hour touched by an outage appears as a coverage gap in goal conversions. Totals keep what was counted. A comparison with Google Analytics or Plausible leaves out every day the outage touches, for all addresses of the site, so for whole days end at 00:00 of the next one. If one address of several lost its tag, a note on the chart says so and leaves the days of the others in.</p>
    <p>If you learn later when it really began or ended, correct it here. Reports, shared pages and mails show the times. The note stays on this page and in your backups.</p>
    <form action="/app/action" method="post" class="vane-filter">${operation('tracking-outage.record', siteId)}${hidden('clock', 'site')}
      ${fields()}
      <button type="submit">Record tracking outage</button>
    </form>
    ${windows ? `<div class="vane-table-scroll" role="region" aria-label="Tracking outages on record" tabindex="0"><table><caption>Recorded tracking outages</caption><thead><tr><th scope="col">Outage (${escape(zone)})</th><th scope="col">Note</th><th scope="col">Action</th></tr></thead><tbody>${windows}</tbody></table></div>` : ''}
  </section>`
}
