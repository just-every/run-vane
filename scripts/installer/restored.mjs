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
 vane_push_subscriptions: 'id', vane_share_links: 'id', vane_api_keys: 'id', vane_exports: 'site_id', vane_grants: 'operator_id', vane_mail_stops: 'email',
 rer_mail_event_states: 'provider,tenant_id,event_namespace,provider_message_id,recipient', rer_mail_event_receipts: 'provider,tenant_id,event_namespace,event_id',
};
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
 * with a later archive of the same installation, everything that was stopped, revoked or erased since the backup. */
export async function restoredStatements(path, journal) {
 const older = await archive(path, journal ? Object.keys(ENDED) : []), statements = [], ended = {};
 statements.push(`INSERT INTO vane_restore(id,digest,restored_by,at) VALUES(${text(`unsettled:${Date.parse(older.manifest.exportedAt)}:${randomUUID()}`)},${text(older.contentHash)},'rer import',${Date.now()})`);
 if (journal) {
  const later = await archive(journal, [...Object.keys(ENDED), 'vane_audit']);
  for (const [table, key] of Object.entries(ENDED)) {
   const kept = new Set(later.rows[table].map(row => keyOf(row, key))), gone = older.rows[table].map(row => keyOf(row, key)).filter(id => !kept.has(id));
   if (gone.length) ended[table] = gone.length;
   for (let at = 0; at < gone.length; at += 200) statements.push(`DELETE FROM ${table} WHERE (${key}) IN (VALUES ${gone.slice(at, at + 200).join(',')})`);
  }
  const usable = new Set(older.rows.vane_api_keys.filter(row => row.revoked_at === null).map(row => row.id));
  for (const row of later.rows.vane_api_keys) if (row.revoked_at !== null && usable.has(row.id)) {
   ended.vane_api_keys = (ended.vane_api_keys ?? 0) + 1;
   statements.push(`UPDATE vane_api_keys SET revoked_at=${literal(row.revoked_at)} WHERE id=${text(row.id)}`);
  }
  if (later.rows.vane_mail_stops.length) ended.vane_mail_stops = (ended.vane_mail_stops ?? 0) + later.rows.vane_mail_stops.length;
  for (const row of later.rows.vane_mail_stops) statements.push(`INSERT OR REPLACE INTO vane_mail_stops(email,status,occurred_at,created_at) VALUES(${[row.email, row.status, row.occurred_at, row.created_at].map(literal).join(',')})`);
  // An erased address (eraseAddress in src/vane/email-reports.ts) leaves its audit entries behind without it.
  for (const row of later.rows.vane_audit) if (row.detail?.includes('[erased address]')) statements.push(`UPDATE vane_audit SET detail=${text(row.detail)} WHERE id=${text(row.id)}`);
 }
 // The finished import leaves the whole archive staged in the database, with everybody who was erased since.
 statements.push('DELETE FROM rer_portability_segments', 'DELETE FROM rer_portability_parts');
 return { statements, ended, made: older.manifest.exportedAt };
}

/** Local restores: the import above has completed and released its storage. */
export async function finishLocalRestore({ root, path, journal, store, signal, operationToken }) {
 const { statements, ended, made } = await restoredStatements(path, journal), file = join(root, '.wrangler', `vane-restored-${process.pid}.sql`);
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
 if (journal) store.report(kept ? `Stopped, revoked or erased since the backup, and kept so: ${kept}.` : 'Nothing had been stopped, revoked or erased since the backup.');
 return ended;
}
