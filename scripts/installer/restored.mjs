import { randomUUID } from 'node:crypto';
import { readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { RerError } from '@runeditrun/rer/errors';
import { readArchive } from '@runeditrun/rer/modules/portability';
import { fileRecords } from '@runeditrun/rer/modules/portability/files';

// What somebody ended after the older backup was made stays ended: who is written to, who is told, who may look.
// The value names each table's key. A row that the later archive no longer has was taken away in between.
const ENDED = {
 vane_report_subscriptions: 'id', vane_report_sends: 'id', vane_chat_schedules: 'id', vane_chat_connections: 'id', vane_webhooks: 'id',
 vane_push_subscriptions: 'id', vane_share_links: 'id', vane_api_keys: 'id', vane_exports: 'site_id', vane_mail_stops: 'email', vane_alerts: 'id',
 // Outside services that were disconnected, and what was switched off for a site or a page.
 vane_search_connections: 'site_id', vane_bing_connections: 'site_id', vane_ga4_connections: 'site_id', vane_ask_sites: 'site_id', vane_heat_pages: 'site_id,path',
 // Making a new annotation secret ends the one before it.
 vane_annotation_hooks: 'site_id,secret_hash',
 rer_mail_event_states: 'provider,tenant_id,event_namespace,provider_message_id,recipient', rer_mail_event_receipts: 'provider,tenant_id,event_namespace,event_id',
};
// Rows that stay and say something else afterwards.
const CHANGED = ['vane_grants', 'vane_follow_policy', 'vane_sites', 'vane_proxy_connections', 'agent_door_agents', 'agent_door_state', 'bs_settings', 'vane_security_management', 'vane_scim_credentials'];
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
 * with a later archive of the same installation, everything that was stopped, revoked or erased since the backup. */
export async function restoredStatements(path, journal) {
 const older = await archive(path, journal ? [...Object.keys(ENDED), ...CHANGED, 'ik_jobs'] : []), statements = [], ended = {}, changed = [], undone = [], added = [];
 statements.push(`INSERT INTO vane_restore(id,digest,restored_by,at) VALUES(${text(`unsettled:${Date.parse(older.manifest.exportedAt)}:${randomUUID()}`)},${text(older.contentHash)},'rer import',${Date.now()})`);
 if (journal) {
  const later = await archive(journal, [...Object.keys(ENDED), ...CHANGED, 'oa_operators', 'vane_audit']);
  for (const [table, key] of Object.entries(ENDED)) {
   const kept = new Set(later.rows[table].map(row => keyOf(row, key))), gone = older.rows[table].map(row => keyOf(row, key)).filter(id => !kept.has(id));
   if (gone.length) ended[table] = gone.length;
   for (let at = 0; at < gone.length; at += 200) statements.push(`DELETE FROM ${table} WHERE (${key}) IN (VALUES ${gone.slice(at, at + 200).join(',')})`);
  }
  // Access that was taken away since stays away. Somebody removed keeps an empty grant (remove in src/vane/team.ts); before
  // 0.1.53 they kept none. Here they get the empty one: without a grant a later invitation or reactivation would open
  // every site. An active person without a grant was not removed: they became the owner.
  const access = new Map(later.rows.vane_grants.map(row => [row.operator_id, row]));
  const active = new Set(later.rows.oa_operators.filter(row => row.status === 'active').map(row => row.id));
  for (const was of older.rows.vane_grants) {
   const now = access.get(was.operator_id) ?? (active.has(was.operator_id) ? was : { role: 'viewer', site_ids: '[]' });
   if (!narrower(now, was)) continue;
   ended.vane_grants = (ended.vane_grants ?? 0) + 1;
   statements.push(`UPDATE vane_grants SET role=${text(now.role)},site_ids=${literal(now.site_ids)} WHERE operator_id=${text(was.operator_id)}`);
  }
  // Follow-up reminders that were switched off since.
  const off = new Set(older.rows.vane_follow_policy.filter(row => row.ended).map(row => row.site_id)), known = new Set(older.rows.vane_sites.map(row => row.id));
  for (const row of later.rows.vane_follow_policy) if (row.ended && known.has(row.site_id) && !off.has(row.site_id)) {
   ended.vane_follow_policy = (ended.vane_follow_policy ?? 0) + 1;
   statements.push(`INSERT OR REPLACE INTO vane_follow_policy(${Object.keys(row).join(',')}) VALUES(${Object.values(row).map(literal).join(',')})`);
  }
  // A proxy connection that was revoked, or whose server credential was replaced: the older credential opens nothing.
  const proxies = new Map(older.rows.vane_proxy_connections.filter(row => row.revoked_at === null).map(row => [row.id, row]));
  for (const row of later.rows.vane_proxy_connections) if (proxies.has(row.id) && (row.revoked_at !== null || row.credential_hash !== proxies.get(row.id).credential_hash)) {
   ended.vane_proxy_connections = (ended.vane_proxy_connections ?? 0) + 1;
   statements.push(`UPDATE vane_proxy_connections SET credential_hash=${literal(row.credential_hash)},rotated_at=${literal(row.rotated_at)},revoked_at=${literal(row.revoked_at)} WHERE id=${text(row.id)}`);
  }
  // An agent that was withdrawn since stays withdrawn, also one that the backup does not know yet: without its row the
  // next call would register it as new.
  const withdrawn = new Set(older.rows.agent_door_agents.filter(row => row.revoked).map(row => row.id));
  for (const row of later.rows.agent_door_agents) if (row.revoked && !withdrawn.has(row.id)) {
   ended.agent_door_agents = (ended.agent_door_agents ?? 0) + 1;
   statements.push(`INSERT OR REPLACE INTO agent_door_agents(${Object.keys(row).join(',')}) VALUES(${Object.values(row).map(literal).join(',')})`);
  }
  // Agents that were all paused here, a Business connection that was stopped, and what an agent may no longer change.
  if (later.rows.agent_door_state[0]?.local_paused && !older.rows.agent_door_state[0]?.local_paused) {
   ended.agent_door_state = 1;
   statements.push('INSERT INTO agent_door_state(id,local_paused) VALUES(1,1) ON CONFLICT(id) DO UPDATE SET local_paused=1');
  }
  if (later.rows.bs_settings[0]?.stopped && older.rows.bs_settings[0]?.stopped === 0) {
   ended.bs_settings = 1;
   statements.push('UPDATE bs_settings SET stopped=1');
  }
  const managing = new Set(later.rows.vane_security_management.filter(row => row.active).map(row => row.revision));
  for (const row of older.rows.vane_security_management) if (row.active && !managing.has(row.revision)) {
   ended.vane_security_management = (ended.vane_security_management ?? 0) + 1;
   statements.push(`UPDATE vane_security_management SET active=0 WHERE agent=${text(row.agent)}`);
  }
  // The credential with which an identity provider manages the team: revoked, or replaced by a new one.
  const directory = new Set(later.rows.vane_scim_credentials.filter(row => row.revoked_at === null).map(row => row.token_hash));
  for (const row of older.rows.vane_scim_credentials) if (row.revoked_at === null && !directory.has(row.token_hash)) {
   ended.vane_scim_credentials = (ended.vane_scim_credentials ?? 0) + 1;
   statements.push(`UPDATE vane_scim_credentials SET revoked_at=${Date.parse(later.manifest.exportedAt)} WHERE issuer=${text(row.issuer)}`);
  }
  // Settings are the site's own record and go back with it, so the owner is told whose were changed since.
  const settings = new Map(later.rows.vane_sites.map(row => [row.id, row.config_json]));
  changed.push(...older.rows.vane_sites.filter(row => settings.has(row.id) && settings.get(row.id) !== row.config_json).map(row => row.name));
  // Figures are the backup's own as well: an import that was undone since is back, and a site that was added since is not there.
  const names = new Map(older.rows.vane_sites.map(row => [row.id, row.name])), imports = new Set(older.rows.ik_jobs.filter(row => row.state !== 'undone').map(row => row.id));
  undone.push(...new Set(later.rows.vane_audit.filter(row => row.action === 'import.undo' && imports.has(row.detail?.match(/^job ([\w-]+)/)?.[1])).map(row => names.get(row.subject)).filter(Boolean)));
  added.push(...later.rows.vane_sites.filter(row => !names.has(row.id)).map(row => row.name));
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
 return { statements, ended, changed, undone, added, made: older.manifest.exportedAt };
}

/** Read before anything is imported: with the two archives swapped, everything made between them would be taken for ended. */
export async function refuseEarlierJournal(path, journal) {
 const madeAt = async file => { for await (const record of fileRecords(file, readArchive)) if (record.kind === 'manifest') return Date.parse(record.exportedAt); };
 if (await madeAt(journal) < await madeAt(path)) throw new RerError('safety_refusal', 'The archive given with --journal was made before the one given with --input, so nothing was imported. --input takes the backup to restore, --journal the later export.', 4);
}

/** A restore that was cut off after its archive went in and before the statements above ran holds everybody who left since,
 * and nothing says so. Returns that import's receipt, so that the same command finishes it, unless somebody has signed in
 * there or the later export belongs to a stricter restore. `all` answers a statement with its rows. */
export async function unfinishedRestore(path, journal, all) {
 if (!(await all("SELECT 1 FROM sqlite_master WHERE name='rer_portability_jobs'")).length) return undefined;
 const { contentHash } = await archive(path, []);
 const [job] = await all(`SELECT metadata FROM rer_portability_jobs WHERE kind='import' AND phase='complete' AND json_extract(metadata,'$.contentHash')=${text(contentHash)}
  AND EXISTS(SELECT 1 FROM rer_portability_parts) AND NOT EXISTS(SELECT 1 FROM oa_sessions) AND NOT EXISTS(SELECT 1 FROM vane_restore WHERE digest=${text(contentHash)})`);
 if (!job) return undefined;
 const { manifest, heldStaff } = JSON.parse(job.metadata), later = journal && (await archive(journal, [])).manifest;
 if (later && (later.sourceIdentity !== manifest.sourceIdentity || later.epoch !== manifest.epoch)) return undefined;
 return { tables: manifest.tables.map(({ name, count }) => ({ name, count })), heldStaff };
}

/** The same for a local installation, whose database is a file that nothing else has open during an import. */
export async function unfinishedLocalRestore({ root, path, journal, store }) {
 const state = join(root, '.wrangler/state'), files = (await readdir(state, { recursive: true }).catch(() => [])).filter(name => name.includes('d1/') && name.endsWith('.sqlite') && !name.endsWith('metadata.sqlite'));
 if (files.length !== 1) return undefined;
 const { DatabaseSync } = await import('node:sqlite'), db = new DatabaseSync(join(state, files[0]));
 try {
  const receipt = await unfinishedRestore(path, journal, async sql => db.prepare(sql).all());
  if (!receipt) return undefined;
  // What the interrupted attempt was about to run, with the addresses that were erased.
  for (const name of await readdir(join(root, '.wrangler'))) if (/^vane-restored-\d+\.sql$/.test(name)) await rm(join(root, '.wrangler', name));
  store.report('This archive went in before, and the restore was cut off after that. Finishing it now.');
  return { target: 'local', input: relative(root, path), ...receipt };
 } finally { db.close(); }
}

/** Local restores: the import above has completed and released its storage. */
export async function finishLocalRestore({ root, path, journal, store, signal, operationToken }) {
 const { statements, ended, changed, undone, added, made } = await restoredStatements(path, journal), file = join(root, '.wrangler', `vane-restored-${process.pid}.sql`);
 await writeFile(file, statements.join(';\n') + ';\n', { mode: 0o600, flag: 'wx' });
 try {
  await store.run('Finishing the restore', 'pnpm', ['exec', 'wrangler', 'd1', 'execute', 'foundation', '--local', '--persist-to', '.wrangler/state', '--config', 'wrangler.jsonc', '--yes', '--file', file],
   { cwd: root, signal, env: { ...process.env, RER_LOCAL_OPERATION: operationToken, WRANGLER_SEND_METRICS: 'false', CLOUDFLARE_CF_FETCH_ENABLED: 'false' } });
 } catch (error) {
  if (signal?.aborted) throw error;
  throw new RerError('transfer_failed', `The archive is restored, but the restore was not finished: ${journal ? 'what was stopped, revoked or erased since the backup is back, and ' : ''}messages that were already sent could be sent again. Do not start this installation. Run the same import again: it finishes the restore.`, 1);
 } finally { await rm(file, { force: true }); }
 store.report(`The backup was made on ${made}; what was recorded after that is not in it.`);
 const kept = Object.entries(ended).map(([table, count]) => `${table} ${count}`).join(', ');
 if (journal) store.report(kept ? `Stopped, revoked or erased since the backup, and kept so: ${kept}.` : 'No subscription, key, connection, access or address had been ended since the backup.');
 if (changed.length) store.report(`Settings were changed since the backup and are again as they were then, for ${changed.join(', ')}: look at consent, the public stats page and retention before anyone relies on them.`);
 if (undone.length) store.report(`An import of older figures was undone since the backup and is back in the figures of ${undone.join(', ')}: undo it again under Data history.`);
 if (added.length) store.report(`Added since the backup, and not restored: ${added.join(', ')}. Where the old installation still opens, download the site there under Data history and transfer it in here; else add it again.`);
 // Setup makes a new secret when it finds none, and says nothing.
 if (!/^SESSION_SECRET=./m.test(await readFile(join(root, '.dev.vars'), 'utf8').catch(() => ''))) store.report('Before setup, put the SESSION_SECRET of the backup back into .dev.vars here (a local backup has the whole file, a hosted one the line in production.secrets.env). Setup makes a new one without it, and every stored connection then stays locked.');
 return ended;
}
