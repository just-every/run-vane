import { REMOVED_TAG } from '../exclusions'
import { movementPanel } from './movement'
import { proxyCoverage } from './proxy-coverage'
import { consentedPanel } from './consented'
import { searchKeywords } from './search-keywords'
import { importedReportsPanel } from './imported-reports'
import { breakdown, siteLink, change, changeHead, changeText, count, escape, field, hidden, money, operation, panel, shortDay, usDay, usRange, whenLocal } from './html'
import { campaignNote, campaignPrefix, type CampaignReport, type CampaignRules } from '../report-comparisons'
import { automaticTable, conversionTable, definition, dimensionTable, duration, pageTable, percent, searchPanel, visitTable } from './tables'
import { storage } from '../privacy-signals'
import { csvTables, tableTitle } from '../csv'
import type { ViewData } from './types'
import { chartPanel } from './chart'
import { metricCards, moreMetrics, rangeBar, reportPeriod, shortTables } from './dashboard'
import { reasons } from '../exclusions'
import { movedPanel } from './moved'
import { RETENTION_CHOICES, retentionChoice } from '../retention'
import { JOURNEY_MODES } from '../journeys'
import { moverText, type Explanation, type Judged } from '../explain'
import { ANNOTATION_KINDS } from '../annotations'
import { careText, pageviewCare } from '../period-notes'
import { day } from '../core'
import { canAddFilter, filterBy, filterPanel, reportFields, reportQuery } from './filters'
import { customPanel, productPanel } from './events'
import { revenuePanel } from './revenue'
import { experimentPanel } from './experiments'
import { campaignCell, filterCell, type FilterLink } from './tables'
import { locationTables } from './locations'
import { checkoutTables, type CheckoutComparison } from '../ecommerce'
import type { Annotation } from '../definitions'
import { scriptInstall, siteAdded } from './script-install'
import { copyableScript, trackingSnippet } from './script-copy'


// DASH-009: the range's annotations, with a form to add a note and, for its author or the owner, to delete one.
function annotationsPanel(data: ViewData, report: any): string {
  const notes: Annotation[] = report.annotations ?? [], actor = data.actor
  const dateField = field('Date', 'day', day(Date.parse(report.to) - 86400000), 'type="date" required')
  const list = notes.length ? `<ul class="vane-annotations" data-annotation-list>${notes.map(n => {
    const launch = n.kind === 'launch'
    const canDelete = launch ? actor.role === 'owner' : n.kind === 'note' && (n.author === actor.id || actor.role === 'owner')
    const remove = canDelete && data.site ? `<form action="/app/action" method="post" class="vane-inline-form">${operation(launch ? 'annotation.launch.delete' : 'annotation.delete', data.site.id)}${hidden('id', n.id)}<button aria-label="Delete the ${launch ? 'launch post' : 'note'} of ${escape(usDay(n.day))}">Delete</button></form>` : ''
    const match = n.launch ? ` · ${n.launch.dimension === 'source' ? 'Source' : 'UTM campaign'} ${escape(n.launch.value)}` : ''
    return `<li data-annotation-kind="${escape(n.kind)}"><time datetime="${escape(n.day)}">${escape(usDay(n.day))}</time> <strong>${escape((ANNOTATION_KINDS as Record<string, string>)[n.kind] ?? n.kind)}</strong> ${n.site ? `${escape(n.site)}: ` : ''}${escape(n.text)}${match}${n.url ? ` <a href="${escape(n.url)}" rel="noreferrer nofollow">${launch ? 'Open post' : escape(n.url)}</a>` : ''}${remove}</li>`
  }).join('')}</ul>` : '<p class="vane-empty">No annotations in this range.</p>'
  const form = data.site ? `<form action="/app/action" method="post" class="vane-filter">${operation('annotation.add', data.site.id)}${dateField}${field('Note', 'text', '', 'required maxlength="280" placeholder="Pricing page redesign shipped"')}<button>Add note</button></form><p class="vane-help">Notes are plain text, up to 280 characters, seen by the team only; their author or the owner can delete them. Settings changes, imports, definition changes and integration events are added by Vane.</p>` : ''
  const launchForm = data.site && actor.role === 'owner' ? `<details><summary>Record a launch post</summary>
    <form action="/app/action" method="post">${operation('annotation.launch.add', data.site.id)}
    <div class="vane-form-grid">${dateField}${field('Post title', 'text', '', 'required maxlength="280"')}
    ${field('Public post URL', 'url', '', 'type="url" required maxlength="500"')}
    <label>Match traffic by<select name="dimension"><option value="source">Source</option><option value="campaign">UTM campaign</option></select></label>
    ${field('Exact match value', 'match', '', 'required maxlength="253" aria-describedby="launch-match-help"')}</div>
    <p id="launch-match-help" class="vane-help">Use the referring hostname or source tag exactly as collected, such as news.ycombinator.com, or the value of utm_campaign. Then investigate a period that includes the launch date.</p>
    <button>Save launch post</button></form></details>` : ''
  return panel('Annotations', `${list}${form}${launchForm}`)
}

// REPORT-003: what moved, with denominators, the range's annotations, coverage changes and normal variation.
function explanationPanel(report: any): string {
  const e: Explanation | undefined = report.explain
  if (!e) return ''
  const moved = e.movers.length ? `<ul data-movers>${e.movers.map(m => `<li>${escape(moverText(m))}.</li>`).join('')}</ul>` : '<p>No channel, page, campaign or device changed between the periods.</p>'
  const notes = e.annotations.length ? `<p>Annotations in this range:</p><ul data-explained-annotations>${e.annotations.map(a => `<li>${escape(usDay(a.day))}: ${a.site ? `${escape(a.site)}: ` : ''}${escape(a.text)}</li>`).join('')}</ul>` : '<p>No annotations in this range.</p>'
  const coverage = e.coverage.length ? `<p>Coverage changed:</p><ul data-coverage-changes>${e.coverage.map(c => `<li>${escape(reasons[c.label] ?? c.label)}: ${count(c.then)} → ${count(c.now)}.</li>`).join('')}</ul>` : '<p>No coverage count changed between the periods.</p>'
  const judged: Judged[] = ['visitors', 'visits', 'pageviews']
  const cell = (i: any) => `<td class="vane-number" data-within="${i.within}">${count(i.value)}<br><span class="vane-help">${escape(i.low)} to ${escape(i.high)}: ${i.within ? 'within normal variation' : 'outside normal variation'}</span></td>`
  const variation = e.variation === null ? '<p class="vane-help">Ranges over 31 days are not judged against the day-of-week baseline.</p>' : `<div class="vane-table-scroll" role="region" aria-label="Normal variation" tabindex="0"><table data-variation><caption>Each day against the 95% prediction interval of the same weekday in the 8 weeks before it</caption><thead><tr><th scope="col">Day</th><th scope="col" class="vane-number">Unique visitors</th><th scope="col" class="vane-number">Visits</th><th scope="col" class="vane-number">Pageviews</th></tr></thead><tbody>${e.variation.map(d => `<tr data-day="${escape(d.day)}"><th scope="row">${escape(shortDay(d.day))}</th>${d.metrics ? judged.map(m => cell(d.metrics![m])).join('') : `<td colspan="3">${d.holiday ? `${escape(d.holiday)}: a US federal holiday, not judged.` : d.closed ? `${escape(d.closed)}: a closed day in the business calendar, not judged.` : d.unmeasured ? 'Not judged: a tracking outage is on record for a part of this day.' : `Not judged: ${escape(d.baselineDays)} of the 4 baseline days needed.`}</td>`}</tr>`).join('')}</tbody></table></div><p class="vane-help">The baseline is the same weekday in the 8 weeks before each day, leaving out US federal holidays, closed days in the business calendar, days with a recorded tracking outage and days before the first event; the interval is the mean ± t × standard deviation × √(1 + 1/n), with at least 4 baseline days.</p>`
  return `<h3>What moved</h3>${moved}<h3>Annotations and coverage</h3>${notes}${coverage}<h3>Normal variation</h3>${variation}`
}

// API-002: each table of this report as CSV, for the same range, comparison, filters and segment.
function csvQuery(siteId: string, report: any) {
  // Freeze preset dates at the displayed range. Journey selection only
  // changes the paths shown in Journeys, never a downloadable table.
  const scope = reportQuery({ ...report, period: 'custom' }, report.filterParams, report.segment?.id, null)
  scope.delete('section')
  scope.set('siteId', siteId)
  return (table: string) => {
    const params = new URLSearchParams(scope)
    params.set('table', table)
    return params.toString()
  }
}

function ruleLabel(rule?: CampaignRules['selected']): string {
  if (!rule) return ''
  if (rule.state === 'inactive') return '<br>Goal inactive'
  if (rule.state === 'unknown') return '<br>Revision unknown'
  if (rule.state === 'changed') return '<br>Multiple revisions'
  return `<br><span>Revision ${rule.revision}</span>${rule.state === 'partial' ? ' (part of period)' : ''}`
}

function campaignPanel(data: ViewData, report: any, goal: string): string {
  const { campaignComparison: rows, campaignRules: rules, campaignTotals, campaignEvidence: evidence }: CampaignReport = report
  if (!data.site || data.rollup || !rows?.length) return ''
  const sameRule = !rules || (rules.selected.state === 'active' && rules.compared.state === 'active'
    && rules.selected.revision === rules.compared.revision)
  const comparable = sameRule && evidence.selected !== 'no_visits' && evidence.compared !== 'no_visits'
  const notes = [campaignNote(evidence.compared, 'compared'), campaignNote(evidence.selected, 'selected')]
    .filter(Boolean).map(note => `<p class="vane-help">${escape(note)}</p>`).join('')
  const filter = filterBy(report, 'utm_campaign')
  const unavailable = '<td class="vane-number">—</td>'
  const rate = (converted: number | null, visits: number, percentRate: number | null) =>
    `<td class="vane-number">${count(converted)} / ${count(visits)}<span> · </span><span>${percent(percentRate)}</span></td>`
  const figures = (row: CampaignReport['campaignTotals']) =>
    (evidence.compared === 'no_visits' ? unavailable : rate(row.previousConversions, row.previousVisits, row.previousConversionRate))
    + (evidence.selected === 'no_visits' ? unavailable : rate(row.conversions, row.visits, row.conversionRate))
    + (comparable && row.conversions !== null && row.previousConversions !== null
      ? change(row.conversions, row.previousConversions) : unavailable)
  const body = rows.map(row => `<tr><th scope="row">${row.campaign === null ? '<em>No campaign tag</em>' : campaignCell(row.campaign, filter)}</th>${figures(row)}</tr>`).join('')
  const query = csvQuery(data.site.id, report)
  const identityHelp = rows.some(row => row.campaign && campaignPrefix(row.campaign))
    ? `<p class="vane-help">Match rows by <code>campaignIdentity</code> in the comparison${report.utmCampaigns.length
      ? ` and the <a href="/api/vane/csv?${escape(query('utmCampaigns'))}" download>UTM campaigns download</a>` : ''}. It includes the bracketed labels shown here. Filters use the original tag.</p>` : ''
  return panel('Campaign comparison', `<p class="vane-help">Visits matching ${goal} / visits in each row. The first page sets the campaign. Later tags and repeat completions give no extra credit.${report.goal ? '' : ' To compare one outcome, choose More options → Conversion goal.'}</p>
    ${notes}
    ${sameRule ? '' : '<p class="vane-help">Check the goal definition. These periods do not share one confirmed revision throughout. Counts follow the rules at collection. Choose periods with the same rule before comparing.</p>'}
    <p class="vane-help">Site dates in ${escape(report.timeZone)}. A dash means the figure is unavailable.</p>
    <div class="vane-table-scroll" role="region" aria-label="Campaign comparison" tabindex="0"><table data-campaign-comparison>
    <caption class="vane-sr-only">Converting visits, visits and conversion rate by entry campaign in ${escape(report.timeZone)}</caption>
    <thead><tr><th scope="col">Entry campaign</th>
      <th scope="col" class="vane-number">Compared<br>${escape(usRange(report.previousFrom, report.previousTo))}${ruleLabel(rules?.compared)}</th>
      <th scope="col" class="vane-number">Selected<br>${escape(usRange(report.from, report.to))}${ruleLabel(rules?.selected)}</th>
      <th scope="col" class="vane-number">Change in<br>converting visits</th></tr></thead>
    <tbody>${body}</tbody><tfoot><tr><th scope="row">All visits</th>${figures(campaignTotals)}</tr></tfoot></table></div>
    <p class="vane-help"><a href="/api/vane/csv?${escape(query('campaignComparison'))}" download>Download campaign comparison</a> with the goal, filters and both periods. <a href="#coverage">Check coverage</a> before acting. A goal match alone cannot confirm payment or explain a difference.</p>
    ${identityHelp}`)
}

function csvPanel(data: ViewData, report: any): string {
  if (!data.site || data.rollup) return ''
  const query = csvQuery(data.site.id, report)
  const goal = report.goal ? `<p class="vane-help">Page table conversions count visits that reached <strong>${escape(report.goal)}</strong>. Include the goal name when sharing the file. The Goals table lists events for all goals.</p>` : ''
  return panel('Download tables as CSV', `${goal}<ul class="vane-csv-links">${Object.keys(csvTables(report)).map(table => `<li><a href="/api/vane/csv?${escape(query(table))}" data-csv="${escape(table)}" download>${escape(tableTitle(table))}</a></li>`).join('')}</ul><p><a href="/api/vane/site-zip?siteId=${escape(encodeURIComponent(data.site.id))}${report.importedOff?'&amp;imported=off':''}" data-site-zip download>Whole site as a ZIP of CSVs</a> (every date, in Plausible’s export layout).</p><form action="/api/vane/site-zip" method="get" class="vane-filter">${hidden('siteId', data.site.id)}${report.importedOff ? hidden('imported', 'off') : ''}<label>The same from day<input type="date" name="first" required></label><button>Download ZIP from this day</button></form><p class="vane-help">To continue a saved Plausible export in Plausible, choose the day after its last one. Then no day is there twice.</p>`)
}

// Each rail destination below the Overview is a group of the full report tables, reached by its anchor.
const group = (id: string, title: string, lead: string, body: string) => `<section class="vane-group" id="${id}" aria-labelledby="${id}-title"><header class="vane-group-head"><h2 class="vane-group-title" id="${id}-title">${escape(title)}</h2>${lead ? `<p>${lead}</p>` : ''}</header>${body}</section>`
export const REPORT_GROUPS = [['pages', 'Pages', 'pages'], ['sources', 'Sources', 'sources'], ['devices', 'Devices', 'devices'], ['goals', 'Goals', 'goals'], ['funnels', 'Funnels', 'funnels'], ['search', 'Site search', 'search'], ['notes', 'Notes and coverage', 'note', 'Coverage']] as const

function checkoutPanel(report: CheckoutComparison | null): string {
  if (!report) return ''
  const {checkoutCounts, checkoutRevenue, checkoutSources, checkoutRenewals} = checkoutTables(report)
  const table = (label: string, headings: string[], cells: string, attribute: string) =>
    `<div class="vane-table-scroll" role="region" aria-label="${label}" tabindex="0"><table ${attribute}><caption class="vane-sr-only">${label}</caption><thead><tr>${headings.map(name => `<th scope="col">${name}</th>`).join('')}</tr></thead><tbody>${cells}</tbody></table></div>`
  const number = (value: string) => `<td class="vane-number">${value}</td>`
  const countRow = (label: string, cells: string[]) => `<tr><th scope="row">${label}</th>${cells.join('')}</tr>`
  const counts = table('Order counts', ['Period', 'Browser-reported', 'Confirmed', 'Unconfirmed', 'Server-only'],
    countRow('Selected', checkoutCounts.map(row => number(count(row.orders))))
    + countRow('Compared', checkoutCounts.map(row => number(count(row.previousOrders))))
    + countRow('Change', checkoutCounts.map(row => change(row.orders, row.previousOrders))), 'data-checkout-counts')
  const notices = new Map<string, string[]>()
  for (const [label, period] of [['Selected', report], ['Compared', report.previous]] as const) {
    if (!period?.refundRetention) continue
    const { from, to, timeZone, asOf, detail } = period.refundRetention
    const affected = period.revenue.flatMap(row => {
      const orders = (n: number) => `${count(n)} ${escape(row.currency)} ${n === 1 ? 'order' : 'orders'}`
      return [
        row.refundLimitedOrders && `${orders(row.refundLimitedOrders)} crossed a refund cutoff`,
        row.refundHistoryUnknownOrders && `${orders(row.refundHistoryUnknownOrders)} with unknown refund coverage`,
      ].filter(Boolean)
    })
    const dates = `${usRange(from, to)} (${timeZone}), as of ${whenLocal(Date.parse(asOf), timeZone)}`
    const item = `<li data-refund-retention="${label}"><strong>${label}</strong> · ${affected.join(', ')}<br><small>${escape(dates)}</small></li>`
    notices.set(detail, [...(notices.get(detail) ?? []), item])
  }
  const warnings = [...notices].map(([detail, items]) => `<div class="vane-notice" role="note"><strong>Check refunds before comparing net revenue</strong><ul>${items.join('')}</ul>${escape(detail.replace(/\b\d{4}-\d{2}-\d{2}\b/g, usDay))}</div>`).join('')
  const amounts = checkoutRevenue.length ? table('Checkout revenue', ['Currency', 'Gross revenue', 'Refunds', 'Net revenue', 'Compared net', 'Net change'],
    checkoutRevenue.map(row => `<tr><th scope="row">${escape(row.currency)}</th>${[row.gross, row.refunds, row.net, row.previousNet].map(amount => number(money(amount, row.currency))).join('')}${number(changeText(row.net, row.previousNet, amount => money(amount, row.currency)))}</tr>`).join(''), 'data-checkout-revenue') : ''
  const attributed = checkoutSources.length ? table('Matched orders by source', ['Source', 'Currency', 'Confirmed orders', 'Compared orders', 'Order change', 'Net revenue', 'Compared net'],
    checkoutSources.map(row => `<tr><th scope="row">${escape(row.source)}</th><td>${escape(row.currency)}</td>${number(count(row.orders))}${number(count(row.previousOrders))}${change(row.orders, row.previousOrders)}${number(money(row.net, row.currency))}${number(money(row.previousNet, row.currency))}</tr>`).join(''), 'data-checkout-sources') : ''
  const repeats = checkoutRenewals.length ? table('Renewals by source', ['Source of the first order', 'Currency', 'Renewals', 'Compared renewals', 'Net revenue', 'Compared net'],
    checkoutRenewals.map(row => `<tr><th scope="row">${row.source === null ? 'Not credited' : escape(row.source)}</th><td>${escape(row.currency)}</td>${number(count(row.renewals))}${number(count(row.previousRenewals))}${number(money(row.net, row.currency))}${number(money(row.previousNet, row.currency))}</tr>`).join(''), 'data-checkout-renewals')
    + '<p class="vane-help">Checkout revenue includes renewals. The order counts leave them out. A renewal is credited to the source of its first order. It is not credited when that order is unknown, erased or was never seen in a browser.</p>' : ''
  return panel('Confirmed orders and refunds', `${counts}${warnings}${amounts}${attributed}${repeats}<p class="vane-help">Browser-reported orders include confirmed matches and unconfirmed purchases. Until your checkout sends its payments through the checkout webhook, every order stays unconfirmed. Net revenue covers confirmed and server-only orders, after refunds, in each checkout currency. Server-only orders have no browser source and appear in the whole-site report. Comparisons use whole order days.</p>`)
}

function hasActivity(report: NonNullable<ViewData['report']>): boolean {
  return Boolean(Number(report.pageviews) || Number(report.goals) || report.importedReports?.length || report.checkoutOrders?.totals.serverOnly || report.checkoutOrders?.renewals)
}

export function showsInstallHint(data: ViewData): boolean {
  return Boolean(data.report && !hasActivity(data.report) && data.site && !data.rollup
    && data.sites.find(site => site.id === data.site.id)?.awaitingFirstEvent)
}

function installHint(data: ViewData): string {
  const { guidance, instructions, needsHosting } = scriptInstall(data, data.notice === siteAdded)
  const site = data.site
  const consent = site.config?.consent !== 'not-required'
    ? ` <a href="${siteLink(site.id, 'settings')}#install-consent">Connect your site’s analytics consent</a> so Vane can count visits.` : ''
  return `<section class="vane-notice" data-install-hint aria-labelledby="first-pageview">
    <h2 id="first-pageview">Waiting for your first pageview</h2>
    ${guidance}
    <p>${instructions}${consent}</p>
    ${copyableScript(trackingSnippet(data.origin, site))}
    <p>If your site uses a Content Security Policy, allow ${needsHosting ? 'the origin of the Vane script you install' : escape(data.origin)} in <code>script-src</code> and <code>connect-src</code>.</p>
    <p>Already installed it? <a href="${siteLink(site.id, 'settings')}#verify-installation">Verify installation</a>.</p>
  </section>`
}

// What to know before reading the figures: time without measurement, the first day, silent addresses, one busy visitor.
function notesPanel(notes: ViewData['periodNotes']): string {
  const lines = notes ? [...notes.known, ...notes.looks, ...notes.looksBefore, ...notes.busy] : []
  return lines.length ? `<section class="vane-notice" data-period-notes aria-labelledby="period-notes"><h2 id="period-notes">Before you compare</h2><ul>${lines.map(line => `<li>${escape(line)}</li>`).join('')}</ul></section>` : ''
}

export function reportPage(data: ViewData, heading: { title: string; eyebrow?: string } = { title: 'Overview' }): string {
  const report = data.report
  const head = (subtitle: string) => `<div class="vane-overview-head">${heading.eyebrow ? `<p class="vane-eyebrow">${escape(heading.eyebrow)}</p>` : ''}<h1>${escape(heading.title)}</h1>${subtitle}</div>`
  if (!report) return `${rangeBar(data, report)}${head('')}${panel('Report', '<p class="vane-empty">No report is available yet. Install the script and collect eligible page loads to see activity here.</p>')}${limits(data)}`
  const { period, explanation } = reportPeriod(report)
  const summed = data.rollup ? ' (summed per site)' : ''
  const rolled = data.rollup ? `<p class="vane-notice" role="note" data-rollup-note>Visitors and visits are summed per site: one person who visits two of these sites counts once per site, because each site’s visitor hash includes its site ID. Pageviews, goal conversions and revenue are exact sums; bounce rate, visit duration and conversion rate are recomputed from the summed visits. <a href="/methodology#roll-ups">How roll-ups combine</a>${report.rollup?.split ? '. Tables are split by site: each row is one site’s own.' : ''}</p>` : ''
  const partial = '<p class="vane-help vane-partial" role="note">Every total below is partial: it counts what Vane observed, and how much traffic blockers, declined consent and sampling hid is not measured. See <a href="#coverage">Coverage and collection limits</a>.</p>'
  const importedSource=importedReportsPanel(report.importedReports??[]);
  const install = showsInstallHint(data)
  const emptyMessage = report.filters?.length
    ? 'No visits matched these filters in this period. <a href="#filters">Review filters</a> to broaden the selection.'
    : 'No recorded activity for this period. Counts will appear when eligible page loads arrive or supported history is imported.'
  const quiet = !install && !hasActivity(report) ? `<p class="vane-notice" role="status">${emptyMessage}</p>` : ''
  const overview = `${install ? head('') + installHint(data) : ''}${rangeBar(data, report)}${filterPanel(data, report)}<div class="vane-overview"><div class="vane-overview-main">${install ? '' : head(period)}${rolled}${quiet}${notesPanel(data.periodNotes)}${metricCards({ ...report, care: data.periodNotes && careText(data.periodNotes) }, summed)}${partial}${chartPanel(report, moreMetrics({ ...report, pageviewCare: data.periodNotes && pageviewCare(data.periodNotes) }))}${shortTables(report, name => `#${name}`)}</div>${movedPanel(data, report)}</div>`
  const goal = report.goal ? `<strong>${escape(report.goal)}</strong>` : 'any goal'
  const pages = `${breakdown('Pages', report.pages, filterBy(report, 'page'))}${hostTable(report.hostnames, report.host, filterBy(report, 'hostname'))}${pageReports(report, goal)}${journeyPanel(report)}${perfPanel(report)}`
  const sources = `${campaignPanel(data, report, goal)}<div class="vane-breakdowns">${breakdown('Sources', report.sources, filterBy(report, 'source'))}${breakdown('Campaigns', report.campaigns, filterBy(report, 'utm_campaign'))}</div>${panel('Channels, sources and campaigns', `<p class="vane-help">Each visit counts under its first page load: its channel (published on the methodology page), source, referring page and UTM fields. Conversion rate is the share of those visits that reached ${goal}.</p>`)}${referrerPanel(report.sourceReferrers, data.site?.config?.sourceRules, filterBy(report, 'source'))}<div class="vane-breakdowns">${[['Channels', 'Channel', report.channels], ['Sources by visit', 'Source', report.sourceVisits], ['Referring pages', 'Referring page', report.referrers], ['UTM sources', 'utm_source', report.utmSources], ['UTM mediums', 'utm_medium', report.utmMediums], ['UTM campaigns', 'utm_campaign', report.utmCampaigns], ['UTM terms', 'utm_term', report.utmTerms], ['UTM contents', 'utm_content', report.utmContents]].map(([title, column, rows], i) => visitTable(title as string, column as string, rows as any[], filterBy(report, ['channel', 'source', 'referrer', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'][i]!))).join('')}</div>${panel('Countries, regions and cities', '<p class="vane-help">Each visit counts under the location of its first page load, from Cloudflare’s location of the request; no IP address is stored.</p>')}${locationTables(report, dimension => filterBy(report, dimension), data.site?.id)}`
  const devices = `<div class="vane-breakdowns">${[['Devices', report.devices], ['Browsers', report.browsers], ['Browser versions', report.browserVersions], ['Operating systems', report.systems], ['Operating system versions', report.systemVersions], ['Screen sizes', report.screens]].map(([title, rows]) => dimensionTable(title, rows, filterBy(report, ({ Devices: 'device', Browsers: 'browser', 'Browser versions': 'browser_version', 'Operating systems': 'os', 'Operating system versions': 'os_version', 'Screen sizes': 'screen' } as Record<string, string>)[title]!))).join('')}</div>`
  const goalsGroup = `${breakdown('Goals', report.goalBreakdown, filterBy(report, 'goal'))}${conversionTable(report.goalBreakdown, filterBy(report, 'goal'))}${revenuePanel(report, summed)}${checkoutPanel(report.checkoutOrders)}${customPanel(report)}${productPanel(report)}${automaticTable(report.automaticEvents, data.site?.config?.autoEvents, report.missingPathReferrers, data.site && data.actor.role === 'owner'
    ? path => `/app/sites/${encodeURIComponent(data.site.id)}?${new URLSearchParams({section:'settings',from:report.from,to:report.to,brokenPath:path})}#redirects` : undefined)}${experimentPanel(report)}`
  const funnels = funnelPanel(report) || panel('Funnels', '<p class="vane-empty">No funnels yet. An owner or administrator adds them under Funnels in this site’s settings: 2 to 8 ordered steps within one visit.</p>')
  const search = searchPanel(report.siteSearch, data.site?.config?.searchParam, { term: filterBy(report, 'search'), page: filterBy(report, 'page') }) || panel('Site search', '<p class="vane-empty">Site search is off. Name the search query parameter, such as q, in this site’s settings to report what visitors search for.</p>')
  const notes = `${annotationsPanel(data, report)}<section class="vane-panel" id="explanation"><h2>Weekly explanation</h2>${explanation}${explanationPanel(report)}<p class="vane-help">The source, campaign, page and goal counts below are the evidence for this period. Changes in recorded activity alone do not establish why people acted.</p></section>${movementPanel(data)}${csvPanel(data, report)}${limits(data)}`
  return `${overview}${consentedPanel(report,data.site?.config?.consentedVisitors)}${searchKeywords(data)}${importedSource}${group('pages', 'Pages', 'Top, entry and exit pages, hostnames, journeys and page performance.', pages)}${group('sources', 'Sources', 'Sources and Campaigns count individual page loads. UTM tables and campaign filters use the first load of each visit.', sources)}${group('devices', 'Devices', 'Device class, browser, operating system and screen size, derived without storing a user agent.', devices)}${group('goals', 'Goals', 'Conversions by goal, revenue, custom events, products, automatic events and split tests.', goalsGroup)}${group('funnels', 'Funnels', '', funnels)}${group('search', 'Site search', '', search)}${group('notes', 'Notes and coverage', 'Annotations, the full explanation, CSV downloads and what the totals leave out.', notes)}`
}

function limits(data: ViewData): string {
  const config = data.site?.config ?? {}
  const report = data.report
  return `<div id="coverage">${panel('Coverage and collection limits', `<p>Pageviews are page loads; repeat loads are counted again. Visits and unique visitors come from a daily-rotating salted hash that is never stored with an IP address or user agent, so visitors in cookie-free mode cannot be followed across days. Consented visitors are deduplicated across days within each site using only a site-scoped digest; reports include their share.</p><dl><dt>Sample rate</dt><dd>${escape(config.sampleRate ?? 100)}% of eligible page loads; 100% means all eligible loads.</dd><dt>Consent</dt><dd>${config.consent !== 'not-required' ? 'Required. Loads without the consent flag are excluded.' : 'Not required by this site’s configuration.'}</dd><dt>Allowed paths</dt><dd>${escape((config.paths ?? []).join(', ') || 'Every path')}${(config.excludePaths ?? []).length ? escape(', except ' + config.excludePaths.join(', ')) : ''}. Paths are stored with emails, UUIDs, long numbers and tokens replaced.</dd><dt>Retention</dt><dd>${escape(RETENTION_CHOICES[retentionChoice(config)])}</dd><dt>Browser storage</dt><dd>${storage.map(escape).join(' ')}</dd>${report ? `<dt>Privacy signals</dt><dd>${report.signalCounter ? `${count(report.privacySignals)} page loads sent Global Privacy Control or Do Not Track and were not collected (${report.privacySignals ? ((Number(report.privacySignals) / (Number(report.privacySignals) + Number(report.pageviews))) * 100).toFixed(1) : '0.0'}% of observed page loads).` : 'Honoured; not counted. Turn on the privacy-signal counter in settings to see their share.'}</dd><dt>Imported activity</dt><dd>${count(report.imported)}</dd><dt>Unknown coverage</dt><dd>${count(report.unknownCoverage)}</dd>${coverageShares(report)}` : ''}</dl><p>Blocked scripts, missing consent, sampling and excluded paths can leave activity unrecorded. Imported history may have different collection coverage. An empty report does not establish that nobody visited.</p>`)}</div>`
}

// DASH-003: compare the same audience across all three tables before drilling into a journey.
function pageReports(report: any, goal: string): string {
  const page = report.group ? undefined : filterBy(report, 'page')
  const entry = report.group ? undefined : filterBy(report, 'entry')
  const filterHelp = canAddFilter(report)
    ? 'Select an entry path to see visits that started there. Selecting a top or exit path shows visits that included it anywhere. Stars in these links match the exact text shown.'
    : '<a href="#filters">Remove a filter</a> to filter by another page.'
  const goalHelp = report.goal
    ? `To see only visits that reached this goal, add <strong>Goal is</strong> ${goal} in <a href="#filters">Filters</a>.`
    : 'A Goal filter narrows the whole report.'
  const help = panel('Pages, entries and exits', `<p class="vane-help">Top pages count every load, including reloads. Entry and exit pages count the first and last load of each visit, including visits by returning readers. Change compares visitors in all three tables.</p>
    <p class="vane-help">Conversions count visits that reached ${goal}. Each visit counts once per row and can contribute to several pages. Rates use the visits on that row. Choose a conversion goal in More options. ${goalHelp}</p>
    ${page ? `<p class="vane-help">${filterHelp}</p>` : ''}
    <p class="vane-help">Time on a page runs to the next page load or, on the last page, to its last engagement ping. Both scroll percentages use only measured views. Each measured load counts once at its deepest point.${definition('time-on-page', 'Time on page')}${definition('scroll-depth', 'Scroll depth')}</p>`)
  return `${help}<div class="vane-page-tables">
    ${pageTable('Top pages', report.topPages, page ? path => journeyLink(report, path, 'page') : undefined, page, true)}
    ${pageTable('Entry pages', report.entryPages, entry ? path => journeyLink(report, path, 'entry') : undefined, entry)}
    ${pageTable('Exit pages', report.exitPages, undefined, page)}
  </div>`
}

// DASH-011: a journey changes the path and mode, keeping the report's audience and comparison.
function journeyLink(report: any, label: string, mode: string): string {
  const slash = Math.max(0, label.indexOf('/'))
  const hostname = label.slice(0, slash), path = label.slice(slash)
  return `?${reportQuery(report, report.filterParams, report.segment?.id, { path, mode, hostname })}#journeys`
}
function journeyPanel(report: any): string {
  const j = report.journey
  if (!j) return panel('Journeys', '<p class="vane-empty">No timed visits in this period, so there are no journeys yet.</p>')
  const paths = (title: string, rows: any[], arrow: string) => `<div class="vane-table-scroll" role="region" aria-label="${escape(title)}" tabindex="0"><table><caption class="vane-sr-only">${escape(title)}</caption><thead><tr><th scope="col">${escape(title)}</th><th scope="col" class="vane-number">Visits</th>${changeHead}</tr></thead><tbody>${rows.map(row => `<tr><th scope="row">${escape(row.steps.join(arrow))}</th><td class="vane-number">${count(row.visits)}</td>${change(row.visits, row.previous)}</tr>`).join('')}</tbody></table></div>`
  const steps = (title: string, rows: any[]) => `<div class="vane-table-scroll" role="region" aria-label="${escape(title)}" tabindex="0"><table><caption class="vane-sr-only">${escape(title)}</caption><thead><tr><th scope="col">${escape(title)}</th><th scope="col" class="vane-number">Visits reaching it</th><th scope="col" class="vane-number">Continuing</th><th scope="col" class="vane-number">Drop-off</th>${changeHead}</tr></thead><tbody>${rows.map(row => `<tr><th scope="row">Step ${row.step}</th><td class="vane-number">${count(row.reached)}</td><td class="vane-number">${count(row.continuing)}</td><td class="vane-number">${count(row.dropOff)}</td>${change(row.reached, row.previous)}</tr>`).join('')}</tbody></table></div>`
  const carried = reportFields(reportQuery(report, report.filterParams, report.segment?.id, null))
  const anchor = (j.hostname ?? '') + j.path
  const host = j.hostname || report.hostnames?.length > 1
    ? field('Journey hostname', 'journeyHost', j.hostname ?? '', 'placeholder="All matching hosts"') : ''
  const form = `<form method="get" class="vane-filter" action="#journeys">${carried}${host}${field('Journey page', 'journey', j.path, 'placeholder="/pricing"')}<label>Journey<select name="journeyMode" aria-label="Journey">${Object.entries(JOURNEY_MODES).map(([key, title]) => `<option value="${key}"${key === j.mode ? ' selected' : ''}>${escape(title)}</option>`).join('')}</select></label><button type="submit">Show journeys</button></form>`
  return `<section class="vane-panel" id="journeys"><h2>Journeys</h2>${form}<p>${count(j.visits)} ${Number(j.visits) === 1 ? 'visit' : 'visits'} ${j.mode === 'entry' ? 'entered at' : 'passed through'} ${escape(anchor)}${j.previousVisits == null ? '' : `, compared with ${count(j.previousVisits)} in the comparison period`}.</p><div class="vane-breakdowns">${paths(`Next steps from ${anchor}`, j.next, ' → ')}${paths(`Previous steps to ${anchor}`, j.previous, ' ← ')}${steps('Next steps', j.nextSteps)}${steps('Previous steps', j.previousSteps)}</div><p class="vane-help">${host ? 'Leave the journey hostname blank to combine the path across matching hosts. Use the stored hostname without its port, keeping IPv6 brackets, to follow one page and retain steps on other hosts. ' : ''}Counts are visits, in aggregate; no single visit is shown. A visit passes through a page at its first load of it, and each page load is a step. Drop-off at a step is the visits that left before it.</p></section>`
}

// PERF-001: the 75th percentile of each figure per page and per device class.
function perfPanel(report: any): string {
  const perf = report.perf
  if (!perf) return ''
  const seconds = (ms: number | null) => ms === null ? '—' : `${(ms / 1000).toFixed(1)} s`
  const table = (title: string, column: string, rows: any[], filter?: FilterLink) => rows.length ? `<div class="vane-table-scroll" role="region" aria-label="${escape(title)}" tabindex="0"><table data-perf="${escape(title)}"><caption class="vane-sr-only">${escape(title)}</caption><thead><tr><th scope="col">${escape(column)}</th><th scope="col" class="vane-number">Page loads measured</th><th scope="col" class="vane-number">LCP p75</th><th scope="col" class="vane-number">INP p75</th><th scope="col" class="vane-number">CLS p75</th><th scope="col" class="vane-number">Load time p75</th>${changeHead}</tr></thead><tbody>${rows.map(r => `<tr><th scope="row">${filterCell(r.label, filter)}</th><td class="vane-number">${count(r.measured)}</td><td class="vane-number" data-lcp="${r.lcp ?? ''}">${seconds(r.lcp)}</td><td class="vane-number">${r.inp === null ? '—' : `${count(r.inp)} ms`}</td><td class="vane-number">${r.cls === null ? '—' : Number(r.cls).toFixed(2)}</td><td class="vane-number">${seconds(r.load)}</td>${change(r.measured, r.previous)}</tr>`).join('')}</tbody></table></div>` : ''
  const body = perf.pages.length ? `${table('Performance by page', 'Page', perf.pages, filterBy(report, 'page'))}${table('Performance by device class', 'Device', perf.devices, filterBy(report, 'device'))}` : '<p class="vane-empty">No page load reported its performance in this period.</p>'
  return panel('Page performance', `${body}<p class="vane-help">The 75th percentile over the page loads that reported each figure. Google’s good thresholds: LCP up to 2.5 s, INP up to 200 ms, CLS up to 0.1.${definition('page-performance')}</p>`)
}

// CONV-005: each funnel's steps with visits, conversion, drop-off (linked to the journeys onward) and median time.
function funnelPanel(report: any): string {
  const funnels: any[] = report.funnels ?? []
  if (!funnels.length) return ''
  const table = (f: any) => `<div class="vane-table-scroll" role="region" aria-label="Funnel ${escape(f.name)}" tabindex="0"><table data-funnel="${escape(f.name)}"><caption>${escape(f.name)}: ${count(f.entrants)} ${f.crossVisit?'visitor or cookie-free visit':Number(f.entrants) === 1 ? 'visit' : 'visits'} entered${f.crossVisit?' · across visits for consented visitors':''}</caption><thead><tr><th scope="col">Step</th><th scope="col" class="vane-number">${f.crossVisit?'Visitors / visits':'Visits'}</th><th scope="col" class="vane-number">Of entrants</th><th scope="col" class="vane-number">Of the step before</th><th scope="col" class="vane-number">Drop-off</th><th scope="col" class="vane-number">Median time from the step before</th><th scope="col" class="vane-number">Compared period</th>${changeHead}</tr></thead><tbody>${f.steps.map((s: any) => `<tr><th scope="row">${s.step}. ${escape(s.label)}</th><td class="vane-number">${count(s.visits)}</td><td class="vane-number">${percent(s.conversionRate)}</td><td class="vane-number">${percent(s.stepRate)}</td><td class="vane-number">${s.dropOff === null ? '—' : s.journey && s.dropOff ? `<a href="${escape(journeyLink(report, s.journey, 'page'))}" aria-label="Journeys onward from ${escape(s.journey)}">${count(s.dropOff)}</a>` : count(s.dropOff)}</td><td class="vane-number">${s.medianSeconds === null ? '—' : duration(s.medianSeconds)}</td><td class="vane-number">${count(s.previous)}</td>${change(s.visits, s.previous)}</tr>`).join('')}</tbody></table></div>`
  return panel('Funnels', `${funnels.map(table).join('')}<p class="vane-help">Funnels marked across visits link steps for a consented visitor within the selected range; cookie-free traffic stays within one visit. Other funnels order steps within one visit. An entrant enters at its first page load or custom event matching step 1 and reaches each later step at a later page load or custom event. Events on one page keep their arrival order. Drop-off is the visits that reached a step but not the next; it links to the journeys onward from that step’s most common page. Funnels follow the range and the hostname filter.</p>`)
}

// DASH-014: each named source's referrer domains and app IDs, and the site's own grouping rules.
function referrerPanel(rows: any[] = [], rules: any[] = [], filter?: FilterLink): string {
  const table = rows.length ? `<div class="vane-table-scroll" role="region" aria-label="Referrers by source" tabindex="0"><table><caption class="vane-sr-only">Referrers by source</caption><thead><tr><th scope="col">Source</th><th scope="col">Referrer</th><th scope="col" class="vane-number">Visits</th>${changeHead}</tr></thead><tbody>${rows.map(row => `<tr><th scope="row">${filterCell(row.source, filter)}</th><td>${escape(row.referrer)}</td><td class="vane-number">${count(row.visits)}</td>${change(row.visits, row.previous)}</tr>`).join('')}</tbody></table></div>` : '<p class="vane-empty">No referred visits in this period.</p>'
  return panel('Referrers by source', `${table}<p class="vane-help">Sources are named from the published list on the <a href="/methodology">methodology page</a>${rules.length ? `, after this site’s grouping rules: ${escape(rules.map(rule => `${rule.match} as ${rule.name}`).join(', '))}` : ''}. A referrer not on the list reports under its own domain.</p>`)
}

// DASH-013: visitors, visits, pageviews, bounce rate and conversions per hostname.
function hostTable(rows: any[] = [], host: any, filter?: FilterLink): string {
  const note = host ? `<p class="vane-help">Filtered: hostname ${escape(({ is: 'is', is_not: 'is not', contains: 'contains', matches: 'matches' } as Record<string, string>)[host.op])} ${escape(host.value)}. Imported history has no hostname and is left out; the privacy-signal count stays site-wide.</p>` : ''
  if (!rows.length) return panel('Hostnames', `${note}<p class="vane-empty">No timed page loads with a hostname in this period.</p>`)
  return panel('Hostnames', `${note}<div class="vane-table-scroll" role="region" aria-label="Hostnames" tabindex="0"><table><caption class="vane-sr-only">Hostnames</caption><thead><tr><th scope="col">Hostname</th><th scope="col" class="vane-number">Visitors</th><th scope="col" class="vane-number">Visits</th><th scope="col" class="vane-number">Pageviews</th><th scope="col" class="vane-number">Bounce rate</th><th scope="col" class="vane-number">Conversions</th>${changeHead}</tr></thead><tbody>${rows.map(row => `<tr><th scope="row">${filterCell(row.path, filter)}</th><td class="vane-number">${count(row.visitors)}</td><td class="vane-number">${count(row.visits)}</td><td class="vane-number">${count(row.pageviews)}</td><td class="vane-number">${percent(row.bounceRate)}</td><td class="vane-number">${count(row.conversions)}</td>${change(row.visitors, row.previous)}</tr>`).join('')}</tbody></table></div>`)
}

// COVERAGE-001: each share that limits the totals, with its denominator.
function coverageShares(report: any): string {
  const seen = Number(report.pageviews) || 0
  const share = (n: number) => `${count(n)} of ${count(n + seen)} page loads that reached Vane (${(n + seen ? (n / (n + seen)) * 100 : 0).toFixed(1)}%)`
  // CONV-002: dropped property values are counted as values, not page loads.
  const rows = (report.exclusions ?? []).map((row: any) => `<dt>${escape(reasons[row.reason] ?? row.reason)}</dt><dd>${row.reason === 'dropped-property' ? `${count(row.count)} properties were dropped and their page view or event kept. Vane drops a value that looks like a phone or account number or a web address. From a page view it also drops an empty value, one over 100 characters, an email address, a name with capitals or spaces, and any after the first 30.` : row.reason === 'refused-event' ? `${count(row.count)} custom events were refused, so their goals did not count. An email address in a property, a property name with capitals or spaces, or a value over 100 characters does this.` : row.reason.startsWith(REMOVED_TAG) ? `${count(row.count)} page loads carried a value that looked like an email address, a phone or account number or a web address. The value was removed and the page load kept, without that tag.` : `${share(Number(row.count))}, not collected.`}</dd>`).join('')
  const deleted = (report.deletedHistory ?? []).map((row: any) => `<dt>Deleted history</dt><dd>Events before ${escape(row.beforeDay)} were erased (${escape(row.reason)}), so earlier days in this range are incomplete.</dd>`).join('')
  const imported = Number(report.imported) || 0
  return `${proxyCoverage(report.transport)}${rows}${imported ? `<dt>Imported share</dt><dd>${count(imported)} of ${count(seen + Number(report.goals || 0))} counted events are imported, ${count(report.unknownCoverage)} of them with unknown consent and sampling.</dd>` : ''}${deleted}<dt>Totals</dt><dd>Partial. Blocked scripts are not measured until a Cloudflare zone comparison is connected.</dd>`
}
