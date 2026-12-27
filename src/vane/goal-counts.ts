import type { Env, Site } from './core'
import { refreshVisitFacts } from './analytics/visits'
import { touch } from './analytics/visits/consented'
import { dimension, goalVisitsSql } from './analytics/visits/sql'
import { entryWhere, type Acquisition } from './acquisition'
import { sourceNameSql } from './sources'
import type { Filter } from './segments'
import type { GoalUnit } from './goal-outcome'

const DAY = 86400000
const date = (at: number) => new Date(at).toISOString().slice(0, 10)
export type GoalDimension = Acquisition | 'utm_content' | 'entry_page' | 'consentedAttribution'
const pageToken = `CASE WHEN typeof(go.token)='blob' THEN substr(go.token,1,16) ELSE substr(go.token,1,length(s.site_id)+37) END`
// Every occurrence of one goal (or of page loads) whose local day can fall in the window, with its instant, traffic
// source and the visit its page load belongs to. Imported history has no instant (at IS NULL).
const occurrences = (kind: 'goal' | 'pageview') => `SELECT gg.at_offset+unixepoch(gc.day)*1000 AS at,gc.day AS day,
  ${kind === 'goal' ? 'pg.visit_id' : 'gg.visit_id'} AS visit
  FROM vane_raw_contexts gc JOIN vane_raw_sites s ON s.site=gc.site
  CROSS JOIN vane_raw_groups gg ON gg.context=gc.context
  ${kind === 'goal' ? `CROSS JOIN vane_raw_occurrences go ON go.group_id=gg.group_id
  LEFT JOIN vane_raw_occurrences po ON po.site=go.site AND po.token=${pageToken}
  LEFT JOIN vane_raw_groups pg ON pg.group_id=po.group_id` : ''}
  WHERE s.site_id=?1 AND gc.day>=?2 AND gc.day<?3 AND gc.kind=${kind === 'goal' ? '?4' : "'pageview'"}`

// CONV-002: a linked event inherits its page's site day. Its receipt must still
// precede the rule's end and the read (?9). UTC and unlinked hits use receipt time.
// Keep both sides of the union since a UTC window can exclude the linked page.
const visits = `WITH goals AS (${occurrences('goal')}), pages AS (${occurrences('pageview')}),
  members AS (
    SELECT visit,1 AS hit FROM goals WHERE at>=?5 AND
      CASE WHEN ?9 IS NOT NULL AND visit IS NOT NULL THEN day>=?7 AND day<?8 AND at<?9 ELSE at<?6 END
    UNION ALL SELECT DISTINCT visit,0 FROM pages WHERE at>=?5 AND at<?6 AND visit IS NOT NULL
  ), counts AS (
    SELECT visit,SUM(hit) AS events,1-MIN(hit) AS base FROM members GROUP BY visit
  ), entries AS (
    SELECT m.*,f.site,?1 AS site_id,f.started AS at,h.consented_visitor,
      ${(['path','source','campaign','utm_source','utm_medium','utm_content','device'] as const).map(key => `${dimension(key, 'h')} AS ${key}`).join(',')}
    FROM counts m LEFT JOIN vane_visit_facts f ON f.visit=m.visit
    LEFT JOIN vane_raw_occurrences e ON e.raw_id=f.first_raw
    LEFT JOIN vane_raw_groups g ON g.group_id=e.group_id
    LEFT JOIN vane_raw_contexts h ON h.context=g.context
  )`

// One credit per model per converting visit. The lookup is the dashboard's
// retained-history lookup, cut at visit entry, independent of the UTC report start.
const credits = `, touches AS MATERIALIZED (
    SELECT ${touch(false, true)} AS first_touch,${touch(true, true)} AS last_touch
    FROM eligible c WHERE events>0 AND consented_visitor IS NOT NULL
  ), models AS (
    SELECT 'First touch' AS model,first_touch AS labels FROM touches
    UNION ALL SELECT 'Last non-direct touch',COALESCE(last_touch,json_array('direct',NULL,NULL)) FROM touches
  )
  SELECT model,json_extract(labels,'$[0]') AS source,json_extract(labels,'$[1]') AS utm_campaign,
    json_extract(labels,'$[2]') AS utm_medium,COUNT(*) AS conversions
  FROM models GROUP BY model,labels ORDER BY model,conversions DESC,labels`

// Visits that loaded one page, at any step.
const loaded = `SELECT lg.visit_id FROM vane_raw_contexts lc JOIN vane_raw_sites ls ON ls.site=lc.site
  CROSS JOIN vane_raw_groups lg ON lg.context=lc.context
  WHERE ls.site_id=?1 AND lc.day>=?2 AND lc.day<?3 AND lc.kind='pageview' AND ${dimension('path', 'lc')}=? AND lg.visit_id IS NOT NULL`

const rate = (n: number, d: number) => d ? Math.round(n / d * 10000) / 10000 : null

/** The visits with each goal over whole site days, for all goals in one read. */
export async function goalVisits(env: Env, siteId: string, from: string, to: string) {
  const scope = JSON.stringify([siteId])
  await refreshVisitFacts(env, scope, from, to)
  const { results } = await env.DB.prepare(goalVisitsSql).bind(scope, from, to).all<{ goal: string; visits: number }>()
  return new Map(results.map(row => [row.goal, Number(row.visits)]))
}

export async function goalCounts(env: Env, value: Site, name: string,
  window: { start: number, end: number, days: { from: string, to: string }, siteEventUntil: number | null },
  filters: Filter[], field: GoalDimension | undefined, unit: GoalUnit) {
  const { start, end, days, siteEventUntil } = window
  const first = date(start - DAY), last = date(end + DAY)
  const bounds = [value.id, first, last, name, start, end, days.from, days.to]
  const paged = filters.filter(f => f.dimension === 'page')
  const entry = entryWhere(value, filters.filter(f => f.dimension !== 'page'), 'a')
  const where = { sql: [entry.sql, ...paged.map(f => `a.visit ${f.op === 'is' ? 'IN' : 'NOT IN'} (${loaded})`)].join(' AND '),
    params: [...entry.params, ...paged.map(f => f.value)] }
  const cohort = `${visits}, eligible AS (SELECT * FROM entries a WHERE ${filters.length ? 'a.visit IS NOT NULL AND' : ''} ${where.sql})`
  const args = [...bounds, siteEventUntil, ...where.params]
  const attribution = field === 'consentedAttribution'
  const column = field === 'utm_campaign' ? "NULLIF(campaign,'none')" : field === 'entry_page' ? 'path' : field === 'utm_medium' || field === 'utm_source' || field === 'utm_content' ? field : 'NULL'
  const group = `${cohort} SELECT ${sourceNameSql(value.config.sourceRules, 'source')} AS label,${column} AS tag,
    SUM(events) AS events,SUM(base) AS base,SUM(events>0 AND visit IS NOT NULL) AS converted
    FROM eligible GROUP BY label,tag ORDER BY label,tag`
  if (start < end) await refreshVisitFacts(env, JSON.stringify([value.id]), first, last)
  const [groups, missing, models] = start < end ? await env.DB.batch<any>([
    env.DB.prepare(group).bind(...args),
    env.DB.prepare(`WITH goals AS (${occurrences('goal')})
      SELECT COUNT(*) FILTER (WHERE at IS NULL AND day>=?7 AND day<?8) AS untimed,
        COUNT(*) FILTER (WHERE visit IS NULL AND at>=?5 AND at<?6) AS unlinked FROM goals`).bind(...bounds),
    ...(attribution && value.config.consentedVisitors ? [env.DB.prepare(cohort + credits).bind(...args)] : []),
  ]) : []
  let numerator = 0, denominator = 0, converted = 0
  const sources = new Map<string | null, number>()
  const buckets = new Map<string | null, { numerator: number, denominator: number }>()
  for (const row of groups?.results ?? []) {
    const n = unit === 'events' ? row.events : row.converted
    numerator += n
    denominator += row.base
    converted += row.converted
    if (n) sources.set(row.label, (sources.get(row.label) ?? 0) + n)
    if (field && !attribution) {
      const key = field === 'source' ? row.label : row.tag
      const bucket = buckets.get(key) ?? { numerator: 0, denominator: 0 }
      bucket.numerator += n
      bucket.denominator += row.base
      buckets.set(key, bucket)
    }
  }
  const rows = models?.results ?? []
  const attributed = rows.reduce((n, row) => n + (row.model === 'First touch' ? row.conversions : 0), 0)
  return {
    untimed: missing?.results[0].untimed ?? 0, unlinked: missing?.results[0].unlinked ?? 0,
    numerator, denominator, rate: rate(numerator, denominator),
    by_source: [...sources].map(([source, value]) => ({ source, value })),
    breakdown: field && !attribution ? [...buckets].map(([value, b]) => ({ value, ...b, rate: rate(b.numerator, b.denominator) })) : undefined,
    attribution: attribution ? {
      enabled: !!value.config.consentedVisitors, unit: 'converting_visits', window: 'retained',
      through: 'Visit entry, including earlier retained pages outside the reporting window with the same site-specific consent grant.',
      current_lifetime_months: value.config.consentedVisitors ? value.config.consentLifetimeMonths ?? 13 : null,
      converting_visits: converted, attributed_visits: attributed, unattributed_visits: converted - attributed, rows,
    } : undefined,
  }
}
