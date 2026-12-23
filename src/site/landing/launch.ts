// 03 · Tue, Oct 13: the launch lands. The alert in #marketing, then the day's
// report: visitors by hour against the day before, and where they came from.
import { hourlyChart } from './charts'
import { hackerNews, launchPost, n, now, site, today } from './data'
import { icons, swallow } from './icons'
import { bend, card, head, trailDot } from './parts'

// The alert as Vane words it in a chat: what crossed the usual range, the count and the range.
const slack = card('The alert in Slack', `<p class="channel"><span class="channel-hash">${icons.hash}</span>#marketing</p><div class="message"><span class="avatar">${swallow(34)}</span><div><p><strong>Vane</strong> <span class="muted">9:41 am</span></p>`
  + '<p>Juniper Coffee: Visitors above the usual range for the weekday and hour</p><p class="muted-line">Value: 214; bound: 84 to 132.</p></div></div>', 'card-slack')

// Unique visitors for the day; sources and countries each count a visitor once, a page counts everyone who opened it.
const lists = [
  ['sources', 'Sources', [['Hacker News', hackerNews.today], ['Google', 1288], ['Direct', 702], ['Newsletter', 540], ['Reddit', 378]]],
  ['pages', 'Top pages', [[launchPost, 3206], ['/pricing', 1140], ['/', 866]]],
  ['countries', 'Countries', [['United States', 2502], ['Germany', 433], ['United Kingdom', 385]]],
] as const
// A page path too long for a narrow list breaks after a slash, never inside a name.
const breakable = (name: string) => name.replace(/(.)\//g, '$1/<wbr>')
const list = ([id, title, rows]: typeof lists[number]) => {
  const top = rows[0][1]
  return `<section class="breakdown" id="launch-${id}" role="tabpanel" aria-labelledby="launch-tab-${id}"><h3>${title}</h3><ul class="bars">${rows.map(([name, value]) => `<li><span class="bar-name">${breakable(name)}</span><span class="bar-value">${n(value)}</span><span class="bar-track"><span style="width:${(value / top * 75).toFixed(1)}%"></span></span></li>`).join('')}</ul></section>`
}
const tabs = `<div class="tabs" role="tablist" aria-label="Breakdowns">${lists.map(([id, title], i) => `<button type="button" role="tab" id="launch-tab-${id}" aria-controls="launch-${id}" aria-selected="${i === 0}">${title.replace('Top pages', 'Pages')}</button>`).join('')}</div>`

const day = card(`${site} on Tue, Oct 13`, `<header class="live-head"><p><strong>${site}</strong> · Tue, Oct 13</p><p class="live"><span class="live-dot" aria-hidden="true"></span>${now} visitors now</p></header>${hourlyChart()}`
  + `<div class="breakdowns">${tabs}${lists.map(list).join('')}</div><p class="day-total">${n(today)} visitors today</p>`, 'card-live')

export const launch = () => `<section class="story launch" id="launch-day" aria-labelledby="launch-day-title"><div class="col">`
  + `<div class="launch-top"><header class="story-head">${head('launch-day', 'Tue, Oct 13 · Launch day', 'Watch the launch land.', 'See who is on your site now, which pages they read and where they came from. Set an alert, and Vane tells you within minutes when traffic leaves its usual range.')}</header>${slack}${trailDot(310, 'hollow', 'dot-launch')}</div>${day}</div>`
  + `${bend(320, 'launch-card')}${bend(330, 'launch-out')}</section>`

// On a phone the three lists become tabs; without script all three stay listed.
export const tabsScript = "document.querySelectorAll('.breakdowns').forEach(box=>{const tabs=[...box.querySelectorAll('[role=tab]')];box.classList.add('tabbed');const show=tab=>tabs.forEach(t=>{const on=t===tab;t.setAttribute('aria-selected',on);t.tabIndex=on?0:-1;document.getElementById(t.getAttribute('aria-controls')).classList.toggle('shown',on)});tabs.forEach((tab,i)=>{tab.addEventListener('click',()=>show(tab));tab.addEventListener('keydown',e=>{const k={ArrowRight:1,ArrowLeft:-1}[e.key];if(k){const next=tabs[(i+k+tabs.length)%tabs.length];show(next);next.focus()}})});show(tabs[0])})"
