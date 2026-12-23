// 06 · Oct 13–18: from the launch post to a paid subscription. The funnel is
// drawn to scale; each step's rate is of the step before it. Its steps are
// written as the owner sets them: page paths and a goal.
import { dollars, hackerNews, launchPost, n, order, weekVisitors, yesterday } from './data'
import { bend, card, head, trailDot } from './parts'

const steps = [[launchPost, 6930], ['/pricing', 2148], ['/checkout', 704], ['goal: subscribed', order.subscribed]] as const
const share = (value: number) => value / steps[0][1] * 100

// The pale flow from each bar's top right to the next bar's top left, in a 400 x 100 box (each step is 100 wide, its bar 36).
const top = (i: number) => (100 - share(steps[i][1])).toFixed(2)
const flow = steps.slice(1).map((_, i) => `${i ? 'L' : 'M'}${i * 100 + 68} ${top(i)}L${i * 100 + 132} ${top(i + 1)}`).join('') + 'L332 100L68 100z'

const chart = `<div class="funnel" role="img" aria-label="${steps.map(([step, value], i) => `${step} ${n(value)} visits${i ? `, ${Math.round(value / steps[i - 1][1] * 100)}% of the step before` : ''}`).join('; ')}">`
  + `<svg class="funnel-flow" viewBox="0 0 400 100" preserveAspectRatio="none" aria-hidden="true"><path d="${flow}" fill="#e3eafc"/></svg>`
  + steps.map(([step, value], i) => `<div class="funnel-step${i === steps.length - 1 ? ' step-gold' : ''}"><p class="funnel-name">${step}</p><span class="funnel-bar"><span style="--w:${share(value).toFixed(1)}%;height:${share(value).toFixed(1)}%"></span></span><p class="funnel-count">${n(value)}</p><p class="funnel-rate">${i ? `${Math.round(value / steps[i - 1][1] * 100)}%` : 'visits'}</p></div>`).join('') + '</div>'

const money = [['Orders', n(order.subscribed)], ['Average order value', dollars(order.revenue / order.subscribed)], ['Revenue per visitor', dollars(order.revenue / (weekVisitors - yesterday))]]
// Revenue counts under the source of the visit that ordered: 171, 121, 68 and 28 orders of $24 make all 388.
const sources = [['blue', 'Direct', 2980, 171 * 24], ['blue', 'Google', 6890, 121 * 24], ['green', 'Newsletter', 607, 68 * 24], ['blue', 'Hacker News', hackerNews.week, 28 * 24]] as const
const orders = card('Cold brew subscription funnel, Oct 13 to 18', `<h3 class="funnel-title">Cold brew subscription <span class="sep">·</span> Oct 13–18</h3>${chart}`
  + `<div class="order-split"><div class="revenue"><p class="small-label">Revenue</p><p class="revenue-total">${dollars(order.revenue)}</p><dl class="money">${money.map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join('')}</dl></div>`
  + `<div class="by-source"><p class="small-label">Revenue by source</p><ul>${sources.map(([tone, name, visitors, revenue]) => `<li class="source-${tone}"><span class="source-dot" aria-hidden="true"></span><p><span>${name}</span><span class="muted">${n(visitors)} visitors</span></p><b>${dollars(revenue)}</b></li>`).join('')}</ul></div></div>`, 'card-funnel')

const missing = '<p class="note-chip"><span class="dot-red" aria-hidden="true"></span><span><b>404 on /cold-bew</b><span class="sep">·</span><span class="muted">38 hits, linked from reddit.com</span></span></p>'

export const funnel = () => `<section class="story orders" id="orders" aria-labelledby="orders-title"><div class="col orders-grid"><header class="story-head">`
  + `${head('orders', 'Oct 13–18 · From visit to order', 'See what brought the orders.', 'Funnels show where visits stop. Orders and revenue stand beside the source that brought them. The WooCommerce plugin sends orders for you; any other shop adds one line of code.')}${missing}</header>${orders}</div>`
  + `${bend(605, 'orders-in')}${trailDot(610, 'hollow', 'dot-orders')}${bend(620, 'orders-card')}${bend(630, 'orders-out')}</section>`
