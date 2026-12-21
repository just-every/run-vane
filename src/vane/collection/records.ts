import { statement, type Env } from '../core'
import { isProxied } from '../proxy/ingress'
import { goalApplies } from '../goals'
import { propertiesMatch } from '../properties'
import type { RawRecord } from '../raw'
import type { PreparedPageview } from './context'

export function pageviewRecord(request: Request, plan: PreparedPageview): RawRecord {
 const { event: e, value, payload, today, visitor, now, device: d, geo, identity } = plan
 return { id: plan.eventId, site_id: value.id, day: today, kind: 'pageview', path: e.path, source: e.source, campaign: e.campaign,
  consent: payload.consent, sample_rate: value.config.sampleRate, visitor, at: now, device: d.device, browser: d.browser, browser_version: d.browserVersion,
  os: d.os, os_version: d.osVersion, screen: d.screen, search: plan.search, hostname: e.hostname, utm_source: e.utmSource, utm_medium: e.utmMedium,
  utm_term: e.utmTerm, utm_content: e.utmContent, paid_click: e.paidClick, query: e.query, channel: plan.channel, referrer: e.referrer,
  country: geo.country, region: geo.region, city: geo.city, metro_code: geo.metro_code, consented_visitor: identity?.hash ?? null,
  consented_created_at: identity?.createdAt ?? null, consented_expires_at: identity?.expiresAt ?? null, transport: isProxied(request) ? 'proxy' : 'direct' }
}
function pageGoalNames(plan: PreparedPageview): string[] {
 const goals = [...Object.entries(plan.value.config.goals), ...Object.entries(plan.value.config.customGoals ?? {})
  .filter(([, goal]) => goal.path && goal.depth === undefined && propertiesMatch(goal.props, plan.props.kept))
  .map(([name, goal]) => [name, goal.path!] as [string, string])]
 return goals.filter(([, goal]) => goalApplies(goal, plan.event.hostname, plan.event.path)).map(([kind]) => kind)
}

export function pageGoalStatements(env: Env, batchId: string, prepared: PreparedPageview[], pages: RawRecord[]) {
 const statements: D1PreparedStatement[] = []
 // Bind each page once, even if every rule matches. Keep each JSON value
 // below D1's 2 MB limit and all inserts inside the admission transaction.
 const columns = Object.keys(pages[0]!) as (keyof RawRecord)[]
 const expressions = columns.map(column => {
  const field = `json_extract(row.value,'$.page.${column}')`
  if (column === 'id') return field + "||':'||goal.value"
  if (column === 'kind') return 'goal.value'
  if (column === 'search') return 'NULL'
  return field
 })
 const insert = `INSERT OR IGNORE INTO vane_events(${columns.join(',')})
  SELECT ${expressions.join(',')} FROM json_each(?) row
  CROSS JOIN vane_collection_batch_admitted a ON a.batch_id=? AND a.record_index=json_extract(row.value,'$.index')
  CROSS JOIN json_each(row.value,'$.names') goal`
 const encoder = new TextEncoder()
 let chunk: string[] = [], bytes = 0
 function flush() {
  if (chunk.length) statements.push(statement(env, insert, '[' + chunk.join(',') + ']', batchId))
  chunk = []
  bytes = 0
 }
 prepared.forEach((plan, index) => {
  const names = pageGoalNames(plan)
  if (!names.length) return
  const row = JSON.stringify({ index, page: pages[index], names })
  const size = encoder.encode(row).length + 1
  if (bytes + size > 1_000_000) flush()
  chunk.push(row)
  bytes += size
 })
 flush()
 return statements
}
