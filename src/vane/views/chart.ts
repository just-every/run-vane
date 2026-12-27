import { importRangeLabels } from './import-ranges'
import { bucketText, change, changeHead, count, escape, hourText, money, monthDay, shortDay, usDay, usRange, zoneName } from './html'
import { duration, percent } from './tables'
import { METRICS, type Bucket, type Metric } from '../series'
import { bucketKey, INTERVALS, type Interval } from '../periods'
import type { Annotation } from '../definitions'
import type { VariationDay } from '../explain'
import type { TrackingOutage } from '../tracking-outages'
import { outageRange } from './tracking-outages'
// DASH-002: the main chart is a server-drawn line of the chosen metric per bucket, with its data table:
// every bucket's figures in a captioned table that a screen reader can read in place of the drawing.
// The plot stretches to its card (preserveAspectRatio none, fixed height); strokes and dots keep their size with
// non-scaling strokes, and the axis labels are HTML beside it, so no text is ever drawn scaled.
const W = 1000, H = 220, TOP = 12, BOTTOM = 8
// METRIC-004: a visit-definition version changes visits, bounce rate and visit duration, so it annotates those charts.
const VISIT_METRICS: Metric[] = ['visits', 'bounceRate', 'duration']
type ChartBucket = Omit<Bucket, 'conversions' | 'revenue'> & { conversions: number | null; revenue: number | null }
const COVERAGE_GAP = 'Coverage gap'
const shown = (metric: Metric, value: number | null, currency = 'USD') => value === null ? '—' : metric === 'bounceRate' ? percent(value) : metric === 'duration' ? duration(value) : metric === 'revenue' ? money(value, currency) : count(value)
const compact = (metric: Metric, value: number, currency: string) => metric === 'bounceRate' ? `${value}%` : metric === 'duration' ? duration(value) : metric === 'revenue' ? money(value, currency).replace(/\.00$/, '') : value >= 1000 ? `${Number((value / 1000).toFixed(1))}K` : String(value)
// Four even steps up to a round top (1 to 8 times a power of ten); counts step by whole numbers.
function scaleTop(max: number, whole: boolean): number {
  if (!max) return whole ? 4 : 1
  const raw = max / 4, power = 10 ** Math.floor(Math.log10(raw)), step = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].map(f => f * power).find(s => s >= raw)!
  return (whole ? Math.max(1, Math.ceil(step)) : step) * 4
}
// A range holding today has a day still running (the report's like-with-like cut), which no baseline can judge yet.
export const runningDay = (report: any): string | null => report.running?.day ?? null
// REPORT-003: the finished days the day-of-week baseline judged outside normal variation, by the first metric that left it.
export function flaggedDays(report: any): Map<string, { metric: string; value: number; low: number; high: number }> {
  const flagged = new Map<string, { metric: string; value: number; low: number; high: number }>(), running = runningDay(report)
  for (const day of (report.explain?.variation ?? []) as VariationDay[]) {
    if (day.day === running) continue
    const out = Object.entries(day.metrics ?? {}).find(([, interval]) => !interval.within)
    if (out) flagged.set(day.day, { metric: out[0], ...out[1] })
  }
  return flagged
}
const judgedNames: Record<string, string> = { visitors: 'unique visitors', visits: 'visits', pageviews: 'pageviews' }

export function chartPanel(report: any, companions = ''): string {
  const currency: string = report.revenue?.currency ?? 'USD'
  const metric = report.metric as Metric, interval = report.interval as Interval, buckets: ChartBucket[] = report.series ?? [], before: ChartBucket[] = report.previousSeries ?? []
  // A Monday or month key can be outside the range. Name the actual
  // included dates on the point and its row, on each side independently.
  const labels = (series: ChartBucket[], from: string, to: string) => series.map((b, i) =>
    escape(interval === 'week' || interval === 'month'
      ? usRange(i === 0 ? from : b.key, series[i + 1]?.key ?? to)
      : bucketText(interval, b.label)))
  const dates = labels(buckets, report.from, report.to), thenDates = labels(before, report.previousFrom, report.previousTo)
  // DASH-008: the compared period is overlaid bucket by bucket (its first bucket beside the range's first), as a dashed line.
  // Equal local cutoff times can fall in different slots (unequal ranges,
  // partial weeks, or a clock change in just one of the two periods).
  const now = report.running ? buckets.findIndex(b => b.key === report.running.bucket) : -1
  // A clock jump at midnight can put the cutoff before the first bucket.
  const prior = report.running?.thenBucket == null ? now : before.findIndex(b => b.key === report.running.thenBucket)
  const ahead = (i: number, compared = false) => now >= 0 && i > (compared ? prior : now)
  const values = buckets.map((b, i) => ahead(i) ? null : b[metric] as number | null)
  const then = before.map((b, i) => ahead(i, true) ? null : b[metric] as number | null)
  const max = Math.max(0, ...values.map(v => v ?? 0), ...then.map(v => v ?? 0))
  const top = scaleTop(max, !['bounceRate', 'duration', 'revenue'].includes(metric))
  const slots = Math.max(buckets.length, before.length), x = (i: number) => slots < 2 ? W / 2 : (i * W) / (slots - 1)
  const y = (v: number) => H - BOTTOM - (v / top) * (H - TOP - BOTTOM)
  // COVERAGE-001: shade the hours with missing goal coverage. The compared series has its own times and markers.
  // Without a goal there is no coverage to miss.
  const uncounted = (compared: boolean) => Boolean((compared ? report.previousNotMeasured : report.notMeasured)?.conversions)
  const gaps = (series: ChartBucket[], compared = false) => series.map((bucket, i) => {
    if (ahead(i, compared) || bucket.conversions !== null || uncounted(compared)) return ''
    const half = W / Math.max(1, slots - 1) / 2
    const left = Math.max(0, x(i) - half), right = Math.min(W, x(i) + half)
    return `<rect class="vane-chart-outage${compared ? ' vane-chart-outage-compared' : ''}" x="${left}" width="${right-left}" y="${compared ? H - BOTTOM - 5 : 0}" height="${compared ? 5 : H - BOTTOM}" data-bucket="${escape(bucket.label)}"><title>${COVERAGE_GAP}${compared ? ' (compared period)' : ''} · ${escape(bucketText(interval, bucket.label))}</title></rect>`
  }).join('')
  const bands = metric === 'conversions' ? gaps(buckets) + gaps(before, true) : ''
  const coverageNotes = (outages: TrackingOutage[] = [], compared = false) => outages.map(outage =>
    `<li><strong>${COVERAGE_GAP}${compared ? ' (compared period)' : ''}</strong> · ${escape(outageRange(outage, report.timeZone))}</li>`).join('')
  const outageNotes = coverageNotes(report.trackingOutages) + coverageNotes(report.previousTrackingOutages, true)
  const coverage = outageNotes ? `<ul class="vane-chart-coverage" id="vane-chart-coverage" aria-label="Tracking outages">${outageNotes}</ul>` : ''
  // Missing coverage, bounce rate or duration breaks the relevant line.
  const runs = (series: (number | null)[]) => { const all: [number, number][][] = [[]]; series.forEach((v, i) => v === null ? all.push([]) : all[all.length - 1]!.push([x(i), y(v)])); return all.filter(r => r.length) }
  const points = (run: [number, number][]) => run.map(([px, py]) => `${px.toFixed(1)},${py.toFixed(1)}`).join(' ')
  const line = (series: (number | null)[], kind: string) => runs(series).map(r => `<polyline class="${kind}" points="${points(r)}"/>`).join('')
  // The bucket still running ends the line with a dashed segment: its figure is only what has arrived so far.
  const running = now > 0 && values[now - 1] !== null && values[now] !== null
  const settled = running ? values.map((v, i) => i === now ? null : v) : values
  const tail = running ? `<polyline class="vane-chart-running" points="${x(now - 1).toFixed(1)},${y(values[now - 1]!).toFixed(1)} ${x(now).toFixed(1)},${y(values[now]!).toFixed(1)}"/>` : ''
  const area = runs(settled).map(r => `<path class="vane-chart-area" d="M${r[0]![0].toFixed(1)},${H - BOTTOM} L${points(r).replace(/ /g, ' L')} L${r[r.length - 1]![0].toFixed(1)},${H - BOTTOM} Z"/>`).join('')
  // DASH-009: every annotation marks the chart, except a definition version outside the visit metrics.
  const notes: Annotation[] = (report.annotations ?? []).filter((note: Annotation) => note.kind !== 'definition' || VISIT_METRICS.includes(metric))
  const marks = notes.map(note => { const i = buckets.findIndex(b => b.key === bucketKey(interval, note.day, report.from, report.timeZone)); return i < 0 ? '' : `<line class="vane-chart-annotation" x1="${x(i).toFixed(1)}" y1="0" x2="${x(i).toFixed(1)}" y2="${H - BOTTOM}" data-annotation="${escape(note.day)}"><title>${escape(usDay(note.day))}: ${escape(note.text)}</title></line>` }).join('')
  const annotations = notes.length ? `<ul class="vane-annotations" aria-label="Chart annotations">${notes.map(note => `<li data-annotation-day="${escape(note.day)}" data-annotation-kind="${escape(note.kind)}"><time datetime="${escape(note.day)}">${escape(usDay(note.day))}</time> ${note.site ? `${escape(note.site)}: ` : ''}${escape(note.text)}${note.kind === 'definition' ? ' <a href="/methodology#visits">Definition</a>' : ''}</li>`).join('')}</ul>` : ''
  // REPORT-003: a day outside its weekday's normal variation is marked coral on a daily chart.
  const flagged = interval === 'day' ? flaggedDays(report) : new Map()
  const dot = (i: number, v: number, kind: string) => `<line class="${kind}" x1="${x(i).toFixed(1)}" y1="${y(v).toFixed(1)}" x2="${x(i).toFixed(1)}" y2="${y(v).toFixed(1)}"/>`
  const unit = INTERVALS[interval].toLowerCase().replace(/ \(.*\)/, '')
  const title = `${METRICS[metric]} by ${unit}, ${usRange(report.from, report.to)} compared with ${usRange(report.previousFrom, report.previousTo)} (${zoneName(report.timeZone)})`
  const grid = [1, 2, 3, 4].map(n => `<line class="vane-chart-grid" x1="0" y1="${y((top * n) / 4).toFixed(1)}" x2="${W}" y2="${y((top * n) / 4).toFixed(1)}"/>`).join('')
  const svg = `<svg class="vane-chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-labelledby="vane-chart-title"${coverage ? ' aria-describedby="vane-chart-coverage"' : ''}><title id="vane-chart-title">${escape(title)}</title><defs><linearGradient id="vane-chart-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1d58f0" stop-opacity=".16"/><stop offset="1" stop-color="#1d58f0" stop-opacity="0"/></linearGradient></defs>${bands}${grid}<line class="vane-chart-axis" x1="0" y1="${H - BOTTOM}" x2="${W}" y2="${H - BOTTOM}"/>${marks}${area}${line(then, 'vane-chart-compare')}${line(settled, 'vane-chart-line')}${tail}${then.map((v, i) => v === null ? '' : `${dot(i, v, v === values[i] ? 'vane-chart-compare-dot is-overlap' : 'vane-chart-compare-dot')}<circle class="vane-chart-compare-point" cx="${x(i).toFixed(1)}" cy="${y(v).toFixed(1)}" r="6" data-bucket="${escape(before[i]!.label)}" data-value="${v}"><title>${thenDates[i]} (compared): ${escape(shown(metric, v))}</title></circle>`).join('')}${values.map((v, i) => { if (v === null) return ''; const flag = flagged.get(buckets[i]!.key); return `${dot(i, v, flag ? 'vane-chart-dot vane-chart-flag' : 'vane-chart-dot')}<circle class="vane-chart-point" cx="${x(i).toFixed(1)}" cy="${y(v).toFixed(1)}" r="6" data-bucket="${escape(buckets[i]!.label)}" data-value="${v}"${flag ? ' data-flag="outside"' : ''}><title>${dates[i]}: ${escape(shown(metric, v))}${flag ? `; ${escape(judgedNames[flag.metric] ?? flag.metric)} outside normal variation` : ''}</title></circle>` }).join('')}</svg>`
  // HTML axes: space longer labels farther apart and keep the running
  // bucket's label in place of a nearby tick.
  const yAxis = `<div class="vane-chart-y" aria-hidden="true">${[4, 3, 2, 1, 0].map(n => `<span>${escape(compact(metric, (top * n) / 4, currency))}</span>`).join('')}</div>`
  const showMinutes = interval === 'hour' && buckets.some(b => b.label.slice(14, 16) !== '00')
  const showDay = interval === 'hour' && buckets[0]?.label.slice(0, 10) !== buckets.at(-1)?.label.slice(0, 10)
  const labelLimit = showMinutes || interval === 'week' ? 5 : interval === 'month' ? 7 : 6
  const every = Math.max(1, Math.ceil((slots - 1) / (labelLimit - 1)))
  const xLabel = (b: ChartBucket, i: number) => {
    if (i !== now && (i % every || (now >= 0 && Math.abs(i - now) < every))) return ''
    if (interval === 'hour') return escape(hourText(b.label)) + (showDay ? `<br>${escape(monthDay(b.label))}` : '')
    if (interval === 'month') return escape(bucketText(interval, b.label)).replace(' ', '<br>')
    if (interval === 'week') return `From<br>${escape(monthDay(i === 0 ? report.from : b.key))}`
    return escape(shortDay(b.key)).replace(', ', '<br>')
  }
  // Reserve the comparison-only positions, just as the SVG and table do.
  const xAxis = `<div class="vane-chart-x" aria-hidden="true">${Array.from({ length: slots }, (_, i) => {
    const b = buckets[i]
    return b ? `<span${flagged.has(b.key) ? ' class="is-flagged"' : ''}>${xLabel(b, i)}${i === now ? '<br>so far' : ''}</span>` : '<span></span>'
  }).join('')}</div>`
  const cutoff = now < 0 ? '' : report.running.skippedTime
    ? ' The compared clock skipped this time. Its line stops just before the clock change.'
    : ' Each line stops at the same local time on its last day.'
  const scale = `<p class="vane-help">Scale 0 to ${escape(shown(metric, top, currency))}.${cutoff}${interval === 'hour' ? ' Hours run from the start of the first site day. The table shows local times and their zones. Imported history has no time of day and appears in daily, weekly and monthly charts.' : interval === 'week' ? ' Weeks start on Monday. The first and last weeks are cut to the range.' : interval === 'month' ? ' The first and last months are cut to the range.' : ''}</p>`
  // Keep the plotted figures and their dates together even on a narrow screen.
  const compareCounts = metric === 'pageviews' || metric === 'visitors' || metric === 'visits'
  const others = (Object.keys(METRICS) as Metric[]).filter(m => m !== metric)
  const heading = (m: Metric) => `<th scope="col" class="vane-number">${escape(METRICS[m])}</th>`
  const head = `${heading(metric)}<th scope="col">Compared with</th><th scope="col" class="vane-number">${escape(METRICS[metric])} then</th>${compareCounts ? changeHead : ''}${others.map(heading).join('')}`
  const cell = (m: Metric, b: ChartBucket | undefined, i: number, compared = false) =>
    !b || ahead(i, compared) ? '—' : m === 'conversions' && b.conversions === null && !uncounted(compared) ? COVERAGE_GAP : escape(shown(m, b[m], currency))
  const body = Array.from({ length: slots }, (_, i) => {
    const b = buckets[i], c = before[i]
    // A missing partner or a future hour has no delta. A measured zero does.
    const delta = !compareCounts ? '' : values[i] == null || then[i] == null
      ? '<td class="vane-number">—</td>' : change(values[i], then[i])
    const value = (m: Metric) => `<td class="vane-number"${b ? ` data-metric="${m}"` : ''}>${cell(m, b, i)}</td>`
    return `<tr><th scope="row">${dates[i] ?? '—'}</th>${value(metric)}<td>${thenDates[i] ?? '—'}</td><td class="vane-number"${c ? ' data-compare="1"' : ''}>${cell(metric, c, i, true)}</td>${delta}${others.map(value).join('')}</tr>`
  }).join('')
  const legend = `<p class="vane-help vane-chart-dates"><span><span class="vane-chart-key"></span> ${escape(usRange(report.from, report.to))}</span><span><span class="vane-chart-key vane-chart-key-compare"></span> compared with ${escape(usRange(report.previousFrom, report.previousTo))}${report.weekdays ? ', matching weekdays' : ''}</span></p>`
  const cadence = { hour: 'hourly', day: 'daily', week: 'weekly', month: 'monthly' }[interval]
  const pairing = buckets.length === before.length ? '' : `<p class="vane-help">The chart pairs ${cadence} intervals from the start (${buckets.length} here, ${before.length} in the comparison). The axis shows this period. See both dates in Data table and notes.</p>`
  const table = `<details class="vane-chart-data"><summary>Data table and notes</summary>${scale}<p class="vane-help">Visitors are each bucket’s daily unique visitors summed over its days (an hour counts its distinct visitor hashes). A visit, its bounce and its duration belong to the bucket of its first page load; pageviews and goal conversions count where they happened. Revenue counts in the bucket of the page load it was sent on, in the site currency.</p><div class="vane-table-scroll" role="region" aria-label="Chart data" tabindex="0"><table><caption>${escape(title)}</caption><thead><tr><th scope="col">${escape(INTERVALS[interval].replace(/ \(.*\)/, ''))}</th>${head}</tr></thead><tbody>${body}</tbody></table></div></details>`
  // The first flagged day, with its value against the compared bucket beside it.
  const firstFlag = buckets.findIndex(b => flagged.has(b.key)), flagValue = firstFlag < 0 ? null : values[firstFlag], flagThen = firstFlag < 0 ? null : then[firstFlag]
  const callout = firstFlag < 0 || flagValue === null ? '' : `<p class="vane-chart-callout" data-flag-day="${escape(buckets[firstFlag]!.key)}"><strong>${escape(shortDay(buckets[firstFlag]!.key))}</strong> ${escape(shown(metric, flagValue, currency))}${flagThen ? ` <span>${flagValue < flagThen ? '↓' : '↑'} ${escape(Math.abs(Math.round(((flagValue - flagThen) / flagThen) * 100)))}% against the compared day</span>` : ''} · outside normal variation</p>`
  return `<section class="vane-panel vane-chart-panel"><div class="vane-chart-head"><h2>${escape(METRICS[metric])}</h2>${legend}</div>${callout}<figure class="vane-chart-figure"><div class="vane-plot">${yAxis}<div class="vane-plot-area">${svg}${xAxis}</div></div>${pairing||coverage||annotations||report.importedRanges?.length ? `<figcaption>${pairing}${coverage}${annotations}${importRangeLabels(report)}</figcaption>` : ''}</figure><div class="vane-chart-foot">${companions}${table}</div></section>`
}
