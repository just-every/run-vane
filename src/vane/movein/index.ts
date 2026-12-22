import { planD1Import, createD1ImportJob, readD1ImportJob } from '../../modules/import-kit/src/d1/jobs.ts';
import { rollbackD1Import, undoD1Import } from '../../modules/import-kit/src/d1/reverse.ts';
import { atomic } from '../../modules/import-kit/src/d1/database.ts';
import { requestContext, reserveReturn } from '../../modules/import-kit/src/d1/budget.ts';
import { retirementScope, headerAbsence } from '../../modules/import-kit/src/d1/retirement-scope.ts';
import { retireD1ImportCustody } from '../../modules/import-kit/src/d1/retirement.ts';
import type { D1Sql } from '../../modules/import-kit/src/d1/types.ts';
import type { MoveinEnvironment, MoveinActor } from './types.ts';
import { MoveinError } from './types.ts';
import { context, jobContext, loadSite, namespace, requireOwner } from './policy.ts';
import { mapping, normalize } from './normalize.ts';
import { applyBatches, refuseErased, refuseOversized } from './batches.ts';
import { heldByOthers, refuseChangedRows, refuseRelabelled } from './overlap.ts';
import { cutoverInput, cutoverSource, liveOverlap } from './cutover.ts';
import { fathomNamedEventReports } from './fathom';
import { canonicalJson } from '../../modules/import-kit/src/provenance/identity.ts';
export type { MoveinActor, MoveinEnvironment } from './types.ts';
export { MoveinError } from './types.ts';
export { importTables as archiveTables } from './tables.ts';

interface DocumentInput { siteId: string; document: unknown; cutover?: unknown; preferNew?: unknown }
interface JobInput { siteId: string; jobId: string }

async function planned(env: MoveinEnvironment, actor: MoveinActor, input: DocumentInput) {
  const { site, policy } = await loadSite(env, actor, input.siteId);
  let { document, cutover, preferNew } = cutoverInput(input.document,input.cutover,input.preferNew);
  let normalized = normalize(document, site, policy);
  // IMPORT-007: days another source's import already holds are skipped, never counted twice.
  if ('candidates' in normalized) {
    const held = await heldByOthers(env,site.id,normalized.candidates.provider,normalized.candidates.days);
    if (held.length && !preferNew) normalized = normalize(document, site, policy, held);
  }
  if(!cutover){const last=normalized.candidates.days.slice().sort().at(-1)!;cutover=new Date(Date.parse(last)+86400000).toISOString().slice(0,10);}
  if ('aggregates' in normalized && normalized.candidates.provider === 'fathom') {
    // Different selections of measures can describe the same source group.
    // Flag changed rows in review before creating a job or applying a subset.
    const wanted = Object.fromEntries(normalized.aggregates.map(row => [row.id, canonicalJson([row.report, row.dimensions, row.metrics])]));
    const conflict = await env.DB.prepare(`SELECT 1 FROM json_each(?2) wanted
      CROSS JOIN vane_import_reports i ON i.id=wanted.key AND i.site_id=?1
      WHERE json_array(i.report, json(i.dimensions_json), json(i.metrics_json)) != wanted.value LIMIT 1`).bind(site.id, JSON.stringify(wanted)).first();
    // The dedicated upload and dated document can express the same named event.
    // A dated export can also split that event by currency, so keep its original
    // group identities and compare the two formats separately.
    const events = normalized.aggregates
      .filter(row => fathomNamedEventReports.includes(row.report))
      .map(row => [row.day, row.dimensions.event_name, row.report === 'Fathom.events']);
    const mixedFormats = events.length && await env.DB.prepare(`SELECT 1 FROM json_each(?2) wanted
      CROSS JOIN vane_import_reports i ON i.site_id=?1 AND i.day=json_extract(wanted.value,'$[0]')
      WHERE i.provider='fathom' AND i.report IN (SELECT value FROM json_each(?3))
        AND json_extract(i.dimensions_json,'$.event_name')=json_extract(wanted.value,'$[1]')
        AND (i.report='Fathom.events') != json_extract(wanted.value,'$[2]') LIMIT 1`)
      .bind(site.id, JSON.stringify(events), JSON.stringify(fathomNamedEventReports)).first();
    if (conflict || mixedFormats) throw new MoveinError('FATHOM_CHANGED_GROUP_REQUIRES_UNDO', 409,
      'A Fathom row for the same day and breakdown already has different measures or values. Undo the earlier import, then upload a CSV with all the measures you want to keep.');
  }
  if ('aggregates' in normalized && normalized.candidates.provider === 'ga4') {
    await refuseChangedRows(env,site.id,normalized.aggregates);
    await refuseRelabelled(env,site,normalized.aggregates);
  }
  // A date cannot silently change the policy of records already held by a prior job.
  if(cutover){
    const ids=JSON.stringify(normalized.source.records.map(r=>r.sourceId));
    // Drive both lookups from this page, rather than scanning all destination history.
    const conflict=await env.DB.prepare(`SELECT held.cutover,MAX(held.day) AS last FROM (SELECT c.day AS cutover,i.day FROM json_each(?2) wanted CROSS JOIN vane_import_events i ON i.id=wanted.value AND i.site_id=?1
      LEFT JOIN vane_import_cutovers c ON c.site_id=i.site_id AND c.job_id=i.import_job WHERE c.day IS NOT ?3
      UNION ALL
      SELECT c.day,i.day FROM json_each(?2) wanted CROSS JOIN vane_import_reports i ON i.id=wanted.value AND i.site_id=?1
      LEFT JOIN vane_import_cutovers c ON c.site_id=i.site_id AND c.job_id=i.import_job WHERE c.day IS NOT ?3) held GROUP BY held.cutover ORDER BY last DESC LIMIT 1`).bind(site.id,ids,cutover).first<{cutover:string|null;last:string}>();
    if(conflict)throw new MoveinError('CUTOVER_CHANGE_REQUIRES_UNDO',409,`This file repeats days up to ${conflict.last} that an earlier import holds with ${conflict.cutover?`cut-over ${conflict.cutover}`:'no cut-over'}, and this one has cut-over ${cutover}. Send only days after ${conflict.last}, ${conflict.cutover?`send cut-over ${conflict.cutover} again, `:''}or undo the earlier import first.`);
  }
  const planFor = (again: number) => planD1Import(cutoverSource(normalized.source,cutover,preferNew,again),mapping,context(env,actor,site));
  let plan = await planFor(0);
  // A finished or undone job never runs again. After an undo took rows this review needs, its own or an overlapping
  // import's, bringing them back is a new review with its own journal.
  const spent = async (fingerprint: string) => {
    const job = await env.DB.prepare("SELECT state FROM ik_jobs WHERE destination=? AND fingerprint=? AND state IN ('undone','rolled_back','completed')").bind(site.id,fingerprint).first<{state:string}>();
    if (job?.state !== 'completed') return Boolean(job);
    return Boolean(await env.DB.prepare(`SELECT 1 FROM json_each(?2) wanted WHERE NOT EXISTS(SELECT 1 FROM vane_import_reports r WHERE r.id=wanted.value AND r.site_id=?1)
      AND NOT EXISTS(SELECT 1 FROM vane_import_events e WHERE e.id=wanted.value AND e.site_id=?1)
      AND EXISTS(SELECT 1 FROM vane_import_approvals a JOIN ik_jobs j ON j.id=a.job_id WHERE a.site_id=?1 AND j.state IN ('undone','rolled_back')) LIMIT 1`).bind(site.id,JSON.stringify(normalized.source.records.map(r=>r.sourceId))).first());
  };
  for (let again=1; await spent(plan.fingerprint); again++) plan = await planFor(again);
  if (plan.counts.rejected || plan.counts.unmapped) throw new MoveinError('UNMAPPED_EVENTS');
  refuseOversized(plan);
  await refuseErased(env,site.id,plan,normalized.source.records);
  return { site, normalized, plan, cutover, preferNew };
}

/** Private owner operation. HTTP integration must also enforce native session + CSRF. */
export async function preview(env: MoveinEnvironment, actor: MoveinActor, input: DocumentInput) {
  requireOwner(actor);
  const { normalized, plan, cutover, preferNew } = await planned(env,actor,input);
  const document=normalized.carry;
  const days='aggregates' in normalized?normalized.aggregates.map(r=>r.day):normalized.events.map(r=>r.day);
  const overlap=cutover?await liveOverlap(env,input.siteId,days):[];
  return { fingerprint: plan.fingerprint, normalized: normalized.events, discarded: normalized.discarded,
    aggregates:'aggregates' in normalized?normalized.aggregates:[],skipped:'skipped' in normalized?normalized.skipped:[],
    cutover, overlap, preferNew, carry:cutover||preferNew?{format:'vane-cutover-preview/1' as const,cutover:cutover??'',preferNew,document}:document,
    counts: plan.counts, consent: null, sampleRate: null,
    originalRetention: 'discarded-before-custody' as const };
}

/** Repeating the same reviewed page resumes its existing job without double counting. */
export async function apply(env: MoveinEnvironment, actor: MoveinActor, input: DocumentInput & { fingerprint: string }) {
  requireOwner(actor);
  const { site, normalized, plan, cutover, preferNew } = await planned(env,actor,input);
  if (typeof input.fingerprint !== 'string' || input.fingerprint !== plan.fingerprint) throw new MoveinError('REVIEW_FINGERPRINT_MISMATCH',409);
  // Creation and publication run in the same Worker invocation. Share their
  // measured statement budget, reserving room for the surrounding session,
  // policy, approval and audit queries outside the kit.
  const base = reserveReturn(requestContext(context(env,actor,site)),actor.reserve??32);
  const created = await createD1ImportJob(plan,{ ...base,reviewedFingerprint: input.fingerprint });
  // Approval must exist before native publication. The first owner's decision is immutable.
  await env.DB.prepare(`INSERT INTO vane_import_approvals(job_id,site_id,owner_id,approved_at,fingerprint,discarded_json,policy_version,policy_json)
    SELECT ?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM oa_operators WHERE id=? AND role='owner' AND status='active')
    AND EXISTS(SELECT 1 FROM vane_sites WHERE id=? AND version=? AND config_json=?)
    ON CONFLICT(job_id) DO NOTHING`).bind(created.id,site.id,actor.id,new Date().toISOString(),plan.fingerprint,JSON.stringify('skipped' in normalized&&normalized.skipped.length?{heldDays:normalized.skipped}:normalized.discarded),site.version,site.config_json,actor.id,site.id,site.version,site.config_json).run();
  const approval = await env.DB.prepare('SELECT fingerprint,owner_id FROM vane_import_approvals WHERE job_id=? AND site_id=?').bind(created.id,site.id).first<{ fingerprint: string; owner_id: string }>();
  if (approval?.fingerprint !== input.fingerprint || approval.owner_id !== actor.id) throw new MoveinError('OWNER_APPROVAL_REQUIRED',403);
  if(cutover)await env.DB.prepare('INSERT INTO vane_import_cutovers(site_id,job_id,day) VALUES(?,?,?) ON CONFLICT(site_id,job_id) DO NOTHING').bind(site.id,created.id,cutover).run();
  await env.DB.prepare('INSERT INTO vane_import_sources(site_id,job_id,provider) VALUES(?,?,?) ON CONFLICT(site_id,job_id) DO NOTHING').bind(site.id,created.id,normalized.candidates.provider).run();
  if(preferNew)await env.DB.prepare(`INSERT INTO vane_import_day_choices(site_id,day,job_id,provider,precedence) SELECT ?1,value,?2,?3,COALESCE((SELECT MAX(precedence) FROM vane_import_day_choices WHERE site_id=?1 AND day=value),0)+1 FROM json_each(?4) WHERE 1 ON CONFLICT(site_id,day,job_id) DO NOTHING`).bind(site.id,created.id,normalized.candidates.provider,JSON.stringify(normalized.candidates.days)).run();
  // Let the kit fill a publication batch up to its measured D1 request budget,
  // rather than ending every request after only 20 entries. Undo fills its
  // request the same way; the kit retains all authority and custody fences.
  const publication = context(env,actor,site,created.id);
  const current = await applyBatches(created.id,{ ...base,
    storage:{...publication.storage,database:base.storage.database},
    batchSize:100,reviewedFingerprint: input.fingerprint });
  return { job: current, complete: current.state === 'completed', fingerprint: plan.fingerprint };
}

export async function journal(env: MoveinEnvironment, actor: MoveinActor, input: JobInput) {
  requireOwner(actor);
  const { site } = await loadSite(env,actor,input.siteId);
  const job = await readD1ImportJob(input.jobId,await jobContext(env,actor,site,input.jobId));
  const approval = await env.DB.prepare('SELECT owner_id AS ownerId,approved_at AS approvedAt,fingerprint,discarded_json FROM vane_import_approvals WHERE site_id=? AND job_id=?').bind(site.id,job.id).first<{ ownerId: string; approvedAt: string; fingerprint: string; discarded_json: string }>();
  const batches = await env.DB.prepare('SELECT action,position,end_position AS endPosition,fence FROM ik_batches WHERE job_id=? ORDER BY fence').bind(job.id).all();
  const provenance = await env.DB.prepare('SELECT target_id AS eventId,reversed FROM ik_provenance WHERE job_id=? ORDER BY ordinal,effect_ordinal').bind(job.id).all();
  return { job, approval: approval ? { ownerId:approval.ownerId,approvedAt:approval.approvedAt,fingerprint:approval.fingerprint } : null,
    cutover:(await env.DB.prepare('SELECT day FROM vane_import_cutovers WHERE site_id=? AND job_id=?').bind(site.id,job.id).first<{day:string}>())?.day??null,
    discarded: approval ? JSON.parse(approval.discarded_json) : null, skipped: approval ? (JSON.parse(approval.discarded_json).heldDays ?? []) : [], batches:batches.results, provenance:provenance.results };
}

export async function undo(env: MoveinEnvironment, actor: MoveinActor, input: JobInput) {
  requireOwner(actor);
  const { site } = await loadSite(env,actor,input.siteId);
  const reversal = {...reserveReturn(requestContext(await jobContext(env,actor,site,input.jobId)),actor.reserve??32),batchSize:100};
  // An import that stopped half way is taken back too: after a settings change it could never be finished first.
  const { state } = (await env.DB.prepare('SELECT state FROM ik_jobs WHERE id=?').bind(input.jobId).first<{state:string}>())!;
  const reverse = ['completed','undoing','undone'].includes(state) ? undoD1Import : rollbackD1Import;
  const job = await reverse(input.jobId,reversal);
  return { job, complete:['undone','rolled_back'].includes(job.state) };
}

/** Call before deleting the site: retires all custody, deletes imported rows atomically. */
export async function eraseSite(env: MoveinEnvironment, actor: MoveinActor, siteId: string, nativeStatements: D1Sql[] = []) {
  requireOwner(actor);
  const { site } = await loadSite(env,actor,siteId);
  const statements:D1Sql[]=[
    { sql:'DELETE FROM vane_import_revisions WHERE event_id IN (SELECT id FROM vane_import_events WHERE site_id=? UNION ALL SELECT id FROM vane_import_reports WHERE site_id=?)',params:[siteId,siteId] },
    { sql:'DELETE FROM vane_import_reports WHERE site_id=?',params:[siteId] },
    { sql:'DELETE FROM vane_import_events WHERE site_id=?',params:[siteId] },
    { sql:'DELETE FROM vane_import_approvals WHERE site_id=?',params:[siteId] },
    { sql:'DELETE FROM vane_import_sources WHERE site_id=?',params:[siteId] },
    { sql:'DELETE FROM vane_import_day_choices WHERE site_id=?',params:[siteId] },
    { sql:'DELETE FROM vane_import_cutovers WHERE site_id=?',params:[siteId] },
    ...nativeStatements,
  ];
  const checkpoint:D1Sql[]=[
    { sql:`INSERT INTO vane_import_erasure_fences(site_id,generation,erased_at) VALUES(?,1,?)
      ON CONFLICT(site_id) DO UPDATE SET generation=generation+1,erased_at=excluded.erased_at`,params:[siteId,new Date().toISOString()] },
  ];
  const scope=await retirementScope(env.DB,siteId,[namespace(siteId)]);
  if(Object.values(scope).every(ids=>ids.length===0)) {
    // Native or transferred history can exist before any import job. Prove custody is still absent at commit.
    await atomic(context(env,actor,site),'erase',[...headerAbsence(siteId,[namespace(siteId)]),...statements,...checkpoint]);
    return;
  }
  return retireD1ImportCustody({values:[namespace(siteId)]},statements,context(env,actor,site),checkpoint);
}

/** One expired target per call keeps each Worker request inside D1's query budget. */
export async function expireBefore(env: MoveinEnvironment, actor: MoveinActor, siteId: string, beforeDay: string, nativeStatements: D1Sql[] = []) {
  requireOwner(actor);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(beforeDay) || !Number.isFinite(Date.parse(beforeDay)) || new Date(beforeDay).toISOString().slice(0,10) !== beforeDay) throw new MoveinError('INVALID_RETENTION_DAY');
  const { site } = await loadSite(env,actor,siteId);
  const expired = await env.DB.prepare("SELECT id,'analytics-event' AS kind FROM vane_import_events WHERE site_id=? AND day<? UNION ALL SELECT id,'analytics-aggregate' AS kind FROM vane_import_reports WHERE site_id=? AND day<? LIMIT 1").bind(siteId,beforeDay,siteId,beforeDay).first<{ id: string; kind:string }>();
  const fence: D1Sql[] = [{ sql:`INSERT INTO vane_import_erasure_fences(site_id,generation,erased_at) VALUES(?,1,?)
    ON CONFLICT(site_id) DO UPDATE SET generation=generation+1,erased_at=excluded.erased_at`,params:[siteId,new Date().toISOString()] }];
  let receiptId: string | null = null;
  if (expired) {
    const table=expired.kind==='analytics-event'?'vane_import_events':'vane_import_reports';
    const receipt = await retireD1ImportCustody({ target:{kind:expired.kind,id:expired.id} },[
      { sql:`DELETE FROM vane_import_revisions WHERE event_id=? AND EXISTS(SELECT 1 FROM ${table} WHERE id=? AND site_id=? AND day<?)`,params:[expired.id,expired.id,siteId,beforeDay] },
      { sql:`DELETE FROM ${table} WHERE id=? AND site_id=? AND day<?`,params:[expired.id,siteId,beforeDay] },
      ...nativeStatements,
    ],context(env,actor,site),fence);
    receiptId = receipt.receiptId;
  } else {
    await atomic(context(env,actor,site),'erase',[...nativeStatements,...fence]);
  }
  const pending = await env.DB.prepare('SELECT (SELECT COUNT(*) FROM vane_import_events WHERE site_id=? AND day<?)+(SELECT COUNT(*) FROM vane_import_reports WHERE site_id=? AND day<?) AS count').bind(siteId,beforeDay,siteId,beforeDay).first<{ count: number }>();
  return { complete:pending?.count === 0, erased:Number(Boolean(expired)), remaining:pending?.count ?? 0, receiptId };
}
