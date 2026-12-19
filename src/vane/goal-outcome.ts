import { insist, rows, site, type Config, type Env, type Site } from './core'
import { clock } from './clock'
import { localMidnight } from './periods'
import { refreshVisitFacts } from './analytics/visits'
import { trackingOutagesFor } from './tracking-outages'

// A goal's outcome over a [from,to) UTC window, for an agent that must tell a real zero from a missing, partial or
// failed read. A page or scroll goal counts distinct visits with a qualifying page load; an event goal counts each
// accepted producer event once (its event ID is the dedupe key, so a retried send never counts twice). The answer
// names its rule revision, coverage and numerator/denominator. Nothing here reads or stores a visitor identifier.
export type GoalUnit = 'visits' | 'events'
export type Status = 'complete' | 'partial' | 'no_source' | 'read_failed'
type Rule = { kind: 'page', path: string, props?: Record<string, string> } | { kind: 'scroll', path: string, depth: number, props?: Record<string, string> } | { kind: 'event', event: string, props?: Record<string, string>, revenue: boolean }

const DAY = 86400000
const iso = (at: number) => new Date(at).toISOString()
const date = (at: number) => iso(at).slice(0, 10)

/** The site's current rule for a goal name, whichever settings list holds it. */
export function goalRule(config: Partial<Config>, name: string): Rule | null {
  if (Object.hasOwn(config.goals ?? {}, name)) return { kind: 'page', path: config.goals![name]! }
  if (Object.hasOwn(config.scrollGoals ?? {}, name)) { const g = config.scrollGoals![name]!; return { kind: 'scroll', path: g.path, depth: g.depth } }
  if (!Object.hasOwn(config.customGoals ?? {}, name)) return null
  const g = config.customGoals![name]!, props = g.props && Object.keys(g.props).length ? { props: g.props } : {}
  if (g.path) return g.depth === undefined ? { kind: 'page', path: g.path, ...props } : { kind: 'scroll', path: g.path, depth: g.depth, ...props }
  return { kind: 'event', event: g.event, revenue: g.revenue, ...props }
}

/** The goal's rule revisions from the site's approved settings history: each rule with the instant it took effect and the
 * instant a later approval replaced or removed it. Null when no approval dates the current rule (a site moved in). */
async function ruleRevisions(env: Env, value: Site, name: string, current: Rule) {
  const history = await rows<{ payload_json: string, approved_at: number }>(env, `SELECT payload_json,approved_at FROM vane_proposals
    WHERE state='approved' AND command IN ('site.create','site.configure') AND json_extract(payload_json,'$.siteId')=? ORDER BY approved_at,id`, value.id)
  const revisions: { revision: number, rule: Rule, since: number, until: number | null }[] = []
  let last = 'null'
  for (const p of history) {
    const rule = goalRule(JSON.parse(p.payload_json).config ?? {}, name), text = JSON.stringify(rule)
    if (text === last) continue
    last = text
    const open = revisions.at(-1)
    if (open && open.until === null) open.until = p.approved_at
    if (rule) revisions.push({ revision: revisions.length + 1, rule, since: p.approved_at, until: null })
  }
  return last === JSON.stringify(current) ? revisions : null
}

const pageToken = `CASE WHEN typeof(go.token)='blob' THEN substr(go.token,1,16) ELSE substr(go.token,1,length(s.site_id)+37) END`
// Every occurrence of one goal (or of page loads) whose local day can fall in the window, with its instant, traffic
// source and the visit its page load belongs to. Imported history has no instant (at IS NULL).
const occurrences = (kind: 'goal' | 'pageview') => `SELECT json_extract(gc.dimensions,'$[1]') AS source,gg.at_offset+unixepoch(gc.day)*1000 AS at,gc.day AS day,
  ${kind === 'goal' ? 'pg.visit_id' : 'gg.visit_id'} AS visit
  FROM vane_raw_contexts gc JOIN vane_raw_sites s ON s.site=gc.site
  CROSS JOIN vane_raw_groups gg ON gg.context=gc.context
  ${kind === 'goal' ? `CROSS JOIN vane_raw_occurrences go ON go.group_id=gg.group_id
  LEFT JOIN vane_raw_occurrences po ON po.site=go.site AND po.token=${pageToken}
  LEFT JOIN vane_raw_groups pg ON pg.group_id=po.group_id` : ''}
  WHERE s.site_id=?1 AND gc.day>=?2 AND gc.day<?3 AND gc.kind=?4`

async function counts(env: Env, value: Site, name: string, start: number, end: number, from: number, to: number) {
  // Local days around the window: a site's offset from UTC is under a day either way.
  const bounds = [value.id, date(start - DAY), date(end + DAY)]
  await refreshVisitFacts(env, JSON.stringify([value.id]), bounds[1]!, bounds[2]!)
  const [bySource, totals, untimed, base] = await env.DB.batch<any>([
    env.DB.prepare(`WITH g AS (${occurrences('goal')}) SELECT source,COUNT(*) AS events,COUNT(DISTINCT visit) AS visits FROM g WHERE at>=?5 AND at<?6 GROUP BY source ORDER BY source`).bind(...bounds, name, start, end),
    env.DB.prepare(`WITH g AS (${occurrences('goal')}) SELECT COUNT(*) AS events,COUNT(DISTINCT visit) AS visits,COALESCE(SUM(visit IS NULL),0) AS unlinked FROM g WHERE at>=?5 AND at<?6`).bind(...bounds, name, start, end),
    env.DB.prepare(`WITH g AS (${occurrences('goal')}) SELECT COUNT(*) AS n FROM g WHERE at IS NULL AND day>=?5 AND day<?6`).bind(...bounds, name, date(from), date(to)),
    env.DB.prepare(`WITH g AS (${occurrences('pageview')}) SELECT COUNT(DISTINCT visit) AS visits,COUNT(*) AS pageviews FROM g WHERE at>=?5 AND at<?6`).bind(...bounds, 'pageview', start, end),
  ])
  const t = totals.results[0], b = base.results[0]
  return { bySource: bySource.results as { source: string, events: number, visits: number }[], events: Number(t.events), visits: Number(t.visits), unlinked: Number(t.unlinked), untimed: Number(untimed.results[0].n), baseVisits: Number(b.visits) }
}

function windowOf(args: { from?: unknown, to?: unknown }) {
  const parse = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? Date.parse(v + 'T00:00:00Z') : NaN
  const from = parse(args.from), to = parse(args.to)
  insist(Number.isFinite(from) && Number.isFinite(to) && from < to, 'window', 'A goal read needs from and to as UTC dates, from before to (to is exclusive).')
  insist(to - from <= 366 * DAY, 'window', 'A goal read covers at most 366 days.')
  return { from, to }
}

/** The goal outcome answer; the caller has already checked the sponsor may read this site. */
export async function goalOutcome(env: Env, args: { site_id: string, goal: string, from?: unknown, to?: unknown, unit?: unknown }) {
  const value = await site(env, args.site_id), name = args.goal, { from, to } = windowOf(args), now = clock()
  insist(args.unit === undefined || args.unit === 'visits' || args.unit === 'events', 'unit', 'Count visits or events.')
  const rule = goalRule(value.config, name)
  const head = { site_id: value.id, goal: name, window: { from: iso(from), to: iso(to), time_zone: 'UTC', end: 'exclusive' }, as_of: iso(now) }
  if (!rule) return { ...head, status: 'no_source' as Status, value: null, reasons: [{ code: 'goal_not_configured', detail: `This site has no goal named ${JSON.stringify(name)}. Configured goals: ${[...Object.keys(value.config.goals ?? {}), ...Object.keys(value.config.scrollGoals ?? {}), ...Object.keys(value.config.customGoals ?? {})].join(', ') || 'none'}. Approve one in Settings (a page path, or an event name the product sends once per completed outcome through the Events API) to start counting.` }] }
  const unit: GoalUnit = (args.unit as GoalUnit | undefined) ?? (rule.kind === 'event' ? 'events' : 'visits')
  const definition = { rule, unit, counts: unit === 'visits'
    ? 'Distinct visits (Vane\'s cookie-free, same-day visits) with at least one page load or event meeting the rule inside the window.'
    : 'Each accepted event meeting the rule inside the window, once per event ID; a repeated send of the same ID is acknowledged and not counted again. Vane cannot see clicks, failures or retries the producer does not send; the producer decides what one completion is.',
    denominator: 'Distinct visits with a page load inside the window.' }
  const reasons: { code: string, detail: string }[] = []
  try {
    const [revisions, first, deletions, outages] = await Promise.all([
      ruleRevisions(env, value, name, rule),
      rows<{ day: string | null }>(env, 'SELECT MIN(day) AS day FROM vane_admission WHERE site_id=?', value.id),
      rows<{ before_day: string, reason: string }>(env, 'SELECT before_day,reason FROM vane_deletions WHERE site_id=? AND before_day>? ORDER BY before_day DESC LIMIT 1', value.id, date(from - DAY)),
      trackingOutagesFor(env, JSON.stringify([value.id]), from, to),
    ])
    // The revision in effect at the window's end (the latest one overlapping it) is the one counted.
    const inWindow = revisions?.filter(r => r.since < to && (r.until === null || r.until > from)) ?? null
    const counted = inWindow?.at(-1) ?? null
    const ruled = { ...definition, rule: counted?.rule ?? rule, revision: revisions ? counted?.revision ?? null : null, current_revision: revisions?.at(-1)?.revision ?? null,
      since: counted ? iso(counted.since) : null, until: counted?.until ? iso(counted.until) : null }
    if (inWindow && !counted) return { ...head, status: 'no_source' as Status, value: null, definition: ruled, reasons: [{ code: 'rule_after_window', detail: `No revision of this goal was in effect during the window; it took effect ${iso(revisions!.at(-1)!.since)}.` }] }
    const firstDay = first[0]?.day ?? null
    if (!firstDay) return { ...head, status: 'no_source' as Status, value: null, definition: ruled, reasons: [{ code: 'collection_not_started', detail: 'No page load has been accepted for this site, so nothing is collected yet. Verify the installation in Settings.' }] }
    // What is actually counted: rows under that revision, from the first collected day, up to now.
    const collecting = localMidnight(firstDay, value.config.timeZone ?? 'UTC')
    const start = Math.max(from, counted?.since ?? from, collecting), end = Math.min(to, now, counted?.until ?? Infinity)
    if (!revisions) reasons.push({ code: 'rule_history_unknown', detail: 'No approval history dates this rule (the site was moved in); rows recorded under an earlier rule may be included.' })
    if (counted && counted.since > from) reasons.push(counted.revision === 1
      ? { code: 'rule_started', detail: `This goal was approved ${iso(counted.since)}; nothing before then is counted.` }
      : { code: 'rule_changed', detail: `Revision ${counted.revision} of this rule took effect ${iso(counted.since)}; only rows from then are counted.` })
    if (counted?.until && counted.until < to) reasons.push({ code: 'rule_removed', detail: `This rule stopped applying ${iso(counted.until)}; rows after that are not counted.` })
    if (collecting > from) reasons.push({ code: 'collection_started', detail: `Collection began on ${firstDay} (site time); earlier days have no data.` })
    if (now < to) reasons.push({ code: 'window_open', detail: `The window has not ended; counted up to ${iso(now)}.` })
    if (deletions[0]) reasons.push({ code: 'history_erased', detail: `History before ${deletions[0].before_day} was erased (${deletions[0].reason}).` })
    if (outages.length) reasons.push({ code: 'tracking_outage', detail: `${outages.length} recorded tracking outage(s) overlap the window.` })
    if (value.config.sampleRate < 100) reasons.push({ code: 'sampled', detail: `The site collects ${value.config.sampleRate}% of page loads; counts are of the sample.` })
    if (value.config.consent === 'required') reasons.push({ code: 'consent_required', detail: 'Only page loads with granted consent are collected.' })
    const c = start < end ? await counts(env, value, name, start, end, from, to) : { bySource: [], events: 0, visits: 0, unlinked: 0, untimed: 0, baseVisits: 0 }
    if (c.untimed) reasons.push({ code: 'imported_untimed', detail: `${c.untimed} imported conversion(s) on these days carry no time and cannot be placed in a UTC window; they are not counted.` })
    if (unit === 'visits' && c.unlinked) reasons.push({ code: 'visit_unlinked', detail: `${c.unlinked} conversion(s) are not linked to a visit and are not counted as visits.` })
    const count = unit === 'visits' ? c.visits : c.events
    return { ...head, status: (reasons.length ? 'partial' : 'complete') as Status, value: count, definition: ruled,
      coverage: { counted: { from: iso(start), to: iso(Math.max(start, end)) }, first_collected_day: firstDay, sample_rate: value.config.sampleRate, consent: value.config.consent, tracking_outages: outages.map(o => ({ from: iso(o.start_at), to: iso(o.end_at) })) },
      numerator: count, denominator: c.baseVisits, rate: c.baseVisits ? Math.round(count / c.baseVisits * 10000) / 10000 : null,
      by_source: c.bySource.map(row => ({ source: row.source, value: Number(unit === 'visits' ? row.visits : row.events) })), reasons }
  } catch (error) {
    // A read that did not finish is reported as such, never as a number.
    console.error('goal outcome read failed', error)
    return { ...head, status: 'read_failed' as Status, value: null, definition, reasons: [{ code: 'read_failed', detail: 'The read did not complete; no figure is given. Try again; if it persists, the installation\'s logs name the failure.' }] }
  }
}
