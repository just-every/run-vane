import { agentCommitGuard, agentHistoryStamp } from './agent-fence'
import { localDate, noteInsert, plainText } from './annotations'
import { auditStatement } from './audit'
import { clock } from './clock'
import { atomic, digest, insist, statement, uid, VaneError, type Actor, type Env, type NativeBatch, type Site } from './core'
import { siteGuard } from './delegated-settings'
import { seal, unseal } from './sealed'

type Args = Record<string, unknown>
type Note = { id: string, day: string, text: string, at: number }
const conflict = 'annotation_conflict'
const message = 'Refresh the site and note selection.'
// Native notes remain removable by the sponsor or owner. Delegation is
// narrower, including for two agents acting for the very same sponsor.
const prefix = async (site: Site, actor: Actor, agent: string) =>
  'manual:' + await digest(JSON.stringify([site.id, actor.id, agent])) + ':'
const manual = "site_id=? AND author=? AND kind='note' AND url IS NULL AND launch_dimension IS NULL AND launch_value IS NULL AND instr(id,?)=1"
const cutoff = "COALESCE((SELECT MAX(before_day) FROM vane_deletions WHERE site_id=?),'0000-01-01')"
const retained = `day>=${cutoff}`
const revision = (n: Note) => digest(JSON.stringify([n.id, n.day, n.text, n.at]))

function date(input: unknown) {
  insist(typeof input === 'string' && Number.isFinite(Date.parse(input)), 'day', 'Choose a valid day.')
  return localDate(input)
}

const purpose = 'vane.annotations.list.v1'
type Position = { day: string, id: string, change: string | null }
async function resume(env: Env, bound: string, cursor: unknown): Promise<Position> {
  try {
    if (typeof cursor === 'string' && cursor.length <= 512) {
      const parts = cursor.split('.')
      if (parts.length === 2 && parts.every(part => btoa(atob(part)) === part))
        return JSON.parse(await unseal(env, purpose, bound, cursor))
    }
  } catch { /* Never distinguish malformed, foreign and obsolete selections. */ }
  throw new VaneError(conflict, message, 409)
}

export async function listNotes(env: Env, actor: Actor, site: Site, agent: string, args: Args,
  principal: { sponsor: string, client?: string, consent?: string }) {
  const from = date(args.from), to = date(args.to)
  insist(from < to && Date.parse(to) - Date.parse(from) <= 366 * 86400000, 'range', 'Choose up to 366 days.')
  const limit = args.limit === undefined ? 100 : args.limit
  insist(typeof limit === 'number' && Number.isInteger(limit) && limit >= 1 && limit <= 100, 'range', 'Choose 1 to 100 notes.')
  const history_version = await agentHistoryStamp(env, site.id)
  const ownerPrefix = await prefix(site, actor, agent)
  const bound = JSON.stringify([principal, ownerPrefix, site.id, site.version, history_version, from, to, args.limit])
  const after = args.cursor === undefined ? null : await resume(env, bound, args.cursor)
  // Every delegated change and native removal commits its audit row with the note.
  // Read the latest such ID and the page in one snapshot, even when clocks tie.
  const [changes, page] = await env.DB.batch<{ id: string }>([
    statement(env, `SELECT id FROM vane_audit WHERE subject=? AND
      (action GLOB 'agent.annotation.*' OR action='annotation.delete')
      AND instr(detail,?)>0 ORDER BY rowid DESC LIMIT 1`, site.id, ownerPrefix),
    statement(env, `SELECT id,day,text,at FROM vane_annotations WHERE ${manual} AND ${retained}
      AND day>=? AND day<? AND (day,id)>(?,?) ORDER BY day,id LIMIT ?`,
      site.id, actor.id, ownerPrefix, site.id, from, to, after?.day ?? from, after?.id ?? '', limit + 1),
  ])
  const change = changes!.results[0]?.id ?? null
  insist(!after || after.change === change, conflict, message, 409)
  const notes = page!.results.slice(0, limit) as Note[]
  const last = notes.at(-1)
  const next_cursor = last && page!.results.length > limit
    ? await seal(env, purpose, bound, JSON.stringify({ day: last.day, id: last.id, change })) : null
  insist(history_version === await agentHistoryStamp(env, site.id), conflict, message, 409)
  return { history_version, site_id: site.id, origin: site.origin, site_version: site.version, time_zone: site.config.timeZone ?? 'UTC',
    next_cursor,
    from, to, annotations: await Promise.all(notes.map(async n => ({
      annotation_id: n.id, revision: await revision(n), day: n.day, text: n.text, kind: 'note',
    }))),
    interpretation: 'Current chart notes for this agent and sponsor only. Manual timing only. No attribution or verification. Saved investigations are historical snapshots. Check the chart and ask a current owner to rerun.',
  }
}

export async function planNote(env: Env, actor: Actor, site: Site, agent: string, args: Args) {
  insist(site.origin === args.origin && site.version === args.site_version, conflict, message, 409)
  const stamp = await agentHistoryStamp(env, site.id)
  insist(args.history_version === stamp, conflict, message, 409)
  const ownerPrefix = await prefix(site, actor, agent)
  const match = [site.id, actor.id, ownerPrefix, site.id]
  let before: Note | null = null
  if (args.mode === 'create') {
    insist(args.annotation_id === undefined && args.revision === undefined, conflict, message)
  } else {
    insist(typeof args.annotation_id === 'string' && typeof args.revision === 'string', conflict, message)
    before = await statement(env, `SELECT id,day,text,at FROM vane_annotations WHERE ${manual} AND ${retained} AND id=?`,
      ...match, args.annotation_id).first<Note>()
    insist(before && await revision(before) === args.revision, conflict, message, 409)
  }
  const retire = args.mode === 'retire'
  if (retire) insist(args.day === undefined && args.text === undefined, conflict, message)
  const after = retire ? null : { day: date(args.day), text: plainText(args.text, 280, 'note', 'Use plain text.') }
  if (after) {
    insist(await statement(env, `SELECT 1 WHERE ?>=${cutoff}`, after.day, site.id).first(), conflict, message, 409)
    insist(before?.text !== after.text || before.day !== after.day, conflict, message)
  }
  return { before, after, match, ownerPrefix, stamp }
}

export async function applyNote(env: Env, actor: Actor, site: Site, plan: Awaited<ReturnType<typeof planNote>>,
  authority: { agent: string, operation: string, approvers: string[] }, guard: D1PreparedStatement, write: NativeBatch) {
  const { before, after, match, ownerPrefix, stamp } = plan
  const id = before?.id ?? ownerPrefix + uid()
  const at = Math.max(clock(), (before?.at ?? 0) + 1)
  const mode = !before ? 'create' : after ? 'replace' : 'retire'
  const where = `WHERE ${manual} AND ${retained} AND id=? AND at=? AND day=? AND text=?`
  const prior = before ? [...match, id, before.at, before.day, before.text] : []
  const change = !after ? statement(env, 'DELETE FROM vane_annotations ' + where, ...prior)
    : before ? statement(env, 'UPDATE vane_annotations SET day=?,text=?,at=? ' + where, after.day, after.text, at, ...prior)
    : noteInsert(env, id, site.id, after.day, after.text, actor.id, at)
  // Start with the durable native audit insert. A lost fence or a zero-row
  // compare-and-swap aborts this entire batch, including that insert.
  await atomic(env, actor, [
    auditStatement(env, 'agent:' + authority.agent, 'agent.annotation.' + mode, site.id,
      JSON.stringify({ id, sponsor: actor.id, ...authority })),
    guard, siteGuard(env, actor, site, null), agentCommitGuard(env, site, stamp), change,
    statement(env, 'INSERT INTO vane_guard(value) VALUES(changes())'),
  ], [actor.role], write)
  // A write receipt survives correction and retirement. Never cache the text.
  return {
    annotation_id: id, mode, revision: after ? await revision({ id, at, ...after }) : null,
    interpretation: 'Chart change receipt only. Saved investigations retain historical evidence. Recheck vane.annotations.list and the current chart. Ask a current owner to rerun.',
  }
}
