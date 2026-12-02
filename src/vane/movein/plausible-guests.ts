import { normalizeEmail } from '../../modules/operator-auth/index.mjs'
import { canonicalJson, sha256 } from '../../modules/import-kit/src/provenance/identity'
import { atomic, inScope, insist, role, rows, site, statement, uid, type Actor, type Env } from '../core'

type Guest = {row:number; email:string; role:'viewer'|'editor'; status:'accepted'|'invited'}
type GuestMatch = {row:number; id:string|null; role:string|null; status:string|null; matching_scope:number; prior_id:string|null; prior_action:string|null}

function readGuests(source: unknown): Guest[] {
  let value = source
  if (typeof source === 'string') {
    try { value = JSON.parse(source) }
    catch { insist(false, 'plausible_guests', 'Upload the original Plausible site guest JSON response.') }
  }
  const doc = value as { guests?:unknown; meta?:{after?:unknown; before?:unknown; limit?:unknown} } | undefined
  insist(Array.isArray(doc?.guests) && doc.guests.length <= 500 &&
    doc.meta?.after === null && doc.meta.before === null &&
    typeof doc.meta.limit === 'number' && Number.isSafeInteger(doc.meta.limit) && doc.meta.limit > 0 && doc.guests.length <= doc.meta.limit,
    'plausible_guest_page', 'Use a complete Plausible site guest response with no next or previous page (up to 500 guests).')
  return doc.guests.map((entry, index) => {
    const row = index+1
    insist(entry && typeof entry === 'object' && ['viewer', 'editor'].includes(entry.role) && ['accepted', 'invited'].includes(entry.status),
      'plausible_guest', 'Guest row '+row+' has an unsupported role or status.')
    let email: string
    try { email = normalizeEmail(entry.email) }
    catch { insist(false, 'plausible_guest', 'Guest row '+row+' has an invalid email address.') }
    return { row, email, role:entry.role, status:entry.status }
  })
}

async function guestPlan(env: Env, siteId: string, guests: Guest[], receipts: string[]) {
  const grouped = new Map<string, Guest[]>()
  for (const guest of guests) {
    const previous = grouped.get(guest.email)
    if (previous) previous.push(guest)
    else grouped.set(guest.email, [guest])
  }
  // One bounded lookup covers the roster, including retries. An audit receipt
  // keeps the original native identity even if an address moves later.
  const requested = guests.map(g => ({row:g.row,email:g.email,receipt:receipts[g.row-1]}))
  const matches = await rows<GuestMatch>(env, `SELECT j.value->>'row' AS row,o.id,o.role,o.status,a.subject AS prior_id,a.action AS prior_action,
    g.role='viewer' AND g.report_only=1 AND json_array_length(g.site_ids)=1
      AND json_extract(g.site_ids,'$[0]')=?1 AS matching_scope
    FROM json_each(?2) j LEFT JOIN oa_operators o ON o.email=j.value->>'email'
    LEFT JOIN vane_grants g ON g.operator_id=o.id
    LEFT JOIN vane_audit a ON a.id=j.value->>'receipt' AND a.action IN ('team.plausible.import','team.plausible.match') AND a.detail=?1`,
    siteId, JSON.stringify(requested))
  const byRow = new Map(matches.map(m => [m.row,m]))
  const existing: {row:number; operatorId:string}[] = []
  const unbound: {row:number; operatorId:string}[] = []
  const create: Guest[] = []
  const carried: {row:number; operatorId:string}[] = []
  const omitted: {row:number; reason:string}[] = []
  for (const [first, ...rest] of grouped.values()) {
    const guest = first!
    if (rest.some(r => r.role !== guest.role || r.status !== guest.status)) {
      for (const r of [guest, ...rest]) omitted.push({row:r.row,reason:'conflicting_duplicate'})
      continue
    }
    for (const r of rest) omitted.push({row:r.row,reason:'duplicate'})
    if (guest.status === 'invited') omitted.push({row:guest.row,reason:'source_invitation_pending'})
    else if (guest.role === 'editor') omitted.push({row:guest.row,reason:'no_equivalent_site_editor_role'})
    else {
      const person = byRow.get(guest.row)!
      if (person.prior_id && person.id !== person.prior_id) omitted.push({row:guest.row,reason:'previously_imported_account_changed'})
      else if (!person.id) create.push(guest)
      else if (person.status === 'active' && person.role === 'member') {
        if (person.matching_scope) {
          const target = {row:guest.row,operatorId:person.id}
          carried.push(target)
          if (person.prior_action !== 'team.plausible.import') existing.push(target)
          if (!person.prior_id) unbound.push(target)
        } else omitted.push({row:guest.row,reason:'existing_account_has_different_scope_or_role'})
      } else omitted.push({row:guest.row,reason:'existing_account_has_different_status_or_role'})
    }
  }
  return {create, carried, existing, unbound, omitted:omitted.sort((a,b) => a.row-b.row)}
}

/** The approved access snapshot provisions active viewers without using the invitation or mail doors. */
export async function movePlausibleGuests(env: Env, actor: Actor, input: Record<string, unknown>) {
  role(actor)
  const siteId = String(input.siteId ?? '')
  inScope(actor, siteId)
  const destination = await site(env, siteId)
  const sourceSite = new URL(destination.origin).hostname
  insist(input.sourceSite === sourceSite, 'plausible_guest_site', 'Enter the source domain matching the selected site.')
  const guests = readGuests(input.plausibleGuests ?? input.document)
  const snapshot = sha256(canonicalJson(['plausible-site-guests/2', siteId, sourceSite, guests]))
  const receipts = guests.map(g => sha256(canonicalJson([snapshot,g.row])))
  const review = (plan: Awaited<ReturnType<typeof guestPlan>>) => sha256(canonicalJson([snapshot,plan.existing,plan.omitted]))
  let plan = await guestPlan(env, siteId, guests, receipts)
  const fingerprint = review(plan)
  const applying = input.fingerprint !== undefined
  if (applying) {
    insist(input.fingerprint === fingerprint, 'plausible_guest_review', 'The guest response or destination differs from the preview.', 409)
    if (plan.create.length || plan.unbound.length) {
      const now = Date.now()
      const candidates = JSON.stringify(plan.create.map(g => ({id:uid(), email:g.email, name:g.email.split('@')[0], audit:receipts[g.row-1]})))
      const matched = JSON.stringify(plan.unbound.map(g => ({id:g.operatorId,audit:receipts[g.row-1]})))
      const expected = JSON.stringify([
        ...plan.carried.map(g => ({id:g.operatorId,email:guests[g.row-1]!.email,audit:receipts[g.row-1]})),
        ...plan.create.map(g => ({id:null,email:g.email,audit:receipts[g.row-1]})),
      ])
      try {
        await atomic(env, actor, [
          statement(env, `INSERT INTO vane_guard(value) SELECT EXISTS(SELECT 1 FROM vane_sites WHERE id=? AND origin=?)`, siteId, destination.origin),
          statement(env, `INSERT INTO oa_operators(id,email,display_name,role,status,created_at)
            SELECT value->>'id', value->>'email', value->>'name', 'member','active',? FROM json_each(?) WHERE 1
            ON CONFLICT(email) DO NOTHING`, now, candidates),
          statement(env, `INSERT INTO vane_grants(operator_id,role,site_ids,granted_by,granted_at,report_only)
            SELECT o.id,'viewer',?,?,?,1 FROM json_each(?) proposed JOIN oa_operators o ON o.id=proposed.value->>'id'`,
            JSON.stringify([siteId]), actor.id, now, candidates),
          statement(env, `INSERT INTO vane_audit(id,at,actor,action,subject,detail)
            SELECT proposed.value->>'audit',?,?,'team.plausible.import',o.id,? FROM json_each(?) proposed
            JOIN oa_operators o ON o.id=proposed.value->>'id'`, now, actor.id, siteId, candidates),
          statement(env, `INSERT INTO vane_audit(id,at,actor,action,subject,detail)
            SELECT value->>'audit',?,?,'team.plausible.match',value->>'id',? FROM json_each(?) WHERE 1
            ON CONFLICT(id) DO NOTHING`, now, actor.id, siteId, matched),
          // A simultaneous retry can supply the same receipt. All other account or grant
          // changes invalidate the review and roll back every row of this batch.
          statement(env, `INSERT INTO vane_guard(value) SELECT NOT EXISTS(
            SELECT 1 FROM json_each(?1) reviewed WHERE NOT EXISTS(
              SELECT 1 FROM vane_audit a JOIN oa_operators o ON o.id=a.subject JOIN vane_grants g ON g.operator_id=o.id
              WHERE a.id=reviewed.value->>'audit' AND a.detail=?2 AND a.action IN ('team.plausible.import','team.plausible.match')
                AND (reviewed.value->>'id' IS NULL OR o.id=reviewed.value->>'id') AND o.email=reviewed.value->>'email'
                AND o.role='member' AND o.status='active' AND g.role='viewer' AND g.report_only=1
                AND json_array_length(g.site_ids)=1 AND json_extract(g.site_ids,'$[0]')=?2))`, expected, siteId),
        ])
      } catch (error) {
        if (!(error instanceof Error) || !error.message.includes('CHECK constraint failed: value=1')) throw error
        insist(false, 'plausible_guest_incomplete', 'Guest access changed during apply. Preview the guest response again.', 409)
      }
      plan = await guestPlan(env, siteId, guests, receipts)
      insist(!plan.create.length && review(plan) === fingerprint, 'plausible_guest_incomplete', 'Guest access was changed concurrently. Preview the guest response again.', 409)
    }
  }
  return {
    fingerprint, complete:applying,
    counts:{in:guests.length,carried:plan.carried.length,ready:plan.create.length,reportedNotCarried:plan.omitted.length},
    carried:plan.carried, ready:plan.create.map(g=>g.row), omitted:plan.omitted,
  }
}
