import { escape, field, hidden, panel } from './html'
import type { ViewData } from './types'

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })

export function campaignSpendSettings(data: ViewData): string {
 if (!data.campaignSpend) return ''
 const form = `<form method="post" action="/app/action" class="vane-config-form">
  ${hidden('siteId', data.site.id)}
  ${field('Spend date', 'day', '', 'type="date" required')}
  ${field('UTM campaign', 'campaign', '', 'maxlength="100" required')}
  ${field('Daily spend (USD)', 'usd', '', 'inputmode="decimal" required')}
  <button type="submit" name="operation" value="campaign-spend.save">Save spend</button>
  <button type="submit" name="operation" value="campaign-spend.remove" formnovalidate>Remove entry for this date and campaign</button>
 </form>`
 const recent = data.campaignSpend.length ? `<h3>Recent spend entries</h3><ul>${data.campaignSpend.map(row =>
  `<li>${escape(row.day)} · ${escape(row.campaign)} · ${usd.format(row.usdCents / 100)}</li>`).join('')}</ul>` : ''
 return `<div id="campaign-spend">${panel('Campaign spend', `<p>Enter the daily USD total for the exact <code>utm_campaign</code> value, using this site’s local date. Saving the same date and campaign replaces its total.</p>${form}${recent}`)}</div>`
}
