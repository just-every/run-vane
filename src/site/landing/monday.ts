// 02 · Mon, Sep 14, four weeks before the launch: the old reports, the script
// and the goals, each stamped with the time it finished; the trail carries a
// gold dot over each time.
import { tag } from './data'
import { icons } from './icons'
import { bend, card, check, head, trailDot } from './parts'

const reviewed = [['Report rows checked', '184'], ['Goals found, for you to review', '3'], ['Applied by', 'Owner'], ['Undo', 'available']]
const importCard = card('Import from Plausible, reviewed and applied', '<h3>Bring your old reports.</h3><p class="file-chip"><span>Plausible dashboard export</span><span class="muted">.zip</span></p>'
  + `<ul class="rows">${reviewed.map(([label, value]) => `<li>${check(label)}<strong>${value}</strong></li>`).join('')}</ul>`
  + '<p class="imported-note"><span class="grey-dot" aria-hidden="true"></span>Shown apart from live counts, labelled as imported</p>', 'card-step')

const scriptCard = card('The script, added', `<h3>Add the script.</h3><pre class="snippet"><code>${tag}</code></pre>`
  + `<ul class="rows rows-loose"><li>${check('Plugin for WordPress and WooCommerce')}</li><li>${check('Template for Google Tag Manager')}</li><li><span class="state-dot" aria-hidden="true"></span><span>First page load</span><strong>10:42 am</strong></li></ul>`, 'card-step')

const goalRows = [[icons.user, 'Signup · visit to /welcome', 'page'], [icons.cart, 'Subscribed · revenue in USD', 'event'], [icons.outbound, 'Outbound links', 'switched on'], [icons.file, 'File downloads', 'switched on'], [icons.warning, '404 page', 'one tag on it']]
const goalsCard = card('Goals, named', `<h3>Name your goals.</h3><ul class="goal-rows">${goalRows.map(([icon, text, tag]) => `<li>${icon}<span>${text}</span><span class="tag">${tag}</span></li>`).join('')}</ul>`, 'card-step')

const step = (order: number, time: string, what: string, drawing: string) => `<li class="setup-step">${trailDot(order, 'gold')}<p class="time-chip"><b>${time}</b><span class="sep">·</span>${what}</p>${drawing}</li>`

export const monday = () => `<section class="story monday" id="before-launch" aria-labelledby="before-launch-title">${bend(200, 'in')}<div class="col">`
  + `<header class="story-head center">${head('before-launch', 'Mon, Sep 14 · Before the launch', 'Ready before launch day.', 'Put Vane in your own Cloudflare account, bring your old reports, add one script and name the goals that matter. The owner decides what is counted.')}</header>`
  + `<div class="setup-wrap">${bend(205, 'setup-left')}<ol class="setup">${step(210, '9:20 am', 'reports imported', importCard)}${step(220, '10:42 am', 'first page load', scriptCard)}${step(230, '11:05 am', 'goals approved', goalsCard)}</ol>${bend(240, 'setup-right')}</div>`
  + '<p class="setup-note">Google Analytics, Matomo, Fathom and Umami reports move in too. Some exports hold every day, others one day or one period at a time; the guides for <a href="/docs/move-from-google-analytics">Google Analytics</a>, <a href="/docs/move-from-plausible">Plausible</a> and <a href="/docs/history">the others</a> say which.</p></div>'
  + `${bend(245, 'monday-turn')}${bend(250, 'monday-out')}</section>`
