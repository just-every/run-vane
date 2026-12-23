import { rows, type Env } from '../core'
import { rowsGone } from './batches'
import { numberWithheld } from './withheld'
import { oneCopy } from './overlap'
import { PROVENANCE, PROVIDERS, daysBetween, periodTotals, type MeasureRow } from './imported-totals'

export type Bucket = 'day' | 'week' | 'month' | 'total'
const bucketOf: Record<Bucket, (day: string) => string> = {
  day: day => day, month: day => day.slice(0, 7), total: () => 'total',
  week: day => { const at = Date.parse(day); return new Date(at - ((new Date(at).getUTCDay() + 6) % 7) * 86400000).toISOString().slice(0, 10) },
}

/** The fifty newest imports of this site and what each still holds, with the number of older ones. */
export async function heldImports(env: Env, siteId: string) {
  const jobs = await rows<{ job_id: string; provider: string | null; state: string; rows_done: number; rows_total: number; approved_at: string; cutover: string | null; rows_no_longer_held: number; fingerprint: string }>(env, `SELECT j.id AS job_id,
      (SELECT provider FROM vane_import_sources s WHERE s.site_id=a.site_id AND s.job_id=a.job_id) AS provider,j.state,j.checkpoint AS rows_done,j.total AS rows_total,a.approved_at,a.fingerprint,
      (SELECT day FROM vane_import_cutovers c WHERE c.site_id=a.site_id AND c.job_id=a.job_id) AS cutover,
      CASE j.state WHEN 'completed' THEN ${rowsGone('j.id', 'a.site_id')} ELSE 0 END AS rows_no_longer_held
    FROM vane_import_approvals a JOIN ik_jobs j ON j.id=a.job_id AND j.destination=a.site_id WHERE a.site_id=? ORDER BY a.approved_at DESC,a.job_id LIMIT 50`, siteId)
  // One pass for all of them: no index leads from an import to its days, and one search each would walk the whole history every time.
  const days = new Map((await rows<{ job_id: string; from_day: string; to_day: string }>(env, `SELECT import_job AS job_id,MIN(day) AS from_day,MAX(day) AS to_day FROM vane_import_reports
    WHERE site_id=? AND import_job IN (SELECT value FROM json_each(?)) GROUP BY import_job`, siteId, JSON.stringify(jobs.map(job => job.job_id)))).map(row => [row.job_id, row]))
  const older = jobs.length < 50 ? 0 : (await rows<{ n: number }>(env, 'SELECT COUNT(*) AS n FROM vane_import_approvals a JOIN ik_jobs j ON j.id=a.job_id AND j.destination=a.site_id WHERE a.site_id=?', siteId))[0]!.n - jobs.length
  return { imports: jobs.map(({ provider, rows_no_longer_held, ...job }) => ({ ...job, from_day: days.get(job.job_id)?.from_day ?? null, to_day: days.get(job.job_id)?.to_day ?? null, ...(rows_no_longer_held ? { rows_no_longer_held } : {}), source: provider && (PROVIDERS[provider] ?? provider) })),
    ...(older ? { imports_left_out: older } : {}) }
}

/** Rows a finished import says it saved and the site no longer holds, so that "complete" never hides a missing day. */
export async function missingRows(env: Env, siteId: string, jobId: string) {
  const [row] = await rows<{ n: number }>(env, `SELECT ${rowsGone('?1', '?2')} AS n`, jobId, siteId)
  return row!.n ? { rows_no_longer_held: row!.n, next: 'Undoing another import that held the same rows, or retention, removed them. Preview the same file again to see which it can bring back.' } : {}
}

export const heldReports = (env: Env, siteId: string) => rows<{ report: string; first_day: string; last_day: string; days: number; rows: number }>(env,
  'SELECT report,MIN(day) AS first_day,MAX(day) AS last_day,COUNT(DISTINCT day) AS days,COUNT(*) AS rows FROM vane_import_reports WHERE site_id=? GROUP BY report ORDER BY report', siteId)

/** One imported report, added up by period and label. It keeps the source's words and measures. */
export async function readImported(env: Env, siteId: string, report: string, from: string, to: string, by: Bucket, limit: number) {
  const copies = (await rows<{ day: string; provider: string; report: string; dimensions_json: string; metrics_json: string }>(env,
    'SELECT day,provider,report,dimensions_json,metrics_json FROM vane_import_reports WHERE site_id=? AND report=? AND day>=? AND day<? ORDER BY day,id', siteId, report, from, to)).map(r => ({ ...r, dimensions: JSON.parse(r.dimensions_json) as Record<string, string> }))
  const held = numberWithheld(oneCopy(copies)), properties = new Set(held.map(r => r.dimensions.sourceProperty).filter(Boolean))
  const groups = new Map<string, MeasureRow[]>(), zones = new Set<string>(), currencies = new Set<string>(), coverage = new Set<string>(), days = new Set<string>()
  for (const row of held) {
    const { dimensions } = row
    if (dimensions.sourceTimeZone) zones.add(dimensions.sourceTimeZone)
    if (dimensions.currency) currencies.add(dimensions.currency)
    if (dimensions.sourceCoverage) coverage.add(dimensions.sourceCoverage)
    days.add(row.day)
    // Money in two currencies never shares a row, nor do two properties.
    const label = Object.fromEntries(Object.entries(dimensions).filter(([key]) => !PROVENANCE.includes(key) || key === 'currency' || key === 'sourceProperty' && properties.size > 1))
    const key = JSON.stringify([bucketOf[by](row.day), label])
    groups.set(key, [...groups.get(key) ?? [], { day: row.day, metrics: JSON.parse(row.metrics_json) }])
  }
  const all = [...groups].map(([key, values]) => {
    const [period, { currency, ...label }] = JSON.parse(key) as [string, Record<string, string>], { days_held, totals, ...rest } = periodTotals(values)
    return { period, ...(Object.keys(label).length ? { label } : {}), ...(currency ? { currency } : {}), days_held, totals, ...rest }
  })
  const size = (row: typeof all[number]) => Number(Object.values(row.totals)[0] ?? 0)
  all.sort((a, b) => a.period.localeCompare(b.period) || size(b) - size(a))
  return { report, from, to, by, status: !days.size ? 'no_source' as const : days.size < daysBetween(from, to) ? 'partial' as const : 'complete' as const,
    days_held: days.size, days_in_window: daysBetween(from, to), source_time_zone: [...zones], source_coverage: [...coverage], ...(copies.length > held.length ? { rows_held_twice: copies.length - held.length, detail: 'Two imports hold these rows. Each is counted once.' } : {}),
    rows: all.slice(0, limit), rows_left_out: Math.max(0, all.length - limit) }
}
