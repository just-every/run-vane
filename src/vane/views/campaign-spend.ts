import { count, escape, field, hidden, panel, siteLink } from './html'
import type { CampaignCost } from '../campaign-spend'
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
 return `<div id="campaign-spend">${panel('Campaign spend', `<p>Enter the daily USD total for the exact <code>utm_campaign</code> value, using this site’s local date. Saving the same date and campaign replaces its total. <a href="${escape(siteLink(data.site.id))}#sources">View costs in Sources</a>.</p>${form}${recent}`)}</div>`
}

export function campaignCostsPanel(costs: CampaignCost[] | null | undefined, siteId: string, goal: string | null): string {
 if (costs === undefined) return ''
 const title = 'Campaign spend and acquisition costs'
 if (costs === null) return panel(title, '<p class="vane-empty">Clear traffic filters to view whole-site campaign costs.</p>')
 if (!costs.length) return panel(title, `<p class="vane-empty">No campaign spend entered for this period. <a href="${escape(siteLink(siteId, 'settings'))}#campaign-spend">Enter spend in Settings</a>.</p>`)
 const cell = (value: number | null) => `<td class="vane-number">${value === null ? 'Unavailable' : usd.format(value)}</td>`
 const table = `<div class="vane-table-scroll" role="region" aria-label="${title}" tabindex="0"><table data-campaign-costs>
  <thead><tr><th scope="col">UTM campaign</th><th scope="col" class="vane-number">Spend (USD)</th><th scope="col" class="vane-number">Recorded visits</th><th scope="col" class="vane-number">Recorded goal conversions</th><th scope="col" class="vane-number">Cost per visit</th><th scope="col" class="vane-number">Cost per goal conversion</th></tr></thead>
  <tbody>${costs.map(row => `<tr><th scope="row">${escape(row.campaign)}</th>${cell(row.spend)}<td class="vane-number">${count(row.visits)}</td><td class="vane-number">${count(row.goalConversions)}</td>${cell(row.costPerVisit)}${cell(row.costPerConversion)}</tr>`).join('')}</tbody>
 </table></div>`
 return panel(title, `${table}<p class="vane-help">Spend sums the daily USD amounts entered for this period. Costs use this period’s visits and goal events recorded by Vane, attributed to each visit’s first page. ${goal ? `Cost per conversion uses the selected goal (${escape(goal)}).` : 'Cost per conversion counts every recorded goal event.'}</p>`)
}
