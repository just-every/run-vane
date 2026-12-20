import { clock } from '../clock'
import { allow, inScope, insist, site, statement, type Actor, type Env, type Site } from '../core'
import { publicPath, publicSearchPath, REFERRER_HOST } from '../paths'
import { bingPages } from '../bing/pages'
import { retentionCutoff } from '../retention'
import { localDay } from '../visitors'
import { dates, DAY, oldestDate, publicationStatus, shift, sourceToday, storedRange } from './dates'
import type { Range, SourceDay } from './types'

const limit = 20
interface Counts { clicks: number; impressions: number; position: number }
type Target = { page: string; path: string; origin: string }
type Day = SourceDay & Counts
type Page = Counts & { page: string; path: string; period: string; observed: string; rank: number }

// Only return canonical, site-bound labels. Recheck even historical and restored data.
function validProperty(property: string, origins: string[]) {
  if (property.startsWith('sc-domain:')) {
    const domain = property.slice(10)
    return REFERRER_HOST.test(domain) && origins.some(origin => {
      const host = new URL(origin).hostname
      return host === domain || host.endsWith('.' + domain)
    })
  }
  try {
    const url = new URL(property)
    return origins.includes(url.origin) && property === url.origin + url.pathname && publicPath(url.pathname)
  } catch { return false }
}

function withinProperty(property: string, origin: string, page: string) {
  return validProperty(property, [origin]) && (property.startsWith('sc-domain:') || page.startsWith(property))
}

function metrics(data: Counts[]) {
  if (!data.length) return null
  let clicks = 0, impressions = 0, weighted = 0
  for (const row of data) {
    clicks += row.clicks
    impressions += row.impressions
    weighted += row.position * row.impressions
  }
  return { clicks, impressions, ctr: impressions ? clicks / impressions : null, position: impressions ? weighted / impressions : null }
}

// One D1 batch keeps both periods, the source selection and all publication pointers consistent.
// Never load query grains, pending snapshots, connection credentials or unpublished replacements.
async function evidence(env: Env, value: Site, previous: Range, current: Range, cutoff: string, target?: Target) {
  const source = `WITH visible AS (
    SELECT d.*, o.clicks, o.impressions, o.position
    FROM vane_search_days d
    LEFT JOIN vane_search_connections c ON c.site_id=d.site_id
    LEFT JOIN vane_search_rows o ON d.status='final' AND o.site_id=d.site_id AND o.day=d.day
      AND o.snapshot_id=d.snapshot_id AND o.grain='overall' AND o.query='' AND o.page=''
    WHERE d.site_id=? AND d.day IN (SELECT value FROM json_each(?)) AND d.day>=?
      AND d.day>=COALESCE((SELECT MAX(before_day) FROM vane_deletions WHERE site_id=d.site_id),'0000-01-01')
      AND (c.site_id IS NULL OR d.property=c.property)
  )`
  const params = [value.id, JSON.stringify([...dates(previous), ...dates(current)]), cutoff]
  const [state, days, pages] = await env.DB.batch([
    statement(env, `SELECT s.version, c.site_id AS connected, c.property,
      (SELECT MAX(before_day) FROM vane_deletions WHERE site_id=s.id) AS erasedBefore
      FROM vane_sites s LEFT JOIN vane_search_connections c ON c.site_id=s.id WHERE s.id=?`, value.id),
    statement(env, source + ' SELECT * FROM visible ORDER BY day', ...params),
    statement(env, source + `, grouped AS (
      SELECT r.page, r.path, CASE WHEN r.day>=? THEN 'current' ELSE 'previous' END AS period,
        SUM(r.clicks) AS clicks, SUM(r.impressions) AS impressions,
        COALESCE(SUM(r.position*r.impressions)/NULLIF(SUM(r.impressions),0),0) AS position,
        GROUP_CONCAT(r.day) AS observed
      FROM visible d JOIN vane_search_rows r ON r.site_id=d.site_id AND r.day=d.day AND r.snapshot_id=d.snapshot_id
      WHERE d.clicks IS NOT NULL AND r.grain='page' AND r.query='' AND r.path<>'' AND length(r.path)<=200
        AND length(r.page)<=500 ${target ? 'AND r.page=? AND r.path=?' : ''}
      GROUP BY r.page,r.path,period
    ), ranked AS (
      SELECT *, DENSE_RANK() OVER (ORDER BY exposure DESC,page,path) AS rank FROM (
        SELECT *, SUM(impressions) OVER (PARTITION BY page,path) AS exposure FROM grouped
      )
    ) SELECT * FROM ranked WHERE rank<=? ORDER BY rank`, ...params, current.from, ...(target ? [target.page, target.path] : []), limit + 1)
  ])
  const sourceState = state!.results[0] as { version: number; connected: string | null; property: string | null; erasedBefore: string | null } | undefined
  insist(sourceState?.version === value.version, 'search_changed', 'Site settings changed. Read the site again.', 409)
  return {
    connection: sourceState.connected ? sourceState : undefined,
    erasedBefore: sourceState.erasedBefore,
    days: days!.results as unknown as Day[],
    pages: pages!.results as unknown as Page[],
  }
}

export async function searchPages(env: Env, actor: Actor, siteId: string, from: string, to: string, source: unknown = 'google', page?: unknown) {
  allow(actor, 'analyst')
  inScope(actor, siteId)
  const value = await site(env, siteId)
  const now = clock()
  const cutoff = retentionCutoff(value.config, localDay(now, value.config.timeZone ?? 'UTC')) ?? '0000-01-01'
  insist(page === undefined || typeof page === 'string' && page.length <= 500, 'invalid_arguments', 'Choose one public page.')
  if (source === 'bing') return bingPages(env, value, from, to, now, cutoff, page)
  insist(source === 'google', 'invalid_arguments', 'Choose google or bing.')
  const today = sourceToday(now)
  const current = storedRange(from, to), length = (Date.parse(to) - Date.parse(from)) / DAY
  insist(from >= '0001-01-01' && length <= 31 && to <= shift(today, 1), 'search_range', 'Choose 1–31 Pacific days through today, with an exclusive end.')
  const previous = { from: shift(from, -length), to: from }
  const origins = [value.origin, ...(value.config.origins ?? [])]
  let target: Target | undefined
  if (page !== undefined) {
    // Compare literal labels. URL parsing would normalize dot segments and other aliases.
    const origin = origins.find(origin => page.startsWith(origin + '/'))
    insist(origin && publicSearchPath(page.slice(origin.length)), 'invalid_arguments', 'Choose a registered origin plus an exact public path.')
    target = { page, path: page.slice(origin.length), origin }
  }
  const { connection, erasedBefore, days, pages } = await evidence(env, value, previous, current, cutoff, target)
  const property = connection ? connection.property : days[0]?.property ?? null
  insist(!days.some(day => day.property !== property) && (property === null || validProperty(property, origins)),
    'search_property', 'The stored property cannot be safely compared for this site.')

  if (target && property) insist(withinProperty(property, target.origin, target.page),
    'invalid_arguments', 'Choose a page within the property.')

  const oldest = oldestDate(now)
  function window(range: Range) {
    const final: Day[] = [], pending: string[] = [], missing: string[] = []
    for (const date of dates(range)) {
      const row = days.find(d => d.day === date)
      const status = publicationStatus(date, row, connection?.property ?? null, today, oldest)
      if (status === 'final' && row?.clicks != null) final.push(row)
      else if (status === 'pending' && date >= cutoff && (!erasedBefore || date >= erasedBefore)) pending.push(date)
      else missing.push(date)
    }
    return { ...range, ...(target && { clipped: range.from < cutoff || !!erasedBefore && range.from < erasedBefore }),
      status: !final.length ? 'unavailable' : final.length === length ? 'complete' : 'partial',
      coverage: { finalizedDays: final.length, requestedDays: length },
      overall: metrics(final), pending, missing,
      finalized: final.map(d => ({ day: d.day, checkedAt: d.checked_at, publishedAt: d.published_at, ...metrics([d]) })) }
  }

  function observation(row: Page) {
    return { ...metrics([row])!, days: row.observed.split(',').sort() }
  }
  type Observation = ReturnType<typeof observation> | null
  const result = new Map<string, { page: string; current: Observation; previous: Observation }>()
  let withheld = false
  for (const row of pages) {
    if (row.rank > limit) continue
    if (!publicPath(row.path) || !property || !origins.some(origin =>
      row.page === origin + row.path && withinProperty(property, origin, row.page))) {
      withheld = true
      continue
    }
    const entry = result.get(row.page) ?? { page: row.page, current: null, previous: null }
    if (row.period === 'current') entry.current = observation(row)
    else entry.previous = observation(row)
    result.set(row.page, entry)
  }
  function changes(a: Observation, b: Observation) {
    if (a?.days.length !== length || b?.days.length !== length) return null
    return {
      clicks: a.clicks - b.clicks, impressions: a.impressions - b.impressions,
      ctrPoints: a.ctr === null || b.ctr === null ? null : (a.ctr - b.ctr) * 100,
      position: a.position === null || b.position === null ? null : a.position - b.position,
    }
  }
  return {
    site_id: siteId, source: 'Google Search Console web', timeZone: 'America/Los_Angeles', property,
    connection: !connection ? 'disconnected' : property ? 'connected' : 'choose-property',
    current: window(current), previous: window(previous), limit: target ? 1 : limit, withheld,
    ...(target && { selection: { kind: 'google-page', value: target.page } }),
    pages: [...result.values()].map(page => ({ ...page, change: changes(page.current, page.previous) })),
    truncated: pages.some(row => row.rank > limit),
    guidance: 'Exclusive ends. Overall uses finalized property rows only. ' + (target
      ? 'Exact retained page label after rewrites. Empty means unknown or withheld. '
      : 'Page rows are source-limited, ranked by combined impressions. ') + 'Missing rows are unknown. Change is current minus previous only with every day observed. ctrPoints uses percentage points. CTR is clicks / impressions and position is impression-weighted. Reread both windows after corrections. No visit or sale attribution.'
  }
}
