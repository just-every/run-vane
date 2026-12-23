// The launch day's chart, drawn at site build time from the story's exact data.
// Lines and areas are SVG stretched to their box (non-scaling strokes); dots,
// pins and labels are HTML placed in percent of the same box, so nothing
// distorts at any width.
import { hourly, n, rise } from './data'

const f = (value: number) => +value.toFixed(2)
const at = (x: number, y: number) => `left:${f(x)}%;top:${f(y)}%`

// 03: unique visitors by hour on launch Tuesday, over the dashed line of the day before.
export function hourlyChart() {
  const { tuesday, monday } = hourly, top = 700, last = tuesday.length - 1
  const x = (hour: number) => hour / last * 100, y = (count: number) => 100 - count / top * 100
  const line = (counts: number[]) => 'M' + counts.map((count, hour) => `${f(x(hour))} ${f(y(count))}`).join('L')
  const peak = tuesday.indexOf(Math.max(...tuesday))
  const hours = [[0, '12 am'], [3, '3 am'], [6, '6 am'], [9, '9 am'], [12, '12 pm'], [15, '3 pm'], [18, '6 pm'], [21, '9 pm']] as const
  return '<div class="online-chart"><p class="chart-key"><b>Unique visitors</b><span><i class="key-line"></i>Tue, Oct 13</span><span><i class="key-line key-dashed"></i>Mon, Oct 12</span></p>'
    + '<div class="plot-box"><svg class="plot" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="online-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1d58f0" stop-opacity=".22"/><stop offset="1" stop-color="#1d58f0" stop-opacity="0"/></linearGradient></defs>'
    + `<path d="${line(tuesday)}L100 100L0 100z" fill="url(#online-fill)"/><path d="${line(monday)}" fill="none" stroke="#8fb0f5" stroke-width="2" stroke-dasharray="5 5" vector-effect="non-scaling-stroke"/><path d="${line(tuesday)}" fill="none" stroke="#2556e8" stroke-width="2.4" stroke-linejoin="round" vector-effect="non-scaling-stroke"/></svg>`
    + `<span class="pin-dot" style="${at(x(peak), y(tuesday[peak]))}"></span>`
    + `<p class="pin pin-peak" style="--px:${f(x(peak))}%;--py:${f(y(tuesday[peak]))}%"><span>12 pm · <b class="gold">${tuesday[peak]} visitors</b> · ↑ ${rise(tuesday[peak], monday[peak])}</span></p></div>`
    + `<div class="axis-x">${hours.map(([hour, label]) => `<span style="left:${f(x(hour))}%">${label}</span>`).join('')}</div>`
    + '<p class="chart-note"><span class="note-dot" aria-hidden="true"></span><span class="muted">Oct 13</span> Launch post on Hacker News</p>'
    + `<p class="sr-only">Unique visitors by hour on Tue, Oct 13: ${n(tuesday[8])} at 8 am, ${n(tuesday[9])} at 9 am, ${n(tuesday[peak])} at the 12 pm peak and ${n(tuesday[last])} at 11 pm, against ${n(monday[peak])} at 12 pm the day before.</p></div>`
}
