import { randomUUID } from 'node:crypto';
import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { RerError } from '@runeditrun/rer/errors';
import { readArchive } from '@runeditrun/rer/modules/portability';
import { fileRecords } from '@runeditrun/rer/modules/portability/files';

// What somebody ended after the older backup was made stays ended: who is written to, who is told, who may look.
// The value names each table's key. A row that the later archive no longer has was taken away in between.
const ENDED = {
 vane_report_subscriptions: 'id', vane_report_sends: 'id', vane_chat_schedules: 'id', vane_chat_connections: 'id', vane_webhooks: 'id',
 vane_push_subscriptions: 'id', vane_share_links: 'id', vane_api_keys: 'id', vane_exports: 'site_id', vane_mail_stops: 'email', vane_alerts: 'id',
 // The owner's lasting yes to an agent's sends. Taking one back marks its row (below).
 agent_door_standing_approvals: 'id',
 // Making a new annotation secret ends the one before it.
 vane_annotation_hooks: 'site_id,secret_hash',
 // A site that left a client is no longer that client's to see.
 vane_agency_sites: 'site_id,client_id',
 rer_mail_event_states: 'provider,tenant_id,event_namespace,provider_message_id,recipient', rer_mail_event_receipts: 'provider,tenant_id,event_namespace,event_id',
};
// Rows that stay and say something else afterwards.
const CHANGED = ['vane_follow_policy', 'vane_sites'];
// Who may look, and where. NOTHING is what somebody removed holds (remove in src/vane/team.ts).
const PEOPLE = ['oa_operators', 'oa_invitation_cancellations', 'vane_grants', 'vane_agency_members'];
const NOTHING = { role: 'viewer', site_ids: '[]' };
// Access ended for everybody inactive, except those an earlier restore keeps waiting, with their sites, for a new invitation.
// Until 0.1.54 a directory ended access without taking the sites.
function endedPeople(rows) {
 const waiting = new Set(rows.oa_invitation_cancellations.map(row => row.operator_id)), grants = new Map(rows.vane_grants.map(row => [row.operator_id, row]));
 return new Set(rows.oa_operators.filter(row => row.status === 'inactive' && !(waiting.has(row.id) && (grants.get(row.id) ?? NOTHING).site_ids !== '[]')).map(row => row.id));
}
const RANK = { viewer: 0, analyst: 1, admin: 2 }, sitesOf = row => row.site_ids === null ? null : JSON.parse(row.site_ids);
const narrower = (now, was) => RANK[now.role] < RANK[was.role] || sitesOf(now) !== null && (sitesOf(was) === null || sitesOf(was).some(id => !sitesOf(now).includes(id)));
const keyOf = (row, key) => `(${key.split(',').map(column => text(row[column])).join(',')})`;
const text = value => `'${String(value).replaceAll("'", "''")}'`;
const literal = value => value === null || value === undefined ? 'NULL' : typeof value === 'number' ? String(value) : text(value);

async function archive(path, tables) {
 const rows = Object.fromEntries(tables.map(table => [table, []]));
 let manifest, contentHash;
 for await (const record of fileRecords(path, readArchive)) {
  if (record.kind === 'manifest') manifest = record;
  if (record.kind === 'closing') contentHash = record.contentHash;
  if (record.kind === 'part') for (const item of record.items) if (item.kind === 'row' && Object.hasOwn(rows, item.table)) rows[item.table].push(item.row);
 }
 return { manifest, contentHash, rows };
}

/** The statements that finish a restore: the mark the first scheduled run settles (src/vane/after-restore.ts) and,
 * with a later archive of the same installation, everything that was stopped, revoked or erased since the backup.
 * People whose access had ended keep no sites, with or without a later archive. */
export async function restoredStatements(path, journal) {
 const older = await archive(path, [...PEOPLE, ...journal ? [...Object.keys(ENDED), ...CHANGED] : []]), statements = [], ended = {}, changed = [];
 statements.push(`INSERT INTO vane_restore(id,digest,restored_by,at) VALUES(${text(`unsettled:${Date.parse(older.manifest.exportedAt)}:${randomUUID()}`)},${text(older.contentHash)},'rer import',${Date.now()})`);
 const later = journal ? await archive(journal, [...PEOPLE, ...Object.keys(ENDED), ...CHANGED, 'vane_audit']) : undefined;
 // Access that was taken away stays away. Somebody removed keeps an empty grant; before 0.1.53 they kept none. Here they
 // get the empty one: without a grant a later invitation or reactivation would open every site. An active person without
 // a grant was not removed: they became the owner.
 const latest = (later ?? older).rows, gone = endedPeople(latest), people = new Map(latest.oa_operators.map(row => [row.id, row]));
 const access = new Map(latest.vane_grants.map(row => [row.operator_id, row]));
 for (const was of older.rows.vane_grants) {
  const id = was.operator_id, now = gone.has(id) || !people.has(id) ? NOTHING : access.get(id) ?? (people.get(id).status === 'active' ? was : NOTHING);
  if (!narrower(now, was)) continue;
  ended.vane_grants = (ended.vane_grants ?? 0) + 1;
  statements.push(`UPDATE vane_grants SET role=${text(now.role)},site_ids=${literal(now.site_ids)} WHERE operator_id=${text(id)}`);
 }
 // A client user sees that client's sites, whatever their grant says, so the place with a client is the latest one or none.
 const place = new Map(latest.vane_agency_members.filter(row => !gone.has(row.operator_id)).map(row => [row.operator_id, row.client_id]));
 const placed = new Map(older.rows.vane_agency_members.map(row => [row.operator_id, row.client_id]));
 for (const { id, role } of older.rows.oa_operators) {
  if (place.get(id) !== placed.get(id)) {
   ended.vane_agency_members = (ended.vane_agency_members ?? 0) + 1;
   statements.push(place.has(id) ? `INSERT OR REPLACE INTO vane_agency_members(operator_id,client_id) VALUES(${text(id)},${text(place.get(id))})` : `DELETE FROM vane_agency_members WHERE operator_id=${text(id)}`);
  }
  // An admin who was made a member since comes back as a member.
  if (role === 'admin' && people.get(id)?.role === 'member') {
   ended.oa_operators = (ended.oa_operators ?? 0) + 1;
   statements.push(`UPDATE oa_operators SET role='member' WHERE id=${text(id)} AND role='admin'`);
  }
 }
 if (later) {
  for (const [table, key] of Object.entries(ENDED)) {
   const kept = new Set(later.rows[table].map(row => keyOf(row, key))), gone = older.rows[table].map(row => keyOf(row, key)).filter(id => !kept.has(id));
   if (gone.length) ended[table] = gone.length;
   for (let at = 0; at < gone.length; at += 200) statements.push(`DELETE FROM ${table} WHERE (${key}) IN (VALUES ${gone.slice(at, at + 200).join(',')})`);
  }
  // Follow-up reminders that were switched off since.
  const off = new Set(older.rows.vane_follow_policy.filter(row => row.ended).map(row => row.site_id)), known = new Set(older.rows.vane_sites.map(row => row.id));
  for (const row of later.rows.vane_follow_policy) if (row.ended && known.has(row.site_id) && !off.has(row.site_id)) {
   ended.vane_follow_policy = (ended.vane_follow_policy ?? 0) + 1;
   statements.push(`INSERT OR REPLACE INTO vane_follow_policy(${Object.keys(row).join(',')}) VALUES(${Object.values(row).map(literal).join(',')})`);
  }
  // Settings are the site's own record and go back with it, so the owner is told whose were changed since.
  const settings = new Map(later.rows.vane_sites.map(row => [row.id, row.config_json]));
  changed.push(...older.rows.vane_sites.filter(row => settings.has(row.id) && settings.get(row.id) !== row.config_json).map(row => row.name));
  const usable = new Set(older.rows.vane_api_keys.filter(row => row.revoked_at === null).map(row => row.id));
  for (const row of later.rows.vane_api_keys) if (row.revoked_at !== null && usable.has(row.id)) {
   ended.vane_api_keys = (ended.vane_api_keys ?? 0) + 1;
   statements.push(`UPDATE vane_api_keys SET revoked_at=${literal(row.revoked_at)} WHERE id=${text(row.id)}`);
  }
  const standing = new Set(older.rows.agent_door_standing_approvals.filter(row => row.revoked_at === null).map(row => row.id));
  for (const row of later.rows.agent_door_standing_approvals) if (row.revoked_at !== null && standing.has(row.id)) {
   ended.agent_door_standing_approvals = (ended.agent_door_standing_approvals ?? 0) + 1;
   statements.push(`UPDATE agent_door_standing_approvals SET revoked_at=${text(row.revoked_at)},revoked_by=${text(row.revoked_by)} WHERE id=${text(row.id)}`);
  }
  if (later.rows.vane_mail_stops.length) ended.vane_mail_stops = (ended.vane_mail_stops ?? 0) + later.rows.vane_mail_stops.length;
  for (const row of later.rows.vane_mail_stops) statements.push(`INSERT OR REPLACE INTO vane_mail_stops(email,status,occurred_at,created_at) VALUES(${[row.email, row.status, row.occurred_at, row.created_at].map(literal).join(',')})`);
  // An erased address (eraseAddress in src/vane/email-reports.ts) leaves its audit entries behind without it.
  for (const row of later.rows.vane_audit) if (row.detail?.includes('[erased address]')) statements.push(`UPDATE vane_audit SET detail=${text(row.detail)} WHERE id=${text(row.id)}`);
 }
 // The finished import leaves the whole archive staged in the database, with everybody who was erased since.
 statements.push('DELETE FROM rer_portability_segments', 'DELETE FROM rer_portability_parts');
 return { statements, ended, changed, made: older.manifest.exportedAt };
}

/** Read before anything is imported: with the two archives swapped, everything made between them would be taken for ended. */
export async function refuseEarlierJournal(path, journal) {
 const madeAt = async file => { for await (const record of fileRecords(file, readArchive)) if (record.kind === 'manifest') return Date.parse(record.exportedAt); };
 if (await madeAt(journal) < await madeAt(path)) throw new RerError('safety_refusal', 'The archive given with --journal was made before the one given with --input, so nothing was imported. --input takes the backup to restore, --journal the later export.', 4);
}

/** Local restores: the import above has completed and released its storage. */
export async function finishLocalRestore({ root, path, journal, store, signal, operationToken }) {
 const { statements, ended, changed, made } = await restoredStatements(path, journal), file = join(root, '.wrangler', `vane-restored-${process.pid}.sql`);
 await writeFile(file, statements.join(';\n') + ';\n', { mode: 0o600, flag: 'wx' });
 try {
  await store.run('Finishing the restore', 'pnpm', ['exec', 'wrangler', 'd1', 'execute', 'foundation', '--local', '--persist-to', '.wrangler/state', '--config', 'wrangler.jsonc', '--yes', '--file', file],
   { cwd: root, signal, env: { ...process.env, RER_LOCAL_OPERATION: operationToken, WRANGLER_SEND_METRICS: 'false', CLOUDFLARE_CF_FETCH_ENABLED: 'false' } });
 } catch (error) {
  if (signal?.aborted) throw error;
  throw new RerError('transfer_failed', `The archive is restored, but the restore was not finished: ${journal ? 'what was stopped, revoked or erased since the backup is back, and ' : ''}messages that were already sent could be sent again. Do not start this installation. Import the archive again into a fresh checkout.`, 1);
 } finally { await rm(file, { force: true }); }
 store.report(`The backup was made on ${made}; what was recorded after that is not in it.`);
 const kept = Object.entries(ended).map(([table, count]) => `${table} ${count}`).join(', ');
 if (journal) store.report(kept ? `Stopped, revoked or erased since the backup, and kept so: ${kept}.` : 'No subscription, key, connection, access or address had been ended since the backup.');
 if (changed.length) store.report(`Settings were changed since the backup and are again as they were then, for ${changed.join(', ')}: look at consent, the public stats page and retention before anyone relies on them.`);
 return ended;
}
