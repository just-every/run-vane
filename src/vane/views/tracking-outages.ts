import type { TrackingOutage } from '../tracking-outages'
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
  const windows = data.trackingOutages.map(outage => {
    const range = outageRange(outage, zone)
    return `<tr><th scope="row">${escape(range)}</th><td><form action="/app/action" method="post">${operation('tracking-outage.remove', siteId)}${hidden('id', outage.id)}<button type="submit" class="vane-secondary" aria-label="Remove tracking outage ${escape(range)}">Remove</button></form></td></tr>`
  }).join('')
  return `<section class="vane-panel" id="tracking-outages"><h2>Tracking outages</h2>
    <p>Record when this site, or a part of it, lost tracking. Times are in ${escape(zone)}. Any hour touched by an outage appears as a coverage gap in goal conversions. Totals keep what was counted. A comparison with Google Analytics or Plausible leaves out every day the outage touches, so for whole days end at 00:00 of the next one.</p>
    <form action="/app/action" method="post" class="vane-filter">${operation('tracking-outage.record', siteId)}${hidden('clock', 'site')}
      ${field(`Outage starts (${zone})`, 'start', '', 'type="datetime-local" required')}
      ${field(`Outage ends (${zone})`, 'end', '', 'type="datetime-local" required')}
      <button type="submit">Record tracking outage</button>
    </form>
    ${windows ? `<table><caption>Recorded tracking outages</caption><thead><tr><th scope="col">Outage (${escape(zone)})</th><th scope="col">Action</th></tr></thead><tbody>${windows}</tbody></table>` : ''}
  </section>`
}
