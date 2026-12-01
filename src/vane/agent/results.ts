import { agentHistoryStamp } from '../agent-fence'
import { analyticsConverters } from '../analytics'
import { annotationsFor, localDate } from '../annotations'
import { clock } from '../clock'
import { insist, rows, type Actor, type Config, type Env, type Site } from '../core'
import { wilson } from '../experiment-stats'
import { localMidnight } from '../periods'
import { createInsightsService } from '../reports'
import { localDay } from '../visitors'
import type { CoverageChange } from '../explain'
import { agentSite, saveWork } from './drafts'

const DAY = 86400000
const MIN_VISITORS = 20

type Interval = [number, number]
type Sample = {visitors: number; conversions: number}
type Rate = {accepted: number; declined: number; rate: number | null}
type Consent = {status: 'measured'; before: Rate; after: Rate} | {status: 'not-required' | 'unknown'}
type Verdict = 'inconclusive because of coverage' | 'inconclusive because of sample size' | 'measured improvement' | 'worse' | 'no detectable change'

interface Measurement {
 fixId: string
 from: string
 to: string
 comparedFrom: string
 comparedTo: string
 verdict: Verdict
 interval: Interval | null
 coverage: CoverageChange[]
 guardrails: {bounceRate: number | null; previousBounceRate: number | null; consent?: Consent}
 recommendation: string
 limitation: string
 coverageIssues?: string[]
 sampleIssue?: string | null
 conversion?: {before: Sample; after: Sample; difference: number | null}
 experiment?: {name: string; goal: string; control: string; variant: string}
}

export async function measurementHistory(env: Env, value: Site) {
 const records = await rows<{id: string; payload_json: string}>(env,
  "SELECT id,payload_json FROM vane_agent_work WHERE site_id=? AND kind='measurement' ORDER BY at DESC,rowid DESC LIMIT 100", value.id)
 return records.map(r => ({id: r.id, ...JSON.parse(r.payload_json) as Measurement}))
}

const rate = (n: number, total: number) => total ? n / total : null
const consentRate = (accepted: number, declined: number) => ({accepted, declined, rate: rate(accepted, accepted + declined)})

// Only approved history can establish the settings that applied at the start of the baseline.
async function comparisonSettings(env: Env, value: Site, start: number, end: number) {
 const history = await rows<{approved_at: number; payload_json: string}>(env, `
  SELECT approved_at,payload_json FROM vane_proposals
  WHERE state='approved' AND command IN ('site.create','site.configure')
    AND json_extract(payload_json,'$.siteId')=?1 AND approved_at<?3
    AND (approved_at>?2 OR id=(
     SELECT id FROM vane_proposals WHERE state='approved' AND command IN ('site.create','site.configure')
      AND json_extract(payload_json,'$.siteId')=?1 AND approved_at<=?2
     ORDER BY approved_at DESC,rowid DESC LIMIT 1
    ))
  ORDER BY approved_at,rowid`, value.id, start, end)
 if (!history.length || history[0]!.approved_at > start) return []
 return history.map(r => JSON.parse(r.payload_json).config as Config)
}

const consentSettings = (c: Config) => JSON.stringify([
 c.consent, c.sampleRate, c.consentAdapter ?? null, [...(c.consentRegions ?? [])].sort(), c.declinedCounter === true,
])
const metricSettings = (c: Config) => JSON.stringify([
 c.timeZone ?? 'UTC', c.consentedVisitors === true, c.consentLifetimeMonths ?? 13,
 c.paths, c.excludePaths ?? [], c.rewrites ?? [], c.excludeIps ?? [], c.excludeCountries ?? [],
 c.goals, c.scrollGoals ?? {}, c.customGoals ?? {},
])

function observedConsent(configs: Config[], before: Rate, after: Rate): Consent {
 const config = configs[0]
 if (!config || config.sampleRate !== 100 || configs.some(c => consentSettings(c) !== consentSettings(config))) return {status: 'unknown'}
 if (config.consent === 'not-required') return {status: 'not-required'}
 // A region-gated site has no separate denominator for just the pages that required consent.
 if (!config.declinedCounter || config.consentRegions?.length || before.rate === null || after.rate === null) return {status: 'unknown'}
 return {status: 'measured', before, after}
}

// Newcombe's interval for a difference in two proportions combines the Wilson score bounds.
function matchedInterval(before: Sample, after: Sample): Interval | null {
 const p = rate(before.conversions, before.visitors), q = rate(after.conversions, after.visitors)
 if (p === null || q === null || p > 1 || q > 1) return null
 const [pl, ph] = wilson(before.conversions, before.visitors)!
 const [ql, qh] = wilson(after.conversions, after.visitors)!
 return [q - p - Math.hypot(ph - p, q - ql), q - p + Math.hypot(p - pl, qh - q)]
}

export async function measureChange(env: Env, actor: Actor, p: any) {
 const value = await agentSite(env, actor, String(p.siteId ?? ''))
 const now = clock(), timeZone = value.config.timeZone ?? 'UTC'
 const from = localDate(p.from), to = localDate(p.to), comparedFrom = localDate(p.comparedFrom), comparedTo = localDate(p.comparedTo)
 const span = Date.parse(to) - Date.parse(from)
 insist(from < to && comparedFrom < comparedTo && comparedTo <= from
  && span === Date.parse(comparedTo) - Date.parse(comparedFrom) && span <= 31 * DAY
  && (Date.parse(from) - Date.parse(comparedFrom)) % (7 * DAY) === 0 && to <= localDay(now, timeZone),
  'range', 'Compare ended, non-overlapping matched-weekday windows of equal length, at most 31 days.')
 const fence = {value, stamp: await agentHistoryStamp(env, value.id)}
 const [fix] = await rows<{id: string; verified_at: number; approved_at: number | null}>(env, `
  SELECT f.id,f.verified_at,p.approved_at FROM vane_instrumentation_fixes f
  LEFT JOIN vane_proposals p ON p.id=f.proposal_id AND p.state='approved'
  WHERE f.id=? AND f.site_id=? AND f.verified_at IS NOT NULL`, String(p.fixId ?? ''), value.id)
 insist(fix && fix.verified_at <= localMidnight(from, timeZone),
  'change', 'A deployed and verified instrumentation fix is required; a local draft is not a shipped change.', 409)
 const experimentRequested = Boolean(p.experiment || p.variant)
 if (!experimentRequested) {
  insist(fix.approved_at !== null && localMidnight(comparedTo, timeZone) <= fix.approved_at,
   'range', 'End the baseline by the time the tracking fix was approved.')
 }

 const [report, baselineConverters, configs, notes, deleted] = await Promise.all([
  createInsightsService(env, value, now, {from, to, compare: 'custom', compareFrom: comparedFrom, compareTo: comparedTo, imported: 'off'}).list(),
  analyticsConverters(env, {siteIds: [value.id], from: comparedFrom, to: comparedTo}),
  comparisonSettings(env, value, localMidnight(comparedFrom, timeZone), localMidnight(to, timeZone)),
  annotationsFor(env, [value], comparedFrom, comparedTo, false),
  rows(env, 'SELECT 1 FROM vane_deletions WHERE site_id=? AND before_day>? LIMIT 1', value.id, comparedFrom),
 ])
 const coverage = report.explain.coverage
 const declined = report.exclusions.find(c => c.reason === 'consent-declined')?.count ?? 0
 const previousDeclined = coverage.find(c => c.label === 'consent-declined')?.then ?? declined
 const consent = observedConsent(configs, consentRate(report.previousPageviews, previousDeclined), consentRate(report.pageviews, declined))
 const coverageIssues: string[] = []
 if (consent.status === 'unknown') coverageIssues.push('Comparable consent coverage is unavailable from the approved settings and recorded counts.')
 if (consent.status === 'measured' && consent.after.rate !== consent.before.rate) {
  coverageIssues.push('Observed consent coverage shifted between the two windows.')
 }
 if (coverage.some(c => c.label !== 'consent-declined')) coverageIssues.push('Other recorded coverage counts changed.')
 if (configs.some(c => metricSettings(c) !== metricSettings(configs[0]!)) ||
     [...notes, ...report.annotations].some(a => (a.kind === 'settings' || a.kind === 'definition') && a.id !== 'instrumentation:' + fix.id)) {
  coverageIssues.push('Settings or metric definitions changed across the comparison.')
 }
 if (deleted.length) coverageIssues.push('History was deleted from at least one window.')

 let before: Sample = {visitors: report.previousVisitors, conversions: baselineConverters.find(r => r.label === null)?.converters ?? 0}
 let after: Sample = {visitors: report.visitors, conversions: report.converters}
 let interval = matchedInterval(before, after)
 let sampleIssue = before.visitors < MIN_VISITORS || after.visitors < MIN_VISITORS ? 'At least 20 observed visitors are needed in each window.' : null
 let experiment: Measurement['experiment']
 if (experimentRequested) {
  const test = report.experiments.find(e => e.name === p.experiment)
  const control = test?.variants.find(v => v.control)
  const variant = test?.variants.find(v => !v.control && v.variant === p.variant)
  insist(test && control && variant, 'experiment', 'Choose a configured experiment and a variant to compare with its control.')
  before = {visitors: control.visitors, conversions: control.conversions}
  after = {visitors: variant.visitors, conversions: variant.conversions}
  experiment = {name: test.name, goal: test.goal, control: control.variant, variant: variant.variant}
  interval = variant.differenceInterval
  sampleIssue = test.sampleRatioMismatch ? 'The experiment has a sample ratio mismatch.'
   : test.underpowered ? 'The experiment has not reached its minimum sample.' : null
 }
 const pBefore = rate(before.conversions, before.visitors), pAfter = rate(after.conversions, after.visitors)
 const difference = pBefore === null || pAfter === null || pBefore > 1 || pAfter > 1 ? null : pAfter - pBefore
 if (!interval && !sampleIssue) sampleIssue = 'The recorded counts do not support a conversion-rate interval.'
 let verdict: Verdict = 'no detectable change'
 if (coverageIssues.length) verdict = 'inconclusive because of coverage'
 else if (sampleIssue || !interval) verdict = 'inconclusive because of sample size'
 else if (interval[0] > 0) verdict = 'measured improvement'
 else if (interval[1] < 0) verdict = 'worse'

 const payload: Measurement = {
  fixId: fix.id, from, to, comparedFrom, comparedTo, verdict, interval, coverage, coverageIssues, sampleIssue,
  conversion: {before, after, difference}, ...(experiment ? {experiment} : {}),
  guardrails: {bounceRate: report.bounceRate, previousBounceRate: report.previousBounceRate, consent},
  recommendation: verdict === 'worse' ? 'Review a revert with the owner.'
   : verdict === 'measured improvement' ? 'Keep the fix and monitor the guardrails.' : 'Keep the fix under review.',
  limitation: 'This uses observed native traffic only. Blockers are unmeasured. Before-and-after comparisons cannot establish what caused the change.',
 }
 return saveWork(env, actor, {siteId: value.id, kind: 'measurement', from: comparedFrom, to, payload}, undefined, fence)
}
