import { insist, type Site } from './core'
import { parseFilters, type Filter } from './segments'
import { keptValue, redactPath } from './paths'
import { sourceNameSql } from './sources'

export const acquisitionFields = ['source', 'utm_campaign', 'utm_source', 'utm_medium'] as const
export type Acquisition = typeof acquisitionFields[number]

export function acquisitionFilters(input: unknown) {
  const filters = parseFilters(input)
  insist(!Array.isArray(input) || input.every(s => String(s).trim()), 'filter', 'Remove empty acquisition filters.')
  for (const f of filters) {
    insist(acquisitionFields.some(name => name === f.dimension) && (f.op === 'is' || f.op === 'is_not'),
      'filter', 'Use source, utm_campaign, utm_source or utm_medium with is or is_not, for example utm_campaign:is:winter.')
    insist(keptValue(f.value) === f.value && redactPath(f.value) === f.value, 'filter', 'Use a public acquisition label of up to 100 characters.')
  }
  return filters
}

// Both reads test the named source and tags on the first page of the visit, even
// when the step or outcome was recorded on a later, differently tagged page.
export function acquisitionWhere(value: Site, filters: Filter[], alias: string) {
  const expressions: Record<Acquisition, string> = {
    source: sourceNameSql(value.config.sourceRules, alias + '.source'),
    utm_campaign: `NULLIF(${alias}.campaign,'none')`,
    utm_source: alias + '.utm_source',
    utm_medium: alias + '.utm_medium',
  }
  return {
    sql: filters.map(f => `COALESCE(${expressions[f.dimension as Acquisition]},'') ${f.op === 'is' ? '=' : '<>'} ?`).join(' AND ') || '1',
    params: filters.map(f => f.value),
  }
}
