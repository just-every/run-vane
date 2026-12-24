import { count, escape, money, panel } from './html'
import { definition } from './tables'
// CONV-006: total revenue in the site currency with its change, orders, average order value and revenue per visitor,
// revenue as sent in each event's currency, revenue no owner-entered rate converts (listed in its own currency), and
// the rates used, labelled as owner-entered. Money without an order ID may be in the figure twice, which only the team
// can mend, so a public page leaves that note out. Vane cannot see whether a fixed event ID already prevents it.
const unnamedNote = (r: any) => {
  const all = r.sent.reduce((n: number, u: any) => n + u.orders, 0), some = r.unnamedOrders < all
  return `<p class="vane-help" data-unnamed-orders>${some ? `${count(r.unnamedOrders)} of these ${count(all)} events` : all === 1 ? 'This event' : 'These events'} came without an order ID. Loading such a page again can count its money again. The site’s Settings show how to send one. Orders from the WooCommerce plugin already count once.</p>`
}
export function revenuePanel(report: any, summed = '', team = true): string {
  const r = report.revenue
  if (!r || (!r.orders && !r.previousOrders && !r.unconverted.length)) return ''
  const delta = r.total - r.previous, sign = delta >= 0 ? '+' : '−', amount = (value: number | null) => value === null ? '—' : money(value, r.currency)
  const against = r.total === null ? escape(report.notMeasured.revenue) : r.previous === null ? escape(`Compared period: ${report.previousNotMeasured.revenue}`) : `${sign}${escape(money(Math.abs(delta), r.currency))} against ${escape(money(r.previous, r.currency))} in the compared period.`
  const sent = `<h3>In each event’s currency</h3><ul data-sent>${r.sent.map((u: any) => `<li>${escape(money(u.amount, u.currency))} sent in ${escape(u.currency)} by ${count(u.orders)} ${u.orders === 1 ? 'event' : 'events'}.</li>`).join('')}</ul>`
  const apart = r.unconverted.length ? `<h3>Not converted</h3><ul data-unconverted>${r.unconverted.map((u: any) => `<li>${escape(money(u.amount, u.currency))} from ${count(u.orders)} ${u.orders === 1 ? 'event' : 'events'}: no exchange rate for ${escape(u.currency)} is in effect, so it is not in the total.</li>`).join('')}</ul>` : ''
  const rates = r.rates.length ? `<h3>Exchange rates (owner-entered)</h3><ul data-rates>${r.rates.map((x: any) => `<li>1 ${escape(x.currency)} = ${escape(x.rate)} ${escape(r.currency)} from ${escape(x.from)}${report.rollup ? `, ${escape(x.site)}` : ''}, entered by the owner; Vane never fetches a rate.</li>`).join('')}</ul>` : ''
  return panel('Revenue', `<div class="vane-metrics"><section class="vane-panel"><h2>Revenue${summed}</h2><p class="vane-metric" data-revenue>${escape(amount(r.total))}</p><p>${against}</p><p class="vane-help">Revenue sent with custom events, in ${escape(r.currency)}.${definition('revenue')}</p>${team && r.unnamedOrders ? unnamedNote(r) : ''}</section><section class="vane-panel"><h2>Orders</h2><p class="vane-metric">${count(r.orders)}</p><p class="vane-help">Events carrying converted revenue; previously ${count(r.previousOrders)}.</p></section><section class="vane-panel"><h2>Average order value</h2><p class="vane-metric" data-aov>${r.averageOrderValue === null ? '—' : escape(money(r.averageOrderValue, r.currency))}</p><p class="vane-help">Revenue over orders.</p></section><section class="vane-panel"><h2>Revenue per visitor</h2><p class="vane-metric" data-rpv>${r.perVisitor === null ? '—' : escape(money(r.perVisitor, r.currency))}</p><p class="vane-help">Revenue over unique visitors.</p></section></div>${r.sent.length ? sent : ''}${apart}${rates}`)
}
