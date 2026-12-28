import type { EntryVisitRow, PageRow } from './visits'
import type { NotMeasured } from './measured'
import type { ruleRevisions } from './goal-outcome'
import { localMidnight } from './periods'

// DASH-008 compares the first count column. Only the requested Stats table
// needs the other figures from the matching row. Keep composite keys intact.
export function withPrevious<T extends Record<string,any>>(now:T[],then:T[],keys:string[],field:string,includeFigures=false) {
 const key=(row:T)=>JSON.stringify(keys.map(k=>row[k]))
 const prior=new Map(then.map(row=>[key(row),row]))
 return now.map(row=>{
  const old=prior.get(key(row))
  return {...row,previous:Number(old?.[field]??0),...(includeFigures?{compared:old}:{})}
 })
}

// A page can disappear entirely. Keep the original ranking first, followed
// by the missing paths in comparison order. No observations means no rate.
export function comparedPages(now:PageRow[],then:PageRow[]) {
 const active=new Set(now.map(row=>row.path))
 const quiet=then.filter(row=>!active.has(row.path)).map((row):PageRow=>({
  path:row.path,visitors:0,pageviews:0,visits:0,conversions:0,revenue:0,
  bounceRate:null,conversionRate:null,medianDuration:null,averageDuration:null,
  medianTimeOnPage:null,averageTimeOnPage:null,
  ...('scrollSamples' in row?{scrollSamples:0}:{}),averageScrollDepth:null,reached75Share:null,
 }))
 return now.concat(quiet)
}

// Only the name decides the qualifier. A different rank, date or filter
// must not rename a campaign, even when it is the only row left.
export function campaignPrefix(name: string) {
  if (name.startsWith("'")) return '[Apostrophe] '
  if (name.startsWith('+')) return '[Plus] '
  // Mark other symbols too, so a literal bracketed name stays distinct.
  return /^[\p{L}\p{N}]/u.test(name) ? '' : '[Tag] '
}

// A campaign can have visits on just one side, especially after a goal
// filter. Keep current order, then earlier-only campaigns, and no tag last.
export function comparedCampaigns(now: EntryVisitRow[], then: EntryVisitRow[]) {
  const active = new Set(now.map(row => row.label))
  const quiet = then.filter(row => !active.has(row.label)).map(({ label }) => ({
    label, visitors: 0, visits: 0, pageviews: 0, pagesPerVisit: null, conversions: 0, revenue: 0,
    bounceRate: null, averageDuration: null, medianDuration: null, conversionRate: null,
  }))
  const rows = withPrevious([...now, ...quiet], then, ['label'], 'visitors', true)
  return [...rows.filter(row => row.label !== 'none'), ...rows.filter(row => row.label === 'none')]
}

// A signup goal may predate the selected goal. Check the actual rule in
// each window, including the matched cutoff of a running comparison.
type RuleWindow = { state: 'active' | 'inactive' | 'partial' | 'changed' | 'unknown', revision: number | null }
export type CampaignRules = { selected: RuleWindow, compared: RuleWindow }
export function campaignRule(revisions: ReturnType<typeof ruleRevisions>, entries: EntryVisitRow[], zone: string,
  from: string, to: string, through?: number): RuleWindow {
  const start = localMidnight(from, zone), end = through === undefined ? localMidnight(to, zone) : through + 1
  const active = revisions?.filter(r => r.since < end && (r.until === null || r.until > start))
  // A transferred site may retain matches from before its first local approval.
  if (!active || (!active.length && entries.some(row => row.conversions))) return { state: 'unknown', revision: null }
  if (!active.length) return { state: 'inactive', revision: null }
  if (active.length > 1) return { state: 'changed', revision: null }
  const { since, until, revision } = active[0]!
  return { state: since > start || (until !== null && until < end) ? 'partial' : 'active', revision }
}

// Evidence is about the retained visits in one window, never about completeness.
export type VisitEvidence = 'observed' | 'no_matches' | 'no_visits'
export function campaignNote(evidence: VisitEvidence, period: 'selected' | 'compared') {
  if (evidence === 'no_visits') return `No visits recorded for this site in the ${period} period. The actual visit count is unknown. Check tracking and choose dates with recorded visits before comparing.`
  if (evidence === 'no_matches') return `The site recorded visits in the ${period} period. None matched the filters.`
  return ''
}

// The engagement table's "previous" is visitors. Neither that number nor
// goal event counts can reconstruct a visit conversion rate.
type Counts = { visits: number, conversions: number }
type Period = { visits: number, entryPages: PageRow[] }
export function campaignComparison(rows: ReturnType<typeof comparedCampaigns>, rules: CampaignRules | null,
  selected: Period, compared: Period, missing: NotMeasured, before: NotMeasured,
  evidence: { selected: VisitEvidence, compared: VisitEvidence }) {
  const figures = (row: Counts | undefined, gap: NotMeasured, rule?: RuleWindow) => {
    const visits = row?.visits ?? 0
    const conversions = gap.conversions || rule?.state === 'inactive' ? null : row?.conversions ?? 0
    const conversionRate = conversions === null || !visits || (rule && rule.state !== 'active')
      ? null : Math.round(conversions / visits * 1000) / 10
    return { visits, conversions, conversionRate }
  }
  const pair = (now: Counts, then?: Counts) => {
    const prior = figures(then, before, rules?.compared)
    return { ...figures(now, missing, rules?.selected), previousVisits: prior.visits,
      previousConversions: prior.conversions, previousConversionRate: prior.conversionRate }
  }
  // Count independently of campaign labels. Each visit has one entry page.
  const total = (p: Period) => ({ visits: p.visits, conversions: p.entryPages.reduce((n, row) => n + row.conversions, 0) })
  return {
    campaignRules: rules,
    campaignEvidence: evidence,
    campaignTotals: pair(total(selected), total(compared)),
    campaignComparison: rows.map(row => ({ campaign: row.label === 'none' ? null : row.label, ...pair(row, row.compared) })),
  }
}
export type CampaignReport = ReturnType<typeof campaignComparison>
