import { day, insist, statement, type Env, type Site } from '../core'
import { publicSearchPath } from '../paths'
import { dates, DAY, shift, storedRange } from '../search-console/dates'
import type { Range } from '../search-console/types'
import { metrics } from './report'
import type { Stored } from './types'

const limit = 20
type Observation = Pick<Stored, 'day' | 'clicks' | 'impressions' | 'position_sum' | 'position_weight' | 'fetched_at'>
type Page = Observation & { page: string | null; rank: number }
type State = { version: number; property: string | null; lastSyncAt: number | null; failed: number; erasedBefore: string | null }

// Bing stores rewritten paths, never a verified host for each page. Do not construct URLs from them.
function safeProperty(property: string, site: Site) {
  try {
    const url = new URL(property)
    return [site.origin, ...(site.config.origins ?? [])].includes(url.origin) &&
      (property === url.origin || property === url.origin + url.pathname && publicSearchPath(url.pathname))
  } catch { return false }
}

// Read one consistent replacement snapshot. Check property and cadence across the full
// selection, including rows outside the result limit. Never read query grains or keys.
async function evidence(env: Env, site: Site, range: Range, cutoff: string, page?: string) {
  const fence = `(SELECT MAX(before_day) FROM vane_deletions WHERE site_id=?)`
  const source = `WITH visible AS (
    SELECT day, property, kind, page, clicks, impressions, position_sum, position_weight, fetched_at
    FROM vane_bing_rows
    WHERE site_id=? AND day IN (SELECT value FROM json_each(?))
      AND day>=? AND day>=COALESCE(${fence},'0000-01-01')
      AND query='' AND (kind='page' OR (kind='date' AND page=''))
  )`
  const params = [site.id, JSON.stringify(dates(range)), cutoff, site.id]
  const [state, properties, weekly, daily, pages] = await env.DB.batch<Record<string, unknown>>([
    statement(env, `SELECT s.version, c.property, c.last_sync_at AS lastSyncAt, c.error IS NOT NULL AS failed,
        ${fence} AS erasedBefore FROM vane_sites s LEFT JOIN vane_bing_connections c ON c.site_id=s.id
        WHERE s.id=?`, site.id, site.id),
    statement(env, source + ' SELECT DISTINCT property FROM visible LIMIT 2', ...params),
    statement(env, source + " SELECT DISTINCT day FROM visible WHERE kind='page' ORDER BY day", ...params),
    statement(env, source + ` SELECT day, clicks, impressions, 0 AS position_sum, 0 AS position_weight, fetched_at
      FROM visible WHERE kind='date' ORDER BY day`, ...params),
    statement(env, source + `, ranked AS (
        SELECT page, ROW_NUMBER() OVER (ORDER BY SUM(impressions) DESC, page) AS rank
        FROM visible WHERE kind='page' ${page ? 'AND page=?' : ''} GROUP BY page ORDER BY rank LIMIT ?
      )
      SELECT rank, CASE WHEN length(CAST(v.page AS BLOB))<=200 THEN v.page END AS page,
        day, clicks, impressions, position_sum, position_weight, fetched_at
      FROM visible v JOIN ranked r ON v.page=r.page WHERE v.kind='page' ORDER BY rank, day`, ...params, ...(page ? [page] : []), limit + 1)
  ])
  const config = state!.results[0] as State | undefined
  insist(config?.version === site.version, 'search_changed', 'Site settings changed. Read the site again.', 409)
  const stored = properties!.results.map(row => row.property as string)
  const property = config.property ?? stored[0] ?? null
  insist(stored.every(label => label === property) && (property === null || safeProperty(property, site)),
    'search_property', 'The stored property cannot be safely compared for this site.')
  return {
    config, property, weekly: weekly!.results.map(row => row.day as string),
    daily: daily!.results as unknown as Observation[], pages: pages!.results as unknown as Page[],
  }
}

function observed(row: Observation) {
  return { day: row.day, fetchedAt: row.fetched_at, ...metrics(row) }
}

function totals(rows: Observation[]) {
  if (!rows.length) return null
  const sum = { clicks: 0, impressions: 0, position_sum: 0, position_weight: 0 }
  for (const row of rows) {
    sum.clicks += row.clicks
    sum.impressions += row.impressions
    sum.position_sum += row.position_sum
    sum.position_weight += row.position_weight
  }
  const result = metrics(sum)
  if (rows.some(row => row.impressions && !row.position_weight)) result.position = null
  return result
}

// Called only after the shared search role and site checks. Bing supplies calendar
// labels, without a week boundary or time zone. UTC bounds requests only.
export async function bingPages(env: Env, site: Site, from: string, to: string, now: number, cutoff: string, page?: string) {
  insist(page === undefined || publicSearchPath(page), 'invalid_arguments', 'Choose one exact public Bing path.')
  const length = (Date.parse(to) - Date.parse(from)) / DAY
  insist(from >= '0001-01-01' && [7, 14, 21, 28].includes(length) && to <= day(now),
    'search_range', 'Choose 7, 14, 21 or 28 Bing dates with an exclusive end no later than today in UTC.')
  const requested = storedRange(from, to), preceding = { from: shift(from, -length), to: from }
  const { config, property, weekly, daily, pages } = await evidence(env, site, { from: preceding.from, to }, cutoff, page)
  const weeks = length / 7
  function window(range: Range) {
    const within = (date: string) => date >= range.from && date < range.to
    const labels = weekly.filter(within), days = daily.filter(row => within(row.day))
    // A gap of whole weeks is partial coverage. A change in weekday leaves
    // the underlying week boundaries ambiguous, so do not sum those rows.
    const irregular = new Set(labels.map(date => new Date(date).getUTCDay())).size > 1
    return {
      ...range, clipped: range.from < cutoff || !!config.erasedBefore && range.from < config.erasedBefore,
      weekly: { requestedWeeks: weeks, dates: labels,
        status: !labels.length ? 'unavailable' : irregular ? 'irregular' : labels.length === weeks ? 'observed' : 'partial' },
      daily: { requestedDays: length, status: !days.length ? 'unavailable' : days.length === length ? 'complete' : 'partial',
        overall: totals(days), observations: days.map(observed),
        missing: dates(range).filter(date => !days.some(row => row.day === date)) },
    }
  }
  const current = window(requested), previous = window(preceding)
  const weeklyComparison = current.clipped || previous.clipped ? 'clipped' :
    [current, previous].some(period => period.weekly.status !== 'observed') ? 'incomplete' :
    current.weekly.dates.every((date, i) => date === shift(previous.weekly.dates[i]!, length)) ? 'aligned' : 'misaligned'

  const selection = new Map<string, Page[]>()
  let withheld = false
  for (const row of pages) {
    if (row.rank > limit) continue
    if (!row.page || !publicSearchPath(row.page)) {
      withheld = true
      continue
    }
    const rows = selection.get(row.page) ?? []
    rows.push(row)
    selection.set(row.page, rows)
  }
  function pageWindow(rows: Page[], period: typeof current) {
    const values = rows.filter(row => period.weekly.dates.includes(row.day))
    if (!values.length) return null
    const status = period.weekly.status === 'irregular' ? 'irregular' : values.length === weeks ? 'observed' : 'partial'
    return { status, observations: values.map(observed), totals: status === 'irregular' ? null : totals(values) }
  }
  return {
    site_id: site.id, source: 'Bing Webmaster Tools', timeZone: null, property,
    connection: config.property === null ? 'disconnected' : 'connected',
    lastSyncAt: config.lastSyncAt, syncError: config.property === null ? null : !!config.failed,
    current, previous, weeklyComparison, limit: page ? 1 : limit, withheld, truncated: pages.some(row => row.rank > limit),
    ...(page && { selection: { kind: 'bing-path', value: page } }),
    pages: [...selection].map(([page, rows]) => {
      const entry = { page, current: pageWindow(rows, current), previous: pageWindow(rows, previous) }
      const a = entry.current?.totals, b = entry.previous?.totals
      if (weeklyComparison !== 'aligned' || entry.current?.status !== 'observed' || entry.previous?.status !== 'observed' || !a || !b)
        return { ...entry, change: null }
      return { ...entry, change: {
        clicks: a.clicks - b.clicks, impressions: a.impressions - b.impressions,
        ctrPoints: a.ctr === null || b.ctr === null ? null : (a.ctr - b.ctr) * 100,
        position: a.position === null || b.position === null ? null : a.position - b.position,
      } }
    }),
    guidance: 'Exclusive ends, Bing source dates. ' + (page
      ? 'Exact retained path across hosts and rewrites. No verified URL. Empty means unknown or withheld. '
      : 'Weekly top paths ranked by combined impressions. ') + 'Observed dates do not guarantee all pages. Daily all-vertical site totals have no position. No country or device breakdown. Never allocate weekly counts to days or add sources or datasets. Totals cover observations only. Missing means unknown. Change requires every aligned weekly row, current minus previous. CTR is clicks / impressions, ctrPoints in percentage points, position impression-weighted. Corrections replace rows without revision history. Check fetchedAt and reread both windows. No visit or sale attribution.'
  }
}
