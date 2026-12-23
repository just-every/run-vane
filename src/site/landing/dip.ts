// 04 · Wed, Oct 14, 9:00 am: the morning check of the day before. A page that
// had pageviews on each earlier Tuesday sent none; the owner asks Vane to look,
// puts the script back and has it verified.
import { tag } from './data'
import { icons } from './icons'
import { bend, card, head, trailDot } from './parts'

const log = [
  ['red', '9:00 am', '/wholesale sent no pageview on Tue, Oct 13, while the rest of the site sent 8,204'],
  ['blue', '9:20 am', 'You start an investigation. Vane reads the page: its script is missing'],
  ['gold', '9:45 am', 'You put the script back and publish the page'],
  ['green', '9:50 am', `You open the page once. Vane verifies: script found, pageview received <span class="tick-green">${icons.tick}</span>`],
] as const

// The days the check compares: the same weekday in the weeks before (at least four), then the day it judged.
const tuesdays = ['Sep 15', 'Sep 22', 'Sep 29', 'Oct 6']
const days = `<ol class="tuesdays">${tuesdays.map(day => `<li><span class="state-check">${icons.check}</span><b>${day}</b><span>sent</span></li>`).join('')}<li class="silent"><span class="ring-red" aria-hidden="true"></span><b>Oct 13</b><span>none</span></li></ol>`

const morning = card('The tracking check on Wed, Oct 14', '<header class="why-head"><p class="why-label">Tracking check</p><p class="agent-pill">Silent page</p></header><h3 class="why-title">/wholesale went silent</h3>'
  + `<p class="chart-unit">pageviews on each Tuesday</p>${days}<ol class="log">${log.map(([tone, time, text]) => `<li class="log-${tone}"><span class="log-dot" aria-hidden="true"></span><p><b class="log-time">${time}</b><span class="sep">·</span><span>${text}</span></p></li>`).join('')}</ol>`, 'card-why')

const fix = `<figure class="code-card" aria-label="The script, put back on the page"><p>/wholesale</p><pre><code>+ ${tag}</code></pre></figure>`

export const dip = () => `<section class="story dip" id="dip" aria-labelledby="dip-title"><div class="col dip-grid">${morning}`
  + `<header class="story-head">${head('dip', 'Wed, Oct 14 · 9:00 am', 'A page went silent. <br>Vane noticed.', 'After four weeks Vane knows your usual week. Each morning it checks the day before for pages and goals that stopped, and helps you find the cause. The fix stays in your hands.')}</header>${fix}</div>`
  + `${trailDot(410, 'hollow', 'dot-dip')}${bend(420, 'dip-card')}${bend(430, 'dip-out')}${bend(440, 'dip-low')}</section>`
