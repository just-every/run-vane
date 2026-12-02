import { normalizeEmail } from '../../modules/operator-auth/index.mjs'
import { canonicalJson, sha256 } from '../../modules/import-kit/src/provenance/identity'
import { atomic, inScope, insist, role, rows, site, statement, uid, type Actor, type Env } from '../core'
import { teamActor } from '../team'

type Guest = {row:number; email:string; role:'viewer'|'editor'; status:'accepted'|'invited'}
type Existing = {id:string; email:string; role:string; status:string}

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

async function guestPlan(env: Env, siteId: string, guests: Guest[]) {
  const grouped = new Map<string, Guest[]>()
  for (const guest of guests) {
    const previous = grouped.get(guest.email)
    if (previous) previous.push(guest)
    else grouped.set(guest.email, [guest])
  }
  const existing = new Map((await rows<Existing>(env, `SELECT id,email,role,status FROM oa_operators
    WHERE email IN (SELECT value FROM json_each(?))`, JSON.stringify([...grouped.keys()]))).map(person => [person.email, person]))
  const create: Guest[] = []
  const carried: {row:number; operatorId:string}[] = []
  const omitted: {row:number; reason:string}[] = []
  for (const [email, [first, ...rest]] of grouped) {
    const guest = first!
    if (rest.some(r => r.role !== guest.role || r.status !== guest.status)) {
      for (const r of [guest, ...rest]) omitted.push({row:r.row,reason:'conflicting_duplicate'})
      continue
    }
    for (const r of rest) omitted.push({row:r.row,reason:'duplicate'})
    if (guest.status === 'invited') omitted.push({row:guest.row,reason:'source_invitation_pending'})
    else if (guest.role === 'editor') omitted.push({row:guest.row,reason:'no_equivalent_site_editor_role'})
    else {
      const person = existing.get(email)
      if (!person) create.push(guest)
      else if (person.status === 'active' && person.role === 'member') {
        const access = await teamActor(env, person)
        if (access.reportOnly && access.sites?.length === 1 && access.sites[0] === siteId)
          carried.push({row:guest.row,operatorId:person.id})
        else omitted.push({row:guest.row,reason:'existing_account_has_different_scope_or_role'})
      } else omitted.push({row:guest.row,reason:'existing_account_has_different_status_or_role'})
    }
  }
  return {create, carried, omitted:omitted.sort((a,b) => a.row-b.row)}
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
  let plan = await guestPlan(env, siteId, guests)
  const fingerprint = sha256(canonicalJson(['plausible-site-guests/1', siteId, sourceSite, guests, plan.omitted]))
  const applying = input.fingerprint !== undefined
  if (applying) {
    insist(input.fingerprint === fingerprint, 'plausible_guest_review', 'The guest response or destination differs from the preview.', 409)
    if (plan.create.length) {
      const now = Date.now()
      const candidates = JSON.stringify(plan.create.map(g => ({id:uid(), email:g.email, name:g.email.split('@')[0], audit:uid()})))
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
      ])
      plan = await guestPlan(env, siteId, guests)
      insist(!plan.create.length, 'plausible_guest_incomplete', 'Guest access was changed concurrently. Preview the guest response again.', 409)
    }
  }
  return {
    fingerprint, complete:applying,
    counts:{in:guests.length,carried:plan.carried.length,ready:plan.create.length,reportedNotCarried:plan.omitted.length},
    carried:plan.carried, ready:plan.create.map(g=>g.row), omitted:plan.omitted,
  }
}
