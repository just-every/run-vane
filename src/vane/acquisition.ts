import { insist, type Site } from './core'
import { dimensionOf, parseFilters, type Filter } from './segments'
import { keptValue, redactPath } from './paths'
import { sourceNameSql } from './sources'

export const acquisitionFields = ['source', 'utm_campaign', 'utm_source', 'utm_medium'] as const
export type Acquisition = typeof acquisitionFields[number]

export function entryFilters(input: unknown) {
  const filters = parseFilters(input)
  insist(!Array.isArray(input) || input.every(s => String(s).trim()), 'filter', 'Remove empty filters.')
  for (const f of filters) {
    insist((f.dimension === 'device' || acquisitionFields.some(name => name === f.dimension)) && (f.op === 'is' || f.op === 'is_not'),
      'filter', 'Use device, source, utm_campaign, utm_source or utm_medium with is or is_not, for example device:is:mobile.')
    if (f.dimension === 'device') {
      insist(['mobile', 'desktop', 'tablet'].includes(f.value), 'filter', 'Use mobile, desktop or tablet for device.')
    } else insist(keptValue(f.value) === f.value && redactPath(f.value) === f.value, 'filter', 'Use a public acquisition label of up to 100 characters.')
  }
  return filters
}

// Use the native report's first-page expressions for both the funnel and goal cohorts.
export function entryWhere(value: Site, filters: Filter[], alias: string) {
  const expression = (f: Filter) => f.dimension === 'source'
    ? sourceNameSql(value.config.sourceRules, alias + '.source')
    : dimensionOf(f.dimension)!.sql!(alias)
  return {
    sql: filters.map(f => `COALESCE(${expression(f)},'') ${f.op === 'is' ? '=' : '<>'} ?`).join(' AND ') || '1',
    params: filters.map(f => f.value),
  }
}
