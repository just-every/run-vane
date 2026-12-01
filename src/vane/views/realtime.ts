import { change, changeHead, changeText, count, escape, panel } from './html'
import type { LiveRow, Realtime } from '../realtime'
import { metroLabel, ownerNamesNote } from './metro-names'

// DASH-001: the real-time view. The server draws it; the view's one nonce'd script fetches this same page every
// 10 seconds and swaps in the fresh #vane-realtime block, so the numbers move without a reload.
const W = 640, H = 160, PAD = 8
const instant = (now: number, timeZone: string) => new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit', timeZoneName: 'short' }).format(now)

function liveTable(title: string, column: string, rows: LiveRow[], note = ''): string {
  if (!rows.length) return panel(title, '<p class="vane-empty">No current visitors now or 30 minutes earlier.</p>')
  return panel(title, `<div class="vane-table-scroll" role="region" aria-label="${escape(title)}" tabindex="0"><table data-live="${escape(title)}"><caption class="vane-sr-only">${escape(title)}</caption><thead><tr><th scope="col">${escape(column)}</th><th scope="col" class="vane-number">Current visitors</th><th scope="col" class="vane-number">30 minutes earlier</th>${changeHead}</tr></thead><tbody>${rows.map(row => `<tr><th scope="row">${metroLabel(row.label, row.place)}</th><td class="vane-number" data-visitors>${count(row.visitors)}</td><td class="vane-number">${count(row.previous)}</td>${change(row.visitors, row.previous)}</tr>`).join('')}</tbody></table></div>${note}`)
}

function minuteChart(live: Realtime, metric: 'visitors' | 'pageviews'): string {
  const visitors = metric === 'visitors'
  const heading = visitors ? 'Visitors online over time' : 'Pageviews per minute'
  const column = visitors ? 'Visitors online' : 'Pageviews'
  const minutes = live.minutes.map(m => ({ label: m.label, value: m[metric], previousLabel: m.previousLabel, previous: visitors ? m.previousVisitors : m.previous }))
  const max = Math.max(0, ...minutes.flatMap(m => [m.value, m.previous])), x = (i: number) => PAD + (i * (W - 2 * PAD)) / 29, y = (v: number) => H - PAD - (max ? (v / max) * (H - 2 * PAD) : 0)
  const line = (values: number[], kind: string) => `<polyline class="${kind}" points="${values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ')}"/>`
  const title = `${heading}, ${minutes[0]!.label} to ${minutes[29]!.label} (${live.timeZone})`
  const titleId = visitors ? 'vane-live-visitors-title' : 'vane-live-chart-title'
  const svg = `<svg class="vane-chart" data-live-series="${metric}" viewBox="0 0 ${W} ${H}" role="img" aria-labelledby="${titleId}"><title id="${titleId}">${escape(title)}</title><line class="vane-chart-axis" x1="0" y1="${H - PAD}" x2="${W}" y2="${H - PAD}"/>${line(minutes.map(m => m.previous), 'vane-chart-compare')}${line(minutes.map(m => m.value), 'vane-chart-line')}${minutes.map((m, i) => `<circle class="vane-chart-point" cx="${x(i).toFixed(1)}" cy="${y(m.value).toFixed(1)}" r="2" data-minute="${escape(m.label)}" data-value="${m.value}"><title>${escape(m.label)}: ${count(m.value)}</title></circle>`).join('')}</svg>`
  const table = `<details class="vane-chart-data" data-live-chart="${metric}"><summary>Data table</summary><div class="vane-table-scroll" role="region" aria-label="${heading}" tabindex="0"><table><caption>${escape(title)}</caption><thead><tr><th scope="col">Minute</th><th scope="col" class="vane-number">${column}</th><th scope="col">30 minutes earlier</th><th scope="col" class="vane-number">${column} then</th>${changeHead}</tr></thead><tbody>${minutes.map(m => `<tr><th scope="row">${escape(m.label)}</th><td class="vane-number" data-minute-${metric}>${count(m.value)}</td><td>${escape(m.previousLabel)}</td><td class="vane-number">${count(m.previous)}</td>${change(m.value, m.previous)}</tr>`).join('')}</tbody></table></div></details>`
  const help = visitors ? 'Completed minutes show how many visitors were active at minute end. The last point shows how many are online now.' : 'The last minute is still running.'
  return panel(heading, `<figure class="vane-chart-figure">${svg}<figcaption><p class="vane-help"><span class="vane-chart-key"></span> last 30 minutes · <span class="vane-chart-key vane-chart-key-compare"></span> the 30 minutes before. Scale 0 to ${count(max)}. ${help}</p></figcaption></figure>${table}`)
}

export function realtimePage(live: Realtime): string {
  const visitors = Number(live.currentVisitors) || 0, then = Number(live.previousCurrentVisitors) || 0
  return `<div id="vane-realtime" data-realtime><p class="vane-help" data-updated>Updated ${escape(instant(live.now, live.timeZone))}. Refreshes every 10 seconds without reloading the page.</p><div class="vane-metrics"><section class="vane-panel"><h2>Current visitors</h2><p class="vane-metric" data-current-visitors aria-live="polite">${count(visitors)}</p><p>${count(then)} 30 minutes earlier · ${changeText(visitors, then)}</p><p class="vane-help">Visitors whose latest page load or engagement ping is under 5 minutes old.</p></section><section class="vane-panel"><h2>Pageviews, last 30 minutes</h2><p class="vane-metric" data-live-pageviews>${count(live.pageviews)}</p><p>${count(live.previousPageviews)} in the 30 minutes before · ${changeText(live.pageviews, live.previousPageviews)}</p><p class="vane-help">Page loads in the current minute and the 29 before it.</p></section></div>${minuteChart(live, 'visitors')}${minuteChart(live, 'pageviews')}<div class="vane-breakdowns">${liveTable('Live pages', 'Page', live.pages)}${liveTable('Live sources', 'Source', live.sources)}${liveTable('Live locations', 'Location', live.locations)}${liveTable('Live US metro areas', 'Metro area', live.metros, live.metros.some((r: LiveRow) => r.metro_name) ? ownerNamesNote(live.metroLabels ?? []) : '')}</div><p class="vane-help">Pages count each current visitor at their latest page load; sources count them under the source of their visit’s first page load; locations count them at the city, region and country of their latest page load. Compared figures are the same window 30 minutes earlier.</p></div>`
}

// The poll asks only this page's own origin (connect-src 'self') with the reader's session.
export const realtimePoll = `let requested = 0, applied = 0
setInterval(async () => {
  const refresh = ++requested
  try {
    const r = await fetch(location.href, {credentials:'same-origin', cache:'no-store'})
    if (!r.ok) return
    const next = new DOMParser().parseFromString(await r.text(), 'text/html').getElementById('vane-realtime')
    const here = document.getElementById('vane-realtime')
    if (!next || !here || refresh < applied) return
    const active = document.activeElement
    const activeChart = active?.closest('details[data-live-chart]')?.dataset.liveChart
    const activeControl = active?.matches('summary') ? 'summary' : '.vane-table-scroll'
    const openCharts = new Set([...here.querySelectorAll('details[data-live-chart][open]')].map(chart => chart.dataset.liveChart))
    for (const chart of next.querySelectorAll('details[data-live-chart]')) {
      chart.open = openCharts.has(chart.dataset.liveChart)
    }
    here.innerHTML = next.innerHTML
    applied = refresh
    if (activeChart) here.querySelector('details[data-live-chart="' + activeChart + '"] ' + activeControl)?.focus({preventScroll:true})
  } catch {}
}, 10000)`
