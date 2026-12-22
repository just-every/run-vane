import { applyD1ImportBatches } from '../../modules/import-kit/src/d1/apply.ts';
import { D1RequestLimitError, remaining } from '../../modules/import-kit/src/d1/budget.ts';
import type { D1ImportContext } from '../../modules/import-kit/src/d1/types.ts';
import { sourceIdentity } from '../../modules/import-kit/src/provenance/identity.ts';
import type { ImportJob, ImportPlan } from '../../modules/import-kit/src/types.ts';
import { namespace } from './policy.ts';
import { MoveinError, type MoveinEnvironment } from './types.ts';

// D1 takes 32 MB in one request. A reviewed plan travels in it as quoted JSON, which adds about 40%.
const REQUEST_BYTES = 21_000_000;
// Each batch checks the whole import again, so a batch of a long file takes seconds. A Worker gets 30 seconds of computing
// for one request by default: start no further batches after this long, and let the next call go on.
const CALL_MS = 10_000;
const planBytes = (job: string) =>`COALESCE((SELECT SUM(LENGTH(CAST(c.body AS BLOB))) FROM ik_d1_plan_chunks c WHERE c.job_id=${job}),(SELECT LENGTH(CAST(o.plan_json AS BLOB)) FROM ik_jobs o WHERE o.id=${job}))`;

/** Save batches until the import is done or this call has done its share. */
export async function applyBatches(jobId: string, context: D1ImportContext): Promise<ImportJob> {
  const started = Date.now();
  let job: ImportJob | undefined;
  do {
    try { job = await applyD1ImportBatches(jobId, { ...context, batchSize: await rowsThatFit(jobId, context), maxBatches: 1 }); }
    // The request is spent. What earlier batches saved stands, and the next call goes on from there.
    catch (error) { if (job && error instanceof D1RequestLimitError) return job; throw error; }
  } while (job.state !== 'completed' && remaining(context) >= 200 && Date.now() - started < CALL_MS);
  return job;
}

/** A row another import already holds is checked against that import's whole reviewed plan, which travels with every such
 * row. So a batch ends before those plans outgrow the request, with room for the import's own plan. */
async function rowsThatFit(jobId: string, context: D1ImportContext): Promise<number> {
  const most = context.batchSize ?? 100;
  const { results } = await context.storage.database.prepare(`SELECT p.ordinal-j.checkpoint AS place,${planBytes('s.job_id')} AS bytes,${planBytes('j.id')} AS own
    FROM ik_jobs j JOIN ik_d1_plan_index p ON p.job_id=j.id AND p.ordinal>=j.checkpoint AND p.ordinal<j.checkpoint+?2 JOIN ik_sources s ON s.identity=p.source_identity WHERE j.id=?1 AND s.job_id!=j.id GROUP BY p.ordinal ORDER BY p.ordinal`)
    .bind(jobId, most).all<{ place: number; bytes: number; own: number }>();
  let room = REQUEST_BYTES - (results[0]?.own ?? 0);
  const full = results.find(row => (room -= row.bytes) < 0);
  return full ? Math.max(1, full.place) : most;
}

/** The rows of a file the site already holds, by day, and about how many calls it takes to check those of other imports. */
export async function heldRows(env: MoveinEnvironment, siteId: string, ids: string[], fingerprint: string): Promise<{ days: Map<string, number>; calls: number }> {
  const { results } = await env.DB.prepare(`SELECT held.day,held.n,CASE WHEN EXISTS(SELECT 1 FROM ik_jobs j WHERE j.id=held.job AND j.fingerprint=?3) THEN 0 ELSE ${planBytes('held.job')} END AS bytes FROM (SELECT r.day,r.import_job AS job,COUNT(*) AS n FROM json_each(?2) w CROSS JOIN vane_import_reports r ON r.id=w.value AND r.site_id=?1 GROUP BY r.day,r.import_job) held`)
    .bind(siteId, JSON.stringify(ids), fingerprint).all<{ day: string; n: number; bytes: number }>();
  const days = new Map<string, number>();
  let calls = 0;
  for (const { day, n, bytes } of results) {
    days.set(day, (days.get(day) ?? 0) + n);
    // The import's own plan takes the place of about one row. A call has the queries for some 95 such rows and the time for some 6 batches.
    if (bytes) calls += n / Math.min(95, 6 * Math.max(1, Math.floor(REQUEST_BYTES / bytes) - 1));
  }
  return { days, calls: Math.ceil(calls) };
}

/** A plan that outgrows one request can be reviewed and never applied, so review says so. */
export function refuseOversized(plan: ImportPlan) {
  const bytes = new TextEncoder().encode(JSON.stringify(plan)).length;
  if (bytes > REQUEST_BYTES) throw new MoveinError('IMPORT_FILE_TOO_LARGE', 413, `This file has ${plan.entries.length} rows, more than one import can hold. Nothing was saved. Send it in parts of about 1,000 rows, by month or quarter.`);
}

/** Rows an import counted as done that the site no longer holds: undoing an overlapping import takes the rows both had,
 * and retention erases old ones. */
export const rowsGone = (job: string, site: string) => `(SELECT COUNT(*) FROM ik_d1_entries e WHERE e.job_id=${job} AND (NOT EXISTS(SELECT 1 FROM ik_sources s WHERE s.identity=e.source_identity)
  OR EXISTS(SELECT 1 FROM ik_d1_erased_sources x WHERE x.destination=${site} AND x.identity=e.source_identity)))`;

/** Erased rows can never come back, and one of them stops a whole new import. Say so in review, with the days that still work. */
export async function refuseErased(env: MoveinEnvironment, siteId: string, plan: ImportPlan, records: { kind: string; sourceId: string; payload: unknown }[]) {
  if (await env.DB.prepare('SELECT 1 FROM ik_jobs WHERE destination=? AND fingerprint=?').bind(siteId, plan.fingerprint).first()) return;
  const days = new Map(records.map(r => [sourceIdentity(siteId, namespace(siteId), r.kind, r.sourceId), (r.payload as { day: string }).day]));
  const { results } = await env.DB.prepare('SELECT w.value AS id FROM json_each(?2) w JOIN ik_d1_erased_sources e ON e.destination=?1 AND e.identity=w.value').bind(siteId, JSON.stringify([...days.keys()])).all<{ id: string }>();
  if (!results.length) return;
  const erased = [...new Set(results.map(r => days.get(r.id)!))].sort(), first = erased[0]!, last = erased.at(-1)!;
  throw new MoveinError('IMPORT_SOURCE_ERASED', 409, `${results.length} rows of this file, on ${erased.length} days from ${first} to ${last}, were imported before and then erased for good, for example by this site's retention. Erased rows cannot be imported again. Send the file without those rows.`);
}
