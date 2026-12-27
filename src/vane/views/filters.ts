import { canAnalyze, escape, field, hidden, operation } from './html'
import { DIMENSIONS, encodeFilter, FILTER_OPS, filterText, MAX_FILTERS, pageFilterValue, validFilterValue, type Filter } from '../segments'
import type { ViewData } from './types'

// Older report results have only the effective dates and chart interval.
export function reportInputs(report: any) {
  return {
    compareFrom: report?.compare === 'custom' ? report.compareFrom ?? report.previousFrom : '',
    compareTo: report?.compare === 'custom' ? report.compareTo ?? report.previousTo : '',
    interval: report?.requestedInterval ?? report?.interval ?? '',
  }
}

// DASH-007: the report's own query, so a filter link or form keeps the range, comparison and other choices.
export function reportQuery(
  report: any, filters: string[] = report.filterParams ?? [], segment: string | null = report.segment?.id ?? null,
  journey: { path: string; mode: string; hostname?: string } | null = report.journey?.selected ? report.journey : null,
): URLSearchParams {
  const query = new URLSearchParams({ section: 'report' })
  // Let an automatic journey follow the busiest page as the audience changes.
  if (journey) {
    query.set('journey', journey.path)
    query.set('journeyMode', journey.mode)
    if (journey.hostname) query.set('journeyHost', journey.hostname)
  }
  const { compareFrom, compareTo, interval } = reportInputs(report)
  if (report.period === 'custom') { query.set('from', report.from); query.set('to', report.to) } else query.set('period', report.period)
  if (report.compare && report.compare !== 'previous') query.set('compare', report.compare)
  if (report.compare === 'custom') { query.set('compareFrom', compareFrom); query.set('compareTo', compareTo) }
  if (interval) query.set('interval', interval)
  if (report.weekdays) query.set('weekdays', 'on')
  if (report.importedOff) query.set('imported', 'off')
  if (report.metric && report.metric !== 'visitors') query.set('metric', report.metric)
  for (const key of ['group', 'goal', 'searchQuery', 'searchProvider']) if (report[key]) query.set(key, report[key])
  if (report.host) { query.set('hostOp', report.host.op); query.set('host', report.host.value) }
  if (segment) query.set('segment', segment)
  for (const filter of filters) query.append('filter', filter)
  return query
}

export const reportFields = (query: URLSearchParams) => [...query].map(([key, value]) => hidden(key, value)).join('')

// Remove an extra filter in place. For a condition supplied by a segment,
// keep the other conditions as ordinary filters without changing the saved set.
export function filterChoices(report: any) {
  const active: (Filter & { text: string })[] = report?.filters ?? []
  const all = active.map(encodeFilter), extra: string[] = report?.filterParams ?? []
  return active.map(({ text }, i) => {
    const encoded = all[i]!
    const inherited = Boolean(report.segment && !extra.includes(encoded))
    const remaining = (inherited || !report.segment ? all : extra).filter(p => p !== encoded)
    const href = remaining.length > MAX_FILTERS ? null
      : `?${reportQuery(report, remaining, inherited ? null : report.segment?.id)}`
    return { encoded, text, inherited, href }
  })
}

// Count effective conditions, including the saved ones, before offering a new filter.
export const canAddFilter = (report: any) => (report.filters?.length ?? 0) < MAX_FILTERS

// A table's row value links to the report filtered by that value (is), added to the filters already applied.
export function filterBy(report: any, dimension: string): (label: string) => string | null {
  if (!canAddFilter(report)) return () => null
  const page = dimension === 'page' || dimension === 'entry'
  return label => {
    if (!label || (dimension === 'utm_campaign' && label === 'none') || (page && !label.includes('/'))) return null
    const value = page ? pageFilterValue(label) : label
    if (!validFilterValue(value) || value.trim() !== value) return null
    const filter = encodeFilter({ dimension, op: 'is', value })
    return (report.filters ?? []).some((f: Filter) => encodeFilter(f) === filter) ? null : `?${reportQuery(report, [...(report.filterParams ?? []), filter])}#filters`
  }
}

export function filterPanel(data: ViewData, report: any): string {
  const active = filterChoices(report), params: string[] = report.filterParams ?? [], saved = data.segments ?? []
  const list = active.length ? `<ul class="vane-annotations" data-active-filters>${active.map(({ encoded, text, inherited, href }) =>
    `<li data-filter="${escape(encoded)}">${escape(text)}${inherited ? ' (from the segment)' : ''}${href ? ` <a href="${escape(href)}#filters" aria-label="Remove the filter ${escape(text)}">Remove</a>` : ' (remove an extra filter first)'}</li>`
  ).join('')}</ul>` : '<p class="vane-empty">No filters: the report counts every visit.</p>'
  const add = !canAddFilter(report)
    ? `<p class="vane-help">A report can use up to ${MAX_FILTERS} filters. Remove one before adding another.</p>`
    : `<form method="get" class="vane-filter" action="#filters">${reportFields(reportQuery(report))}<label>Dimension<select name="filterDimension" aria-label="Filter dimension">${Object.entries(DIMENSIONS).map(([key, d]) => `<option value="${key}">${escape(d.label)}</option>`).join('')}<option value="prop">Property (name below)</option></select></label>${field('Property name', 'filterKey', '', 'maxlength="40" placeholder="plan"')}<label>Comparison<select name="filterOp" aria-label="Filter comparison">${Object.entries(FILTER_OPS).map(([key, title]) => `<option value="${key}">${escape(title)}</option>`).join('')}</select></label>${field('Filter value', 'filterValue', '', 'required maxlength="200" placeholder="Organic Search or /blog/*"')}<button type="submit">Add filter</button></form>`
  // Applying a segment keeps extra filters. A condition in both sets counts once.
  const options = saved.map(s => {
    const selected = report.segment?.id === s.id
    const combined = new Set([...params, ...s.filters.map(f => encodeFilter(f as Filter))])
    const over = !selected && combined.size > MAX_FILTERS
    return `<option value="${escape(s.id)}"${selected ? ' selected' : ''}${over ? ' disabled' : ''}>${escape(s.name)}${over ? ' (too many filters)' : ''}</option>`
  }).join('')
  const choose = saved.length ? `<form method="get" class="vane-filter" action="#filters">${reportFields(reportQuery(report, params, null))}<label>Saved segment<select name="segment" aria-label="Saved segment"><option value="">None</option>${options}</select></label><button type="submit">Apply segment</button></form>` : ''
  const manage = data.site && canAnalyze(data.actor)
  const save = manage && active.length ? `<form action="/app/action" method="post" class="vane-filter">${operation('segment.save', data.site.id)}${reportFields(reportQuery(report, [], null))}${hidden('filters', active.map(f => f.encoded).join('\n'))}${field('Segment name', 'name', report.segment?.name ?? '', 'required maxlength="60" placeholder="Organic mobile"')}<button>Save as segment</button></form>` : ''
  const segmentsList = saved.length ? `<ul class="vane-annotations" data-segments>${saved.map(s => `<li data-segment="${escape(s.name)}"><strong><a href="?${escape(reportQuery(report, [], s.id))}#filters">${escape(s.name)}</a></strong>: ${escape(s.filters.map(f => filterText(f as Filter)).join('; '))}${manage ? `<form action="/app/action" method="post" class="vane-inline-form">${operation('segment.delete', data.site.id)}${hidden('id', s.id)}<button aria-label="Delete the segment ${escape(s.name)}">Delete</button></form>` : ''}</li>`).join('')}</ul>` : ''
  const savedHelp = saved.length ? '<p class="vane-help">Apply a segment to keep your extra filters, or open a name below to use only its saved filters. Removing a condition here leaves the saved segment unchanged.</p>' : ''
  const help = `<p class="vane-help">Filters combine with AND and keep whole visits. Channel, source, referring page, UTM, entry page and device filters use the first load. Page, hostname, site search and goal filters look at every load. For those filters, “is not” and “does not contain” require that no load matches.</p>
    <p class="vane-help">For Page or Entry page, use blog.example.com/news for one host or /news across hosts. With “is” and “is not”, * matches within a path segment and ** can cross slashes. Row links treat stars literally. Type literal:/review* to select that exact path. The 200-character limit includes the hostname and any literal: prefix.</p>
    <p class="vane-help">“Contains” ignores ASCII case. “Matches” takes a regular expression without backreferences or lookaround. Imported history and automatic events have no visit, so filters leave them out. Coverage stays site-wide.</p>
    <p class="vane-help">Owners, administrators and analysts can save filters for the team. Everyone can apply them. Dates, the report hostname and the conversion goal stay with the report.</p>`
  return `<section class="vane-panel vane-filters${report.segment ? ' is-open' : ''}" id="filters"><h2>Filters and segments</h2>${report.segment ? `<p data-segment-applied>Segment: <strong>${escape(report.segment.name)}</strong>.</p>` : ''}${list}${add}${save}${choose}${savedHelp}${segmentsList}${help}</section>`
}
