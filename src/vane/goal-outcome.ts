import { insist, rows, site, type Config, type Env, type Site } from './core'
import { clock } from './clock'
import { closedAddresses } from './closed-addresses'
import { consentPeriod } from './consent-change'
import { removedTags } from './exclusions'
import { localMidnight } from './periods'
import { goalCounts, type GoalDimension } from './goal-counts'
import { eventsByDay } from './raw/by-day'
import { acquisitionFields, entryFilters } from './acquisition'
import { encodeFilter } from './segments'
import { visitTimeout } from './definitions'
import { localDay } from './visitors'
import { trackingOutagesFor } from './tracking-outages'
import { recordedDays } from './recorded-days'
import { siteWindows } from './alert-baseline'
import { beyondChance, silentHostnames, silentHostnamesText } from './silent-hostnames'
import { byMaintenance, silentHours, silentHoursText, type SilentTime } from './silent-hours'

// A goal's outcome over a [from,to) window of UTC dates, or of the site's own dates when asked, for an agent that must tell a real zero from a missing, partial or
// failed read. A page or scroll goal counts distinct visits with a qualifying page load; an event goal counts each
// accepted producer event once (its event ID is the dedupe key, so a retried send never counts twice). The answer
// names its rule revision, coverage and numerator/denominator. Nothing here reads or stores a visitor identifier.
export type GoalUnit = 'visits' | 'events'
export type Status = 'complete' | 'partial' | 'no_source' | 'read_failed'
export type Rule = { kind: 'page', path: string, props?: Record<string, string> } | { kind: 'scroll', path: string, depth: number, props?: Record<string, string> } | { kind: 'event', event: string, props?: Record<string, string>, revenue: boolean, currency?: string }

const DAY = 86400000
/** What no status can say, because Vane never hears of it. It stands beside the coverage of every figure an agent passes on. */
export const NEVER_COUNTED = 'Vane counts nothing from a browser that sends Do Not Track or Global Privacy Control, blocks the script or has not given a consent the site requires. Blocked visits are never known, and the others only where the site turned on their counters. So the true number can be higher: compare it with the company\'s own records. Without consented visitors, visits on different days are not linked, so somebody who came from a source before and returns directly counts as direct.'
const iso = (at: number) => new Date(at).toISOString()
const date = (at: number) => iso(at).slice(0, 10)

/** The site's current rule for a goal name, whichever settings list holds it. */
export function goalRule(config: Partial<Config>, name: string): Rule | null {
  if (Object.hasOwn(config.goals ?? {}, name)) return { kind: 'page', path: config.goals![name]! }
  if (Object.hasOwn(config.scrollGoals ?? {}, name)) { const g = config.scrollGoals![name]!; return { kind: 'scroll', path: g.path, depth: g.depth } }
  if (!Object.hasOwn(config.customGoals ?? {}, name)) return null
  const g = config.customGoals![name]!, props = g.props && Object.keys(g.props).length ? { props: g.props } : {}
  if (g.path) return g.depth === undefined ? { kind: 'page', path: g.path, ...props } : { kind: 'scroll', path: g.path, depth: g.depth, ...props }
  return { kind: 'event', event: g.event, revenue: g.revenue, ...(g.revenue ? { currency: g.currency } : {}), ...props }
}

// One approved timeline per read, even when a Stats request combines several goals.
type Approval = { config: Partial<Config>, origin?: string, approved_at: number }
export async function goalHistory(env: Env, value: Site): Promise<Approval[]> {
  const history = await rows<{ payload_json: string, approved_at: number }>(env, `SELECT payload_json,approved_at FROM vane_proposals
    WHERE state='approved' AND command IN ('site.create','site.configure') AND json_extract(payload_json,'$.siteId')=? ORDER BY approved_at,COALESCE(json_extract(payload_json,'$.version'),0),id`, value.id)
  return history.map(p => {
    const { config, origin } = JSON.parse(p.payload_json)
    return { config: config ?? {}, origin, approved_at: p.approved_at }
  })
}

/** The goal's rule revisions from the site's approved settings history: each rule with the instant it took effect and the
 * instant a later approval replaced or removed it. Null when no approval dates the current rule (a site moved in). */
export function ruleRevisions(history: Approval[], name: string, current: Rule | null) {
  const revisions: { revision: number, rule: Rule, since: number, until: number | null }[] = []
  let last = 'null'
  for (const p of history) {
    const rule = goalRule(p.config, name), text = JSON.stringify(rule)
    if (text === last) continue
    last = text
    const open = revisions.at(-1)
    if (open && open.until === null) open.until = p.approved_at
    if (rule) revisions.push({ revision: revisions.length + 1, rule, since: p.approved_at, until: null })
  }
  return last === JSON.stringify(current) ? revisions : null
}

/** Find the first retained native match, seeking once per site-local day with data in [from, to].
 * A day's totals can span revisions, so check candidate matches against the revision's [since, until). */
export async function firstRecordedDay(env: Env, siteId: string, name: string, from: string, to: string, revision?: { since: number, until: number }) {
  const [first] = await rows<{ day: string }>(env, `WITH RECURSIVE days(day) AS (
      SELECT MIN(day) FROM vane_analytics_cells WHERE site_id=?1 AND day>=?3 AND day<=?4
      UNION ALL SELECT (SELECT MIN(c.day) FROM vane_analytics_cells c WHERE c.site_id=?1 AND c.day>days.day AND c.day<=?4) FROM days WHERE days.day IS NOT NULL
    ) SELECT day FROM days WHERE EXISTS(SELECT 1 FROM vane_analytics_cells c WHERE c.site_id=?1 AND c.day=days.day AND c.kind=?2 AND c.n>0)
      AND (?5 IS NULL OR EXISTS(SELECT 1 FROM ${eventsByDay} e
        WHERE e.site_id=?1 AND e.day=days.day AND e.kind=?2 AND e.import_job IS NULL AND e.at>=?5 AND e.at<?6))
      LIMIT 1`, siteId, name, from, to, revision?.since ?? null, revision?.until ?? null)
  return first?.day ?? null
}

/** The zone whose midnights bound a goal read: UTC unless the caller asks for the site's own dates, as other statistics use. */
export function goalZone(value: Site, dates: unknown) {
  insist(dates === undefined || dates === 'utc' || dates === 'site', 'window', 'Read a goal over utc or site dates.')
  return dates === 'site' ? value.config.timeZone ?? 'UTC' : 'UTC'
}

function windowOf(args: { from?: unknown, to?: unknown }, zone: string) {
  const parse = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? Date.parse(v + 'T00:00:00Z') : NaN
  const from = parse(args.from), to = parse(args.to)
  insist(Number.isFinite(from) && Number.isFinite(to) && date(from) === args.from && date(to) === args.to && from < to, 'window', 'A goal read needs from and to as dates, from before to (to is exclusive).')
  insist(to - from <= 366 * DAY, 'window', 'A goal read covers at most 366 days.')
  return { from: localMidnight(date(from), zone), to: localMidnight(date(to), zone), days: { from: date(from), to: date(to) } }
}

/** The goal outcome answer; the caller has already checked the sponsor may read this site. */
export async function goalOutcome(env: Env, args: { site_id: string, goal: string, from?: unknown, to?: unknown, unit?: unknown, filters?: unknown, dimension?: unknown, dates?: unknown }) {
  const value = await site(env, args.site_id), name = args.goal, zone = goalZone(value, args.dates), { from, to, days } = windowOf(args, zone), now = clock()
  const own = args.dates === 'site'
  insist(args.unit === undefined || args.unit === 'visits' || args.unit === 'events', 'unit', 'Count visits or events.')
  const filters = entryFilters(value, args.filters, 'goal')
  insist(args.dimension === undefined || args.dimension === 'consentedAttribution' || args.dimension === 'entry_page' || args.dimension === 'utm_content' || acquisitionFields.some(d => d === args.dimension),
    'dimension', 'With goal use source, utm_campaign, utm_source, utm_medium, utm_content, entry_page or consentedAttribution. Filter entry paths with entry:is:/offer and devices with device:is:mobile.')
  const dimension = args.dimension as GoalDimension | undefined
  const rule = goalRule(value.config, name)
  const head = { site_id: value.id, goal: name, filters: filters.map(encodeFilter), ...(dimension ? { dimension } : {}), dates: own ? 'site' : 'utc',
    window: { from: iso(from), to: iso(to), time_zone: zone, end: 'exclusive', ...(own ? { from_day: days.from, to_day: days.to } : {}) },
    // A UTC week is not the site's week: its edges take in an evening or a morning that every other report leaves out.
    ...(!own && (value.config.timeZone ?? 'UTC') !== 'UTC' ? { dates_note: `These are UTC dates. This site's own days, which every other report uses, are in ${value.config.timeZone}: add dates "site" for those.` } : {}), as_of: iso(now) }
  const describe = (rule: Rule) => {
    const unit: GoalUnit = (args.unit as GoalUnit | undefined) ?? (rule.kind === 'event' ? 'events' : 'visits')
    return { rule, unit, counts: unit === 'visits'
      ? 'Distinct visits with at least one page load or event meeting the rule inside the window.'
      : 'Each accepted event meeting the rule inside the window, once per event ID; a repeated send of the same ID is acknowledged and not counted again. Vane cannot see clicks, failures or retries the producer does not send; the producer decides what one completion is.',
      denominator: 'Distinct visits matching all filters with a page load in the counted window, whether or not they entered a funnel. Event rate is actions per visit and may exceed one.',
      acquisition: 'Entry path, device and acquisition filters apply to both counts using the first page of the visit, which also sets source credit. A page filter keeps the visits that loaded that page. Visits end at local midnight or after the configured inactivity gap.',
      site_time_zone: value.config.timeZone ?? 'UTC', current_timeout_minutes: visitTimeout(value.config) }
  }
  const reasons: { code: string, detail: string }[] = []
  try {
    const [history, first, deletions, outages] = await Promise.all([
      goalHistory(env, value),
      rows<{ day: string | null }>(env, 'SELECT MIN(day) AS day FROM vane_admission WHERE site_id=?', value.id),
      rows<{ before_day: string, reason: string }>(env, 'SELECT before_day,reason FROM vane_deletions WHERE site_id=? AND before_day>? ORDER BY before_day DESC LIMIT 1', value.id, own ? days.from : date(from - DAY)),
      trackingOutagesFor(env, JSON.stringify([value.id]), from, to),
    ])
    // The revision in effect at the window's end (the latest one overlapping it) is the one counted.
    const revisions = ruleRevisions(history, name, rule)
    const inWindow = revisions?.filter(r => r.since < to && (r.until === null || r.until > from)) ?? null
    const counted = inWindow?.at(-1) ?? null
    // A retired name may have a dated result, or an inactive gap before reuse.
    // Never describe that gap using the next campaign's rule.
    if (!counted && revisions?.some(r => r.until !== null && r.until <= from))
      return { ...head, status: 'no_source' as Status, value: null, reasons: [
        { code: 'rule_inactive', detail: 'No revision of this goal was active during the selected window.' },
      ] }
    const measured = counted?.rule ?? rule
    if (!measured) return { ...head, status: 'no_source' as Status, value: null, reasons: [{ code: 'goal_not_configured', detail: `This site has no goal named ${JSON.stringify(name)}. Configured goals: ${[...Object.keys(value.config.goals ?? {}), ...Object.keys(value.config.scrollGoals ?? {}), ...Object.keys(value.config.customGoals ?? {})].join(', ') || 'none'}. Approve one in Settings (a page path, or an event name the product sends once per completed outcome through the Events API) to start counting.` }] }
    // A correction can change the kind. Default units follow the measured revision.
    const definition = describe(measured), { unit } = definition
    const ruled = { ...definition, revision: revisions ? counted?.revision ?? null : null, current_revision: rule ? revisions?.at(-1)?.revision ?? null : null,
      since: counted ? iso(counted.since) : null, until: counted?.until ? iso(counted.until) : null }
    if (inWindow && !counted) return { ...head, status: 'no_source' as Status, value: null, definition: ruled, reasons: [{ code: 'rule_after_window', detail: `No revision of this goal was in effect during the window; it took effect ${iso(revisions!.at(-1)!.since)}.` }] }
    const firstDay = first[0]?.day ?? null
    if (!firstDay) return { ...head, status: 'no_source' as Status, value: null, definition: ruled, reasons: [{ code: 'collection_not_started', detail: 'No page load has been accepted for this site, so nothing is collected yet. Verify the installation in Settings.' }] }
    // What is actually counted: rows under that revision, from the first collected day, up to now.
    const collecting = localMidnight(firstDay, value.config.timeZone ?? 'UTC')
    const until = Math.min(now, counted?.until ?? Infinity)
    const start = Math.max(from, counted?.since ?? from, collecting), end = Math.min(to, until)
    const siteEventUntil = own && measured.kind === 'event' ? until : null
    if (!revisions) reasons.push({ code: 'rule_history_unknown', detail: 'No approval history dates this rule (the site was moved in); rows recorded under an earlier rule may be included.' })
    if (counted && counted.since > from) reasons.push(counted.revision === 1
      ? { code: 'rule_started', detail: `This goal was approved ${iso(counted.since)}; nothing before then is counted.` }
      : { code: 'rule_changed', detail: `Revision ${counted.revision} of this rule took effect ${iso(counted.since)}; only rows from then are counted.` })
    if (counted?.until && counted.until < to) reasons.push({ code: 'rule_removed', detail: `This rule stopped applying ${iso(counted.until)}; rows after that are not counted.` })
    if (collecting > from) reasons.push({ code: 'collection_started', detail: `Collection began on ${firstDay} (site time); earlier days have no data.` })
    if (now < to) reasons.push({ code: 'window_open', detail: now <= from ? `The window begins ${iso(from)}; nothing can be counted yet.` : `The window has not ended; counted up to ${iso(now)}.` })
    if (deletions[0]) reasons.push({ code: 'history_erased', detail: `History before ${deletions[0].before_day} was erased (${deletions[0].reason}).` })
    if (outages.length) reasons.push({ code: 'tracking_outage', detail: `${outages.length} recorded tracking outage(s) overlap the window.` })
    if (value.config.sampleRate < 100) reasons.push({ code: 'sampled', detail: `The site collects ${value.config.sampleRate}% of page loads; counts are of the sample.` })
    // The rule of the days asked for. Today's can have begun after them.
    const asked = (await consentPeriod(env, value, days.from, days.to)).rules.includes('required')
    if (asked) reasons.push({ code: 'consent_required', detail: 'Only page loads with granted consent are collected.' })
    // Nothing in this window could have been counted, so there is no figure. The reasons above say why.
    if (start >= end) return { ...head, status: 'no_source' as Status, value: null, definition: ruled, reasons }
    const siteZone = value.config.timeZone ?? 'UTC'
    const [c, recordedDay] = await Promise.all([
      goalCounts(env, value, name, { start, end, days, siteEventUntil }, filters, dimension, unit),
      // Native matches of the counted rule only. An import, or the rule before an edit, cannot show that this one works.
      firstRecordedDay(env, value.id, name, counted ? localDay(counted.since, siteZone) : '0000', localDay(until, siteZone),
        counted ? { since: counted.since, until } : undefined),
    ])
    if (c.untimed) reasons.push({ code: 'imported_untimed', detail: `${c.untimed} imported conversion(s) on these days carry no time or visit, so they are not counted.` })
    if ((unit === 'visits' || filters.length) && c.unlinked) reasons.push({ code: 'visit_unlinked', detail: `${c.unlinked} conversion(s) are not linked to a visit and are excluded from visit counts and filtered outcomes.` })
    // Counted by site-local day, so over UTC dates it can differ from the window at its edges.
    const removed = dimension?.startsWith('utm_') ? await removedTags(env, value.id, dimension, days.from, days.to) : null
    const count = c.numerator
    // An untouched goal and an unwired one both count zero. Only a recorded match tells them apart.
    if (!recordedDay) reasons.push({ code: 'goal_never_recorded', detail: measured.kind === 'event'
      ? `No retained event has met this goal's rule on this site, so a zero cannot tell "nobody did it" from "the site does not send it". Check that the site calls vane(${JSON.stringify(measured.event)}) or sends that event through the Events API on completion, with this spelling.`
      : `No retained page load has met this goal's rule on this site, so a zero cannot tell "nobody reached it" from a wrong path or a page without the tag. Check that ${measured.path} exists and carries the tag.` })
    else {
      // The goal works. The page it is reached on may simply have had no tag for a part of the counted time.
      const today = localDay(now, siteZone), quiet = await silentHostnames(env, value.id, days.from, days.to < today ? days.to : today)
      const quietHours = await silentHours(env, value, days.from, days.to, now, ['site', 'hostname'])
      const [closed, recorded] = await Promise.all([
        closedAddresses(env, value, [...quiet.map(s => s.hostname), ...quietHours.filter(s => s.kind !== 'site').map(s => s.name)], days.from),
        recordedDays(env, value, quiet.map(s => ({ name: s.hostname, days: s.days }))),
      ])
      const dayAfter = (day: string) => localMidnight(new Date(Date.parse(day) + DAY).toISOString().slice(0, 10), siteZone)
      const silent = quiet.map(s => ({ ...s, days: s.days.filter(day => localMidnight(day, siteZone) < end && dayAfter(day) > start && !closed(s.hostname, dayAfter(day)) && !recorded(s.hostname, day)) }))
        // An address with a few visitors has an empty day now and then. That leaves a 0 unproven, but takes nothing from a count.
        .filter(s => s.days.length && (!count || beyondChance(s)))
      const unsure = `${count ? 'what was done then is not in this count' : 'this 0 is unknown, not a real zero'}. Check it with vane.tracking.diagnose.`
      if (silent.length) reasons.push({ code: 'hostname_silent', detail: `No page load arrived from ${silentHostnamesText(silent)}, though others were counted. If its tag was missing, ${unsure}` })
      const settled = (s: SilentTime) => s.kind !== 'site' && (closed(s.name, s.end) || silent.some(h => h.hostname === s.name && h.days.includes(s.day)))
      const { maintained, unexplained: hours } = byMaintenance(quietHours.filter(s => s.start < end && s.end > start && !settled(s)), await siteWindows(env, value.id), siteZone, settled)
      if (maintained.length) reasons.push({ code: 'maintenance', detail: `No page load arrived from ${silentHoursText(maintained, siteZone)} (${siteZone}). That is the maintenance time entered in Settings, so the count is lower by what it cost.` })
      if (hours.length) reasons.push({ code: 'hours_silent', detail: `No page load arrived from ${silentHoursText(hours, siteZone)} (${siteZone}). If the tag was missing then, ${unsure}` })
    }
    if (!filters.length && now >= to && !c.denominator) reasons.push({ code: 'no_page_loads', detail: 'No visit at all was recorded in the counted window. Check that the tag is still installed before reading this as no interest.' })
    return { ...head, status: (reasons.length ? 'partial' : 'complete') as Status, value: count, definition: ruled,
      coverage: { counted: { from: iso(start), to: iso(end) }, first_collected_day: firstDay, first_recorded_day: recordedDay, sample_rate: value.config.sampleRate, consent: asked ? 'required' : 'not-required', tracking_outages: outages.map(o => ({ from: iso(o.start_at), to: iso(o.end_at) })), never_counted: NEVER_COUNTED },
      numerator: count, denominator: c.denominator, rate: c.rate, by_source: c.by_source,
      ...(c.breakdown ? { breakdown: c.breakdown } : {}), ...(removed ? { removed_tags: removed } : {}), ...(c.attribution ? { attribution: c.attribution } : {}), reasons }
  } catch (error) {
    // A read that did not finish is reported as such, never as a number.
    console.error('goal outcome read failed', error)
    return { ...head, status: 'read_failed' as Status, value: null, ...(rule && { definition: describe(rule) }), reasons: [{ code: 'read_failed', detail: 'The read did not complete; no figure is given. Try again; if it persists, the installation\'s logs name the failure.' }] }
  }
}
