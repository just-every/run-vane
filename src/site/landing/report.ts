// 08 · Mon, Oct 19: the weekly report arrives on its own. The email, the
// public stats page with the reports the owner chose, and the same numbers from the Stats API.
import { dollars, hackerNews, launchPost, n, order, vaneHost, weekPageviews, weekVisitors, weekVisits } from './data'
import { icons, swallow } from './icons'
import { bend, card, head, trailDot } from './parts'

const stats = [['Visitors', n(weekVisitors), `<span class="delta">${icons.up}38%</span>`], ['Visits', n(weekVisits), ''], ['Pageviews', n(weekPageviews), ''], ['Bounce rate', '41%', '']]
// What moved, as the email lists it: a page, a channel or a campaign, before and after.
const moved = [
  ['blue', `Page ${launchPost}: 0 → 9,480 pageviews`],
  ['blue', 'Channel Organic Social: 610 → 4,980 visits'],
  ['green', 'Campaign october-letter: 96 → 1,130 pageviews'],
]
const email = card('The weekly report email', `<header class="mail-head"><span class="avatar">${swallow(40)}</span><p><span>From Vane</span><span class="muted">To you · Mon 8:00 am</span></p></header>`
  + `<h3 class="title-split">Juniper Coffee<span class="sep">·</span><span class="keep">Oct 12–18</span></h3><dl class="mail-stats">${stats.map(([label, value, extra]) => `<div><dt>${label}</dt><dd>${value}</dd>${extra}</div>`).join('')}</dl>`
  + `<p class="subs"><span><span class="small-label">Subscribed</span><span class="subs-total">${order.subscribed}</span></span><span><span class="small-label">Revenue</span><b class="subs-total gold">${dollars(order.revenue)}</b></span></p>`
  + `<p class="moved-title">What moved</p><ul class="moved">${moved.map(([tone, text]) => `<li class="moved-${tone}"><span class="moved-dot" aria-hidden="true"></span><p>${text}</p></li>`).join('')}</ul>`
  + '<p class="mail-foot">Unsubscribe with one click</p>', 'card-mail')

const totals = [['Unique visitors', weekVisitors], ['Visits', weekVisits], ['Pageviews', weekPageviews], ['Goal conversions', 1486]] as const
const tables = [['Top pages', [[launchPost, 6412], ['/pricing', 3512], ['/', 2104]]], ['Sources', [['Google', 7912], ['Hacker News', hackerNews.week]]]] as const
const publicPage = card('The public stats page', `<header class="browser-bar"><span class="browser-dots" aria-hidden="true"><i></i><i></i><i></i></span><p>${vaneHost}/stats/jc</p></header>`
  + `<div class="public-body"><p class="public-name">Juniper Coffee <span class="muted">Oct 12–18</span></p><dl class="public-totals">${totals.map(([label, value]) => `<div><dt>${label}</dt><dd>${n(value)}</dd></div>`).join('')}</dl>`
  + tables.map(([title, rows]) => `<p class="small-label top-pages"><span>${title}</span><span>Visitors</span></p><ul class="page-rows">${rows.map(([name, value]) => `<li><span>${name}</span><span>${n(value)}</span></li>`).join('')}</ul>`).join('') + '</div>', 'card-public')

const api = '<figure class="code-card api-card" aria-label="The same week from the Stats API"><p class="api-title">Stats API</p><pre><code><span class="verb">GET</span> /api/v1/stats?site_id=jc\n  &amp;from=2026-10-12&amp;to=2026-10-19\n'
  + `{ <span class="key">"results"</span>: { <span class="key">"visitors"</span>: <span class="num">${weekVisitors}</span>,\n  <span class="key">"visits"</span>: <span class="num">${weekVisits}</span>, <span class="key">"bounce_rate"</span>: <span class="num">41</span> } }</code></pre></figure>`

export const report = () => `<section class="story report" id="report" aria-labelledby="report-title"><div class="col report-grid"><header class="story-head">`
  + `${head('report', 'Mon, Oct 19 · The weekly report', 'Monday\'s report, already sent.', 'Connect a mail service, and everyone who subscribes gets the week\'s numbers and what moved. Or publish the reports you choose on a page that search engines skip.')}</header><div class="mail-wrap">${email}${trailDot(840, 'gold', 'dot-report')}</div><div class="report-side">${publicPage}${api}</div></div>`
  + `${bend(810, 'report-in')}${bend(820, 'report-side')}${bend(830, 'report-under')}${bend(850, 'report-out')}</section>`
