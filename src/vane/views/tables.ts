import { change, changeHead, count, escape, money, panel } from './html'
import { campaignPrefix } from '../report-comparisons'
import type { AutomaticEventRow, MissingPathReferrer } from '../auto-events'
// Report tables shared by the signed-in report and the public stats page (SHARE-002).
// DASH-007: on the signed-in report a row's value links to the same report filtered by it.
// CONV-006: a row's revenue (for the selected goal) and revenue per visitor, in the report's currency; rows without
// revenue (the public stats page's reports other than its revenue report, SHARE-002) show neither column.
export const revenueHead = (rows: any[]) => rows.some(row => row.revenue !== undefined) ? '<th scope="col" class="vane-number">Revenue</th><th scope="col" class="vane-number">Revenue per visitor</th>' : ''
export const revenueCells = (row: any) => row.revenue === undefined ? '' : `<td class="vane-number">${row.revenue === null ? '—' : money(row.revenue, row.currency)}</td><td class="vane-number">${row.revenuePerVisitor === null ? '—' : money(row.revenuePerVisitor, row.currency)}</td>`
export type FilterLink = (label: string) => string | null
export const filterCell = (label: string, filter?: FilterLink) => { const href = filter?.(label); return href ? `<a href="${escape(href)}" data-filter-link>${escape(label)}</a>` : escape(label) }
export const decimal = (value: unknown) => value === null || value === undefined ? '—' : Number(value).toLocaleString('en-US', { maximumFractionDigits: 2 })
export const percent = (value: unknown) => value === null || value === undefined ? '—' : `${Number(value).toFixed(1)}%`
export const duration = (value: unknown) => value === null || value === undefined ? '—' : `${Math.floor(Number(value) / 60)}m ${String(Number(value) % 60).padStart(2, '0')}s`
// METRIC-004: every metric links to its definition on the public methodology page.
export const definition = (anchor: string, text = 'Definition') => ` <a href="/methodology#${anchor}" data-definition="${anchor}">${escape(text)}</a>`
export const tile = (title: string, value: string, help: string, anchor = '') => `<section class="vane-panel"><h2>${escape(title)}</h2><p class="vane-metric">${escape(value)}</p><p class="vane-help">${escape(help)}${anchor ? definition(anchor) : ''}</p></section>`

// DASH-012: site search, shown when the owner names a search parameter.
export function searchPanel(search: any, param: string | undefined, filter?: { term: FilterLink; page: FilterLink }): string {
  if (!param) return ''
  const terms = search?.terms?.length ? `<div class="vane-table-scroll" role="region" aria-label="Search terms" tabindex="0"><table><caption class="vane-sr-only">Search terms</caption><thead><tr><th scope="col">Search term</th><th scope="col" class="vane-number">Searches</th><th scope="col" class="vane-number">Visitors</th>${changeHead}</tr></thead><tbody>${search.terms.map((row: any) => `<tr><th scope="row">${filterCell(row.term, filter?.term)}</th><td class="vane-number">${count(row.searches)}</td><td class="vane-number">${count(row.visitors)}</td>${change(row.searches, row.previous)}</tr>`).join('')}</tbody></table></div>` : '<p class="vane-empty">No search term has been searched by two different visitors yet.</p>'
  const starts = search?.startPages?.length ? `<div class="vane-table-scroll" role="region" aria-label="Pages searches start from" tabindex="0"><table><caption class="vane-sr-only">Pages searches start from</caption><thead><tr><th scope="col">Searched from</th><th scope="col" class="vane-number">Searches</th>${changeHead}</tr></thead><tbody>${search.startPages.map((row: any) => `<tr><th scope="row">${filterCell(row.path, filter?.page)}</th><td class="vane-number">${count(row.searches)}</td>${change(row.searches, row.previous)}</tr>`).join('')}</tbody></table></div>` : ''
  return panel('Site search', `<dl><dt>Searches</dt><dd>${count(search?.searches)}</dd><dt>Searches per searching visit</dt><dd>${decimal(search?.searchesPerVisit)}</dd><dt>Visits that exit after searching</dt><dd>${percent(search?.exitAfterSearch)}</dd></dl>${terms}${starts}`, `Terms from the ${param} parameter. A term appears once two different visitors have searched it on one day; terms that look like an email address or phone number are never stored.`)
}

// DASH-006: derived device, browser, operating system and screen classes; no user agent is stored.
export function dimensionTable(title: string, rows: any[] = [], filter?: FilterLink): string {
  if (!rows.length) return panel(title, '<p class="vane-empty">No page loads with device details in this period.</p>')
  // CONV-004: the device table also shows each class's visits, conversions and conversion rate.
  const converting = rows.some(row => row.conversions !== undefined)
  return panel(title, `<div class="vane-table-scroll" role="region" aria-label="${escape(title)}" tabindex="0"><table><caption class="vane-sr-only">${escape(title)}</caption><thead><tr><th scope="col">${escape(title.replace(/s$/, '').replace('Operating system version', 'Version').replace('Browser version', 'Version'))}</th><th scope="col" class="vane-number">Visitors</th><th scope="col" class="vane-number">Pageviews</th>${converting ? '<th scope="col" class="vane-number">Visits</th><th scope="col" class="vane-number">Conversions</th><th scope="col" class="vane-number">Conversion rate</th>' + revenueHead(rows) : ''}${changeHead}</tr></thead><tbody>${rows.map(row => `<tr><th scope="row">${filterCell(String(row.label).trim(), filter)}</th><td class="vane-number">${count(row.visitors)}</td><td class="vane-number">${count(row.pageviews)}</td>${converting ? `<td class="vane-number">${count(row.visits)}</td><td class="vane-number">${count(row.conversions)}</td><td class="vane-number">${percent(row.conversionRate)}</td>${revenueCells(row)}` : ''}${change(row.visitors, row.previous)}</tr>`).join('')}</tbody></table></div>`)
}

// CONV-001: each goal's conversions, unique converting visitors and conversion rate against unique visitors.
export function conversionTable(rows: any[] = [], filter?: FilterLink): string {
  if (!rows.length) return ''
  return panel('Goal conversion rates', `<div class="vane-table-scroll" role="region" aria-label="Goal conversion rates" tabindex="0"><table><caption class="vane-sr-only">Goal conversion rates</caption><thead><tr><th scope="col">Goal</th><th scope="col" class="vane-number">Conversions</th><th scope="col" class="vane-number">Converting visitors</th><th scope="col" class="vane-number">Conversion rate</th>${changeHead}</tr></thead><tbody>${rows.map(row => `<tr><th scope="row">${filterCell(row.label, filter)}</th><td class="vane-number">${count(row.count)}</td><td class="vane-number">${count(row.converters)}</td><td class="vane-number">${percent(row.conversionRate)}</td>${change(row.count, row.previous)}</tr>`).join('')}</tbody></table></div>`, 'Converting visitors are distinct daily visitor hashes with the goal, summed over the days, like unique visitors; the rate divides them by unique visitors.')
}

// DASH-003 (with METRIC-003 and METRIC-006): top, entry and exit pages, each over its own page loads and their visits.
export function pageTable(title: string, rows: any[] = [], journey?: (path: string) => string, filter?: FilterLink, showScrollSamples = false): string {
  if (!rows.length) return panel(title, '<p class="vane-empty">No timed visits in this period. Page tables count page loads collected with a time and visitor hash.</p>')
  // A public reader who may not see the goals gets rows without conversions (SHARE-002).
  const converting = rows.some(row => row.conversions !== undefined)
  const scrollHead = showScrollSamples
    ? '<th scope="col" class="vane-number">Measured<br>views</th><th scope="col" class="vane-number">Avg. scroll<br>depth</th><th scope="col" class="vane-number">Reached<br>75%</th>'
    : '<th scope="col" class="vane-number">Scroll depth (average)</th><th scope="col" class="vane-number">Reached 75%</th>'
  const samples = (row: { scrollSamples: number; pageviews: number }) => showScrollSamples
    ? `<td class="vane-number">${count(row.scrollSamples)} of ${count(row.pageviews)}</td>` : ''
  return panel(title, `<div class="vane-table-scroll" role="region" aria-label="${escape(title)}" tabindex="0"><table${showScrollSamples ? ' data-scroll-samples' : ''}><caption class="vane-sr-only">${escape(title)}</caption><thead><tr><th scope="col">Path</th><th scope="col" class="vane-number">Visitors</th><th scope="col" class="vane-number">Pageviews</th><th scope="col" class="vane-number">Visits</th><th scope="col" class="vane-number">Bounce rate</th><th scope="col" class="vane-number">Visit duration (median / average)</th><th scope="col" class="vane-number">Time on page (median / average)</th>${scrollHead}${converting ? '<th scope="col" class="vane-number">Conversions</th><th scope="col" class="vane-number">Conversion rate</th>' : ''}${revenueHead(rows)}${changeHead}${journey ? '<th scope="col"><span class="vane-sr-only">Journeys</span></th>' : ''}</tr></thead><tbody>${rows.map(row => `<tr><th scope="row">${filterCell(row.path, filter)}</th><td class="vane-number">${count(row.visitors)}</td><td class="vane-number">${count(row.pageviews)}</td><td class="vane-number">${count(row.visits)}</td><td class="vane-number">${percent(row.bounceRate)}</td><td class="vane-number">${duration(row.medianDuration)} / ${duration(row.averageDuration)}</td><td class="vane-number">${duration(row.medianTimeOnPage)} / ${duration(row.averageTimeOnPage)}</td>${samples(row)}<td class="vane-number">${percent(row.averageScrollDepth)}</td><td class="vane-number">${percent(row.reached75Share)}</td>${converting ? `<td class="vane-number">${count(row.conversions)}</td><td class="vane-number">${percent(row.conversionRate)}</td>` : ''}${revenueCells(row)}${change(row.visitors, row.previous)}${journey ? `<td><a href="${escape(journey(row.path))}" aria-label="Journeys ${escape(title === 'Entry pages' ? 'entering at' : 'through')} ${escape(row.path)}">Journeys</a></td>` : ''}</tr>`).join('')}</tbody></table></div>`)
}

// CONV-003: automatic events by kind and detail, with missing paths broken down by referring hostname.
export function automaticTable(rows: AutomaticEventRow[] = [], kinds: string[] = [], missingPathReferrers: MissingPathReferrer[] = [], redirect?: (path: string) => string): string {
  if (!kinds.length) return ''
  if (!rows.length) return panel('Automatic events', '<p class="vane-empty">No automatic events in this period.</p>')
  const totals = `<div class="vane-table-scroll" role="region" aria-label="Automatic events" tabindex="0"><table><caption class="vane-sr-only">Automatic events</caption><thead><tr><th scope="col">Event</th><th scope="col">Detail</th><th scope="col" class="vane-number">Events</th>${changeHead}</tr></thead><tbody>${rows.map(row => `<tr><th scope="row">${escape(({ outbound: 'Outbound link', download: 'File download', '404': '404 page', form: 'Form submission' } as Record<string, string>)[row.kind] ?? row.kind)}</th><td>${escape(row.label)}${redirect && row.kind === '404' && row.count >= 2 && row.label.startsWith('/') ? ` <a href="${escape(redirect(row.label))}">Draft a redirect</a>` : ''}</td><td class="vane-number">${count(row.count)}</td>${change(row.count, row.previous)}</tr>`).join('')}</tbody></table></div>`
  const referrers = missingPathReferrers.map(row => `<tr><th scope="row">${escape(row.path)}</th><td>${escape(row.hostname ?? 'No referrer recorded')}</td><td class="vane-number">${count(row.count)}</td>${change(row.count, row.previous)}</tr>`).join('')
  const breakdown = referrers ? `<div class="vane-table-scroll" role="region" aria-label="404 hits by referring hostname" tabindex="0"><table><caption>404 hits by referring hostname</caption><thead><tr><th scope="col">Missing path</th><th scope="col">Referring hostname</th><th scope="col" class="vane-number">Hits</th>${changeHead}</tr></thead><tbody>${referrers}</tbody></table></div>` : ''
  return panel('Automatic events', totals + breakdown)
}

// Keep the linked text and its filter value identical to the stored tag.
export function campaignCell(name: string, filter?: FilterLink) {
  const prefix = campaignPrefix(name)
  return (prefix ? `<small><span>${escape(prefix.trimEnd())}</span></small> ` : '') + filterCell(name, filter)
}

// DASH-004: channel, source, referrer and UTM tables; each visit counts under its first page load's value.
export function visitTable(title: string, column: string, rows: any[] = [], filter?: FilterLink): string {
  if (!rows.length) return panel(title, '<p class="vane-empty">No timed visits with this detail in this period.</p>')
  const cell = column === 'utm_campaign' ? campaignCell : filterCell
  return panel(title, `<div class="vane-table-scroll" role="region" aria-label="${escape(title)}" tabindex="0"><table><caption class="vane-sr-only">${escape(title)}</caption><thead><tr><th scope="col">${escape(column)}</th><th scope="col" class="vane-number">Visitors</th><th scope="col" class="vane-number">Visits</th><th scope="col" class="vane-number">Bounce rate</th><th scope="col" class="vane-number">Visit duration (median / average)</th><th scope="col" class="vane-number">Conversions</th><th scope="col" class="vane-number">Conversion rate</th>${revenueHead(rows)}${changeHead}</tr></thead><tbody>${rows.map(row => `<tr><th scope="row">${cell(row.label, filter)}</th><td class="vane-number">${count(row.visitors)}</td><td class="vane-number">${count(row.visits)}</td><td class="vane-number">${percent(row.bounceRate)}</td><td class="vane-number">${duration(row.medianDuration)} / ${duration(row.averageDuration)}</td><td class="vane-number">${count(row.conversions)}</td><td class="vane-number">${percent(row.conversionRate)}</td>${revenueCells(row)}${change(row.visitors, row.previous)}</tr>`).join('')}</tbody></table></div>`)
}
