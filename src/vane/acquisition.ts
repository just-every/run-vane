import { insist, type Site } from './core'
import { dimensionOf, parseFilters, type Filter } from './segments'
import { keptValue, redactPath, storedPath } from './paths'
import { sourceNameSql } from './sources'

export const acquisitionFields = ['source', 'utm_campaign', 'utm_source', 'utm_medium'] as const
export type Acquisition = typeof acquisitionFields[number]

export function isPublicEntryLabel(label: string) {
  return keptValue(label) === label && redactPath(label) === label
}

export function entryFilters(value: Site, input: unknown, metric?: 'purchase_value' | 'goal') {
  // Goals and funnels have their own entry projections without utm_content.
  const fields = ['entry', 'device', ...acquisitionFields]
  if (metric === 'purchase_value') fields.push('utm_content')
  if (metric === 'goal') fields.push('page')
  const filters = parseFilters(input)
  insist(!Array.isArray(input) || input.every(s => String(s).trim()), 'filter', 'Remove empty filters.')
  for (const f of filters) {
    insist(fields.includes(f.dimension) && (f.op === 'is' || f.op === 'is_not'),
      'filter', `Use ${fields.slice(0, -1).join(', ')} or ${fields.at(-1)} with is or is_not, for example entry:is:/offer.`)
    if (f.dimension === 'entry' || f.dimension === 'page') {
      // Collection stops at the first rewrite. A public output may itself match another rule.
      const publicOutput = value.config.rewrites?.some(rule => rule.to === f.value) && redactPath(f.value) === f.value
      insist(/^\/[A-Za-z0-9_./:-]*$/.test(f.value) && !f.value.includes('//') && !f.value.split('/').some(s => s === '.' || s === '..')
        && (publicOutput || storedPath(value.config, f.value) === f.value), 'filter', 'Use an exact public path as stored, without a host, query, fragment or wildcard.')
    } else if (f.dimension === 'device') {
      insist(['mobile', 'desktop', 'tablet'].includes(f.value), 'filter', 'Use mobile, desktop or tablet for device.')
    } else insist(isPublicEntryLabel(f.value), 'filter', 'Use a public acquisition label of up to 100 characters.')
  }
  return filters
}

// Use the native report's first-page expressions for visit entry filters.
export function entryWhere(value: Site, filters: Filter[], alias: string) {
  const expression = (f: Filter) => f.dimension === 'source'
    ? sourceNameSql(value.config.sourceRules, alias + '.source')
    : dimensionOf(f.dimension)!.sql!(alias)
  return {
    sql: filters.map(f => `COALESCE(${expression(f)},'') ${f.op === 'is' ? '=' : '<>'} ?`).join(' AND ') || '1',
    params: filters.map(f => f.value),
  }
}
