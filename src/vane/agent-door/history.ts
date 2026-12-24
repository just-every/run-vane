import { ToolRefusal, type ToolContext, type ToolDefinition } from '../../modules/agent-door/index.ts'
import { apply, audit, auditStatement, undo } from '../audit'
import { digest, insist, rows, VaneError, type Actor, type Env, type Site } from '../core'
import { preview, MoveinError, type MoveinActor } from '../movein/index'
import { heldRows } from '../movein/batches'
import { heldImports, heldReports, missingRows, readImported, type Bucket } from '../movein/history-read'
import { refuseOtherDetails } from '../movein/overlap'
import { PROVIDERS, daysBetween, periodTotals } from '../movein/imported-totals'
import { resume } from '../movein/resume'
import { clock } from '../clock'
import { importRetentionNotice, retentionCutoff, retentionPhrase } from '../retention'
import { localDay } from '../visitors'
import { sideBySide } from '../movein/side-by-side'
import { businessFence, type Recheck } from './business-fence'
import { privateSelection } from './selection'
import { access, object, requireCurrent } from './settings'
import { agentWrite } from './write'

type Args = Record<string, unknown>
const scope = 'vane:history', READ = 'vane.history.read', PREVIEW = 'vane.history.preview', APPLY = 'vane.history.apply', UNDO = 'vane.history.undo'
const date = { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' }, id = { type: 'string', minLength: 1, maxLength: 100 }
const fingerprint = { type: 'string', pattern: '^[a-f0-9]{64}$' }
const source = {
  // Reading 3 million characters takes no more memory than an import of 5,000 short rows, up to 100 of a Worker's 128 MB.
  document: { type: 'string', minLength: 1, maxLength: 3000000 }, cutover: date, prefer_new: { type: 'boolean' },
  ga4: object({ property: { type: 'string', pattern: '^properties/[1-9]\\d*$' }, time_zone: { type: 'string', minLength: 1, maxLength: 64 }, currency: { type: 'string', pattern: '^[A-Z]{3}$' },
    columns: { type: 'object', maxProperties: 40, additionalProperties: { type: 'string', maxLength: 60 } } }, ['property', 'time_zone']),
}
// D1 statements the door, its policy and its audit spend beside the import in one request.
const RESERVE = 150
/** About how many new rows one call saves. Every batch checks the whole import again, so a long file saves fewer. */
const rowsPerCall = (total: number) => Math.min(1000, 3000000 / total)

/** The owner's choice between two earlier services on one day, as the history form offers it. */
const KEEP_BOTH = 'To hold these days from both services, preview this file again with prefer_new true and apply it with prefer_new true. The earlier import stays, for vane.history.read and undo. Reports then show this file\'s service on those days, so ask the owner which of the two they want to see there.'
const next: Record<string, string> = {
  EVERY_DAY_ALREADY_HELD: KEEP_BOTH,
  GA4_CSV_NEEDS_PROPERTY: 'Send ga4 with property, time_zone and currency beside document. Ask the owner for GA4 Admin > Property details if you do not have them.',
  REVIEW_FINGERPRINT_MISMATCH: 'The file, the cut-over or the site settings differ from the preview, or this import was undone since. Preview again and check the counts before applying.',
  IMPORT_POLICY_CHANGED_REVIEW_REQUIRED: 'Site settings changed while this import was running. Preview the same file again and apply it with its new fingerprint. Rows already held are kept and never counted twice. To take back what the stopped import saved, undo it by its job_id.',
  IMPORT_CHANGED_ROWS_REQUIRE_UNDO: 'Compare the two exports. Google can revise a day for several days, and Plausible still counts the day of an export on, so the later export is usually the better one. Undo the named import, preview and apply its own file again without the changed days, then bring those days from the later export as a small file of their own. The next revision then undoes only that small file.',
  CUTOVER_CHANGE_REQUIRES_UNDO: 'vane.history.read lists each import with its days and cutover.',
  IMPORT_ALREADY_REVERSING: 'This import is being undone. Finish that with vane.history.undo and its job_id, then preview the file again.',
  IMPORT_SOURCE_ERASED: 'The erased rows can only be read in the old product.',
  IMPORT_LABELS_CHANGED: 'Leave those days out, or undo the import that holds them and preview this file again.',
  PLAUSIBLE_CSV_UNDATED: 'Ask the owner for Site settings > Imports & exports > Export data in Plausible. Guide: https://github.com/just-every/run-vane/blob/main/docs/move-from-plausible.md',
  IMPORT_FILE_TOO_LARGE: 'Split the file by date, keep its heading in each part, and preview and apply the parts one after another with the same details and cutover.',
  IMPORT_JOB_NOT_FOUND: 'Take job_id from vane.history.read.',
  OWNER_APPROVAL_REQUIRED: 'Another owner reviewed this import. Preview the file and apply it for the current owner.',
}
const known = new Set(['IMPORT_JOB_NOT_FOUND', 'IMPORT_ALREADY_REVERSING', 'NATIVE_EDIT_CONFLICT', 'SOURCE_ID_CONTENT_CONFLICT', 'IMPORT_SUPERSEDED', 'REVERSAL_MODE_CONFLICT'])

/** Import refusals carry fixed text, row numbers and headings, never a value from the file. */
async function explained<T>(call: () => Promise<T>): Promise<T> {
  try { return await call() } catch (error) {
    if (error instanceof VaneError && !error.code.startsWith('ga4_')) throw error
    const code = error instanceof MoveinError || error instanceof VaneError ? error.code : error instanceof Error && known.has(error.message) ? error.message : null
    if (code === null) throw error
    const text = (error as Error).message
    throw new ToolRefusal(code.toLowerCase(), text === code ? `The import refused this: ${code.toLowerCase().replaceAll('_', ' ')}.` : text,
      { status: (error as MoveinError).status ?? 409, next: next[code] ?? 'Correct the file or its details and preview again. Nothing was imported by this call.' })
  }
}

const documentOf = (args: Args) => {
  const { ga4, document } = args as { ga4?: Args; document: string }
  return ga4 ? { format: 'vane-ga4-csv/1', ...ga4, csv: document } : document
}

async function reviewed(env: Env, actor: MoveinActor, siteId: string, args: Args) {
  const result = await preview(env, actor, { siteId, document: documentOf(args), cutover: args.cutover, preferNew: args.prefer_new })
  await refuseOtherDetails(env, siteId, result.aggregates)
  const { days, calls } = await heldRows(env, siteId, result.aggregates.map(r => r.id), result.fingerprint), total = result.aggregates.length + result.normalized.length
  const [{ events }] = await rows<{ events: number }>(env, 'SELECT COUNT(*) AS events FROM json_each(?2) w CROSS JOIN vane_import_events e ON e.id=w.value AND e.site_id=?1', siteId, JSON.stringify(result.normalized.map(r => r.id))) as [{ events: number }]
  return { result, total, held: [...days.values()].reduce((n, rows) => n + rows, Number(events)), repeat: { days, calls } }
}

/** Every row another import holds is checked against that whole import, which is slow. The file is the caller's, so say what to leave out. */
function repeated({ result, total, held, repeat: { days, calls } }: Awaited<ReturnType<typeof reviewed>>) {
  if (held === total || calls < 2) return {}
  const fresh = [...new Set(result.aggregates.map(r => r.day))].filter(day => !days.has(day)).sort(), whole = fresh.length && result.aggregates.filter(r => days.has(r.day)).length === held
  return { held_rows: { calls_to_check: calls, next: whole ? `Send only the ${fresh.length} days from ${fresh[0]} to ${fresh.at(-1)} that the site does not hold yet, with the same heading, details and cutover, and preview that. The import then needs none of these calls.`
    : 'Leave out the rows the site already holds, such as the days before the first new one, with the same heading, details and cutover, and preview that. The import then needs fewer calls.' } }
}

/** Retention erases imported days like collected ones, so history older than the site keeps would be lost again. */
function keeping(value: Site, days: string[]) {
  const from = retentionCutoff(value.config, localDay(clock(), value.config.timeZone ?? 'UTC')), at_risk = from ? days.filter(day => day < from).length : 0
  return at_risk ? { retention: { site_keeps: retentionPhrase(value.config), rows_it_will_erase: at_risk, before: from,
    next: 'Ask the owner to choose a longer retention in the site\'s Settings (as long as this installation exists keeps all of it) before importing. Retention erases these rows when it next runs.' } } : {}
}

function describe(value: Site, review: Awaited<ReturnType<typeof reviewed>>) {
  const { result, total, held, repeat } = review
  const names = [...new Set(result.aggregates.map(r => r.report))], overlap = result.overlap
  const provider = result.aggregates[0]?.provider
  return {
    source: provider ? PROVIDERS[provider] : 'event export', fingerprint: result.fingerprint, rows: total, rows_new: total - held, rows_already_held: held, cutover: result.cutover,
    reports: names.map(report => {
      const values = result.aggregates.filter(r => r.report === report), days = values.map(r => r.day).sort(), first_day = days[0]!, last_day = days.at(-1)!, { days_held, totals, ...rest } = periodTotals(values)
      return { report, rows: values.length, first_day, last_day, days: days_held, days_without_rows: daysBetween(first_day, last_day) + 1 - days_held, totals, ...rest }
    }),
    ...(result.normalized.length ? { events: result.normalized.length } : {}),
    left_out: result.discarded,
    ...(result.skipped.length ? { days_held_by_another_import: result.skipped.length, held_from: [...new Set(result.skipped.map(s => PROVIDERS[s.provider] ?? s.provider))], held_next: KEEP_BOTH } : {}),
    ...(overlap.length ? { days_vane_also_collected: { count: overlap.length, first: overlap[0], last: overlap.at(-1), detail: 'Reports show Vane alone on these days. The imported rows stay for vane.history.read side_by_side.' } } : {}),
    ...keeping(value, [...result.aggregates.map(r => r.day), ...result.normalized.map(r => r.day)]),
    ...(held === total ? { next: 'Every row is already held. There is nothing to apply.' }
      : { ...repeated(review), apply_calls: Math.ceil((total - held) / rowsPerCall(total)) + repeat.calls, next: 'Check reports[].totals against the same period in the old product, then send the same document, details and fingerprint to vane.history.apply. Imports before goals: a settings change stops an unfinished import.'
        + (total > 1500 ? ' Every step checks the whole file again, so files of about 1,000 rows (three years of daily rows, a quarter of a breakdown) finish sooner in about as many calls.' : '') }),
  }
}

export function historyTools(env: Env, recheck: Recheck, native: <T>(fn: () => Promise<T>) => Promise<T>): ToolDefinition[] {
  const base = { scope, clauses: ['IMPORT-002', 'IMPORT-007', 'TEAM-001', 'API-004'], untrusted: true, presentAnswer: true, outputSchema: { type: 'object' } }
  const owner = async (args: Args, ctx: ToolContext) => {
    const found = await access(env, args, ctx, scope)
    insist(found.actor.role === 'owner', 'forbidden', 'Only an owner can move history.', 403)
    return found
  }
  const target = (args: Args, ctx: ToolContext) => native(async () => ({ kind: 'site', id: 'sha256:' + await digest((await owner(args, ctx)).value.id) }))
  const read = <T>(args: Args, ctx: ToolContext, fn: (found: Awaited<ReturnType<typeof owner>>) => Promise<T>) => native(() => explained(async () => {
    const fence = await businessFence(env, ctx), result = await fn(await owner(args, ctx))
    await owner(args, ctx)
    await requireCurrent(env, recheck, ctx, fence)
    return { result }
  }))
  // Every batch of the import rechecks the running Business, this agent and its consent beside the owner's own right.
  const write = <T>(args: Args, ctx: ToolContext, fn: (actor: Actor & MoveinActor, siteId: string) => Promise<T>) => native(() => explained(async () => {
    const fence = await businessFence(env, ctx), { actor, value } = await owner(args, ctx)
    await requireCurrent(env, recheck, ctx, fence)
    return { result: await fn({ ...actor, authority: { sql: fence.active, params: fence.params }, reserve: RESERVE }, value.id) }
  }))
  const requested = (ctx: ToolContext, action: string, siteId: string) => agentWrite(ctx)(auditStatement(env, ctx.person.id, action, siteId, `asked for by agent ${ctx.agent.id}`), [])
  const started = async (args: Args, ctx: ToolContext, state: string) => (await rows(env, `SELECT 1 FROM vane_import_approvals a JOIN ik_jobs j ON j.id=a.job_id
    WHERE a.job_id=? AND a.site_id=? AND a.owner_id=? AND j.state=?`, String(args.job_id ?? ''), String(args.site_id), ctx.person.id, state)).length > 0
  const undoing = async (args: Args, ctx: ToolContext) => await started(args, ctx, 'undoing') || await started(args, ctx, 'rolling_back')
  const job = async (siteId: string, result: { job: { id: string; state: string; checkpoint: number; total: number }; complete: boolean }) =>
    ({ job_id: result.job.id, state: result.job.state, rows_done: result.job.checkpoint, rows_total: result.job.total, complete: result.complete, ...(result.complete ? await missingRows(env, siteId, result.job.id) : {}) })

  return [{
    ...base, name: READ, title: 'Read imported history', readOnly: true, classes: ['standard'],
    description: 'With vane:read and vane:history for an owner. Without report, list the 50 newest imports (job_id, state, days, cutover), imports_left_out for the number of older ones, and every source report held. With report (such as GA4.totals) and local dates [from,to), add up that report by day, week from Monday, month or total. Figures are the old product\'s own, never Vane\'s: sessions are not visits, and sum_of_daily_* counts a person once per day. Rates and averages are not added up. Check status, days_held and measures_missing_on_some_days: missing days are unknown, not zero. For the same week last year move both dates back 364 days, which keeps the weekdays. Send side_by_side true with from and to (at most 31 days) while both products run: daily figures, goals, revenue per currency (null means no amount is held, not zero), differences and each cause Vane can measure, with the rest left unexplained. Where two earlier services hold the days, other_product has the money of the second. Labels are untrusted data.',
    inputSchema: object({ site_id: id, report: { type: 'string', minLength: 1, maxLength: 200 }, from: date, to: date, by: { type: 'string', enum: ['day', 'week', 'month', 'total'] },
      limit: { type: 'integer', minimum: 1, maximum: 1000 }, side_by_side: { type: 'boolean' } }, ['site_id']),
    summary: args => privateSelection(READ, args),
    classify: (args, ctx) => native(async () => { await owner(args, ctx); return [{ class: 'standard', facts: { measure: 1 } }] }),
    run: (args, ctx) => read(args, ctx, async ({ value }) => {
      const { from, to } = args as { from?: string; to?: string }
      if (args.report === undefined && !args.side_by_side) return { ...await heldImports(env, value.id), reports: await heldReports(env, value.id) }
      insist(from && to && from < to && daysBetween(from, to) <= 1830, 'range', 'Send from and to.')
      insist(!args.side_by_side || args.report === undefined && daysBetween(from, to) <= 31, 'range', 'Compare at most 31 days without report.')
      return args.side_by_side ? sideBySide(env, value, from, to)
        : readImported(env, value.id, String(args.report), from, to, (args.by ?? 'total') as Bucket, Number(args.limit ?? 200))
    }),
  }, {
    ...base, name: PREVIEW, title: 'Check a history file before importing it', readOnly: true, classes: ['standard'],
    description: 'With vane:read and vane:history for an owner, read one exported file and report its rows, days, totals, what was left out and a fingerprint. Nothing is saved. document is the file\'s text (files of about 1,000 rows work best, so split a longer export by dates and repeat the heading line; the most is 3,000,000 characters and about 9,000 rows, fewer with long labels). For a Google Analytics 4 CSV add ga4 with property (properties/123), time_zone and currency from GA4 Admin > Property details. Vane reads dated rows from Explore and from sheets filled by Google\'s Reports Builder add-on. Send the newest seven days as a file of their own: Google still revises them, and newer figures for a held day need an undo of the whole import that holds it. For headings in another language send ga4.columns, such as {"Sessões":"sessions"}, or "skip". For Plausible send each imported_*.csv of its Export data ZIP as it is, or one whole Stats API v2 answer that has time:day among its dimensions: Vane knows both by their columns, and the answer brings revenue, goals by campaign and the history imported into Plausible, which that ZIP leaves out. Other sources need no ga4. cutover is the first local day Vane speaks for (default: the day after the last row). Days another service\'s import holds are left out, unless prefer_new is true: then both are kept and reports show this one. Guides: https://github.com/just-every/run-vane/blob/main/docs/move-from-google-analytics.md and https://github.com/just-every/run-vane/blob/main/docs/move-from-plausible.md.',
    inputSchema: object({ site_id: id, ...source }, ['site_id', 'document']),
    summary: args => privateSelection(PREVIEW, args),
    classify: (args, ctx) => native(async () => { await owner(args, ctx); return [{ class: 'standard', facts: { measure: 1 } }] }),
    run: (args, ctx) => read(args, ctx, async ({ actor, value }) => describe(value, await reviewed(env, actor, value.id, args))),
  }, {
    ...base, name: APPLY, title: 'Import reviewed history', readOnly: false, imports: true, classes: ['standard', 'live'],
    description: 'With vane:read and vane:history for an owner. Start with the same document, ga4, cutover and prefer_new you previewed plus its fingerprint. If the preview has retention, first tell the owner how many rows it would erase and let them choose. One call saves up to about 1,000 rows and can take 20 seconds; apply_calls in the preview says how many calls to expect. Repeat until complete is true, sending only site_id, job_id and fingerprint and a new idempotency_key. A start that waits for a person\'s approval can hold 1.8 MB. The start follows live policy; continuing an import that was already started, by you or by the owner in Vane, is everyday work. Rows already held are never added twice. Imported rows stay marked as the old product\'s. Undo with vane.history.undo.',
    inputSchema: object({ site_id: id, fingerprint, job_id: id, ...source, document: source.document }, ['site_id', 'fingerprint']),
    target,
    // A held start tells whoever decides what the site's retention would do to it.
    summary: (args, ctx) => native(async () => {
      const selection = await privateSelection(APPLY, args), notice = importRetentionNotice((await owner(args, ctx)).value.config)
      return notice ? { items: [...selection.items, notice] } : selection
    }),
    classify: (args, ctx, completed) => native(async () => {
      await owner(args, ctx)
      return completed ? [...completed] : [await started(args, ctx, 'applying') ? { class: 'standard', facts: { measure: 1 } } : { class: 'live', facts: { measure: 1, service: 'Vane imported history' } }]
    }),
    run: (args, ctx) => write(args, ctx, async (actor, siteId) => {
      const mark = String(args.fingerprint)
      if (args.job_id !== undefined) {
        if (args.document !== undefined) throw new MoveinError('AMBIGUOUS_IMPORT_RESUME', 400, 'Send job_id to continue, or document to start. Not both.')
        const result = await resume(env, actor, { siteId, jobId: String(args.job_id), fingerprint: mark })
        if (result.complete) await audit(env, actor.id, 'import.apply', siteId, `job ${result.job.id}, complete`)
        return job(siteId, result)
      }
      if (args.document === undefined) throw new MoveinError('DOCUMENT_REQUIRED', 400, 'Send the previewed document, or job_id to continue.')
      const found = await reviewed(env, actor, siteId, args)
      if (found.held === found.total) return { complete: true, rows_done: 0, rows_already_held: found.held, detail: 'Every row was already held. Nothing changed.' }
      if (found.result.fingerprint !== mark) throw new MoveinError('REVIEW_FINGERPRINT_MISMATCH', 409)
      await requested(ctx, 'import.apply', siteId)
      return job(siteId, await apply(env, actor, { siteId, document: documentOf(args), cutover: args.cutover, preferNew: args.prefer_new, fingerprint: mark }))
    }),
  }, {
    ...base, name: UNDO, title: 'Undo one import', readOnly: false, classes: ['standard', 'live', 'destructive'],
    description: 'With vane:read and vane:history for an owner, remove what one import added, finished or not, by job_id from vane.history.read. Days an overlapping import also brought go too: preview that file again to bring them back. Figures Vane collected itself are untouched. While complete is false, call again with a new idempotency_key. The journal stays, and the same file can be previewed and imported again. Needs live and destructive policy.',
    inputSchema: object({ site_id: id, job_id: id }),
    target,
    summary: args => privateSelection(UNDO, args),
    classify: (args, ctx, completed) => native(async () => {
      await owner(args, ctx)
      return completed ? [...completed] : await undoing(args, ctx) ? [{ class: 'standard', facts: { measure: 1 } }]
        : [{ class: 'live', facts: { measure: 1, service: 'Vane imported history' } }, { class: 'destructive', facts: { measure: 1 } }]
    }),
    run: (args, ctx) => write(args, ctx, async (actor, siteId) => {
      if (!await undoing(args, ctx)) await requested(ctx, 'import.undo', siteId)
      const { job: current, complete } = await undo(env, actor, { siteId, jobId: String(args.job_id) })
      return { job_id: current.id, state: current.state, complete }
    }),
  }]
}
