import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { canonicalJson, readArchive } from '@runeditrun/rer/modules/portability';
import { fileRecords } from '@runeditrun/rer/modules/portability/files';
import { installationPolicy } from './portability-policy.mjs';
import { restoredStatements } from './restored.mjs';

// Proof that a backup restores: export the restored copy and compare it with the backup, row by row, in every table.
// With the backup's settings file it also tries whether that SESSION_SECRET opens the stored connections.
// After a restore with --journal, give the same later export here: what it kept ended is then told apart from what is missing.
// node scripts/installer/compare-archives.mjs BACKUP.rer RESTORED.rer [.dev.vars] [--journal LATER.rer]  (names and counts only; never a row's content or a secret)
const args = process.argv.slice(2), at = args.indexOf('--journal'), journal = at < 0 ? undefined : args.splice(at, 2)[1];
const [before, after, settings] = args;
if (!before || !after || at >= 0 && !journal) { console.error('Usage: node scripts/installer/compare-archives.mjs BACKUP.rer RESTORED.rer [.dev.vars] [--journal LATER.rer]'); process.exit(2); }
const secret = settings && readFileSync(settings, 'utf8').match(/^SESSION_SECRET=(["']?)(.*?)\1\s*$/m)?.[2];

// What every restore changes on purpose.
const EXPECTED = {
 oa_operators: 'team members wait for a new invitation',
 oa_invitation_cancellations: 'team members wait for a new invitation',
 oa_auth_settings: 'sign-in through an identity provider is off until the owner turns it on again',
 oa_identity_providers: 'the identity provider is linked again by the owner',
 rer_dependency_link: 'the company’s connection is linked again by the owner',
 vane_restore: 'the restore itself',
 vane_scim_users: 'team members wait for a new invitation',
 vane_security_management: 'an agent’s delegation ends while its sponsor waits for a new invitation',
};
// Which secret each stored credential was sealed for and with (src/vane/sealed.ts); a new table is named as not checked.
const SEALED = {
 vane_bing_connections: ['Bing', 'vane-bing-api-key-v1', row => `${row.site_id}:${row.id}`],
 vane_chat_connections: ['Slack and Teams', 'vane-chat-v1', row => row.id],
 vane_exports: ['the scheduled export', 'vane-warehouse-key-v1', row => row.site_id],
 vane_ga4_connections: ['Google Analytics', 'vane-ga4-tokens-v1', row => `${row.site_id}:${row.generation}`],
 vane_github_keys: ['GitHub releases', 'vane-github-key-v1', row => row.site_id],
 vane_push_keys: ['browser alerts', 'vane-vapid', row => row.public_key],
 vane_totp_credentials: ['authenticator sign-in', 'vane-totp-credential-v1', row => row.operator_id],
 vane_search_connections: ['Search Console', 'vane-search-console-tokens-v1', row => `${row.site_id}:${row.generation}`],
 vane_webhooks: ['webhooks', 'vane-webhook-secret-v1', row => row.id],
};
const connections = new Map();
async function check(table, row) {
 const column = Object.keys(row).find(name => /^sealed_(key|secret|token|tokens|private)$|^secret_sealed$/.test(name)), known = SEALED[table];
 if (!column || row[column] === null) return;
 const name = known?.[0] ?? table, count = connections.get(name) ?? { opened: 0, locked: 0, unchecked: 0 };
 count[!known ? 'unchecked' : secret && await opens(secret, known[1], known[2](row), row[column]) ? 'opened' : 'locked']++;
 connections.set(name, count);
}
async function opens(secret, purpose, bound, sealed) {
 const utf8 = new TextEncoder(), [iv, data] = String(sealed).split('.').map(part => Buffer.from(part, 'base64'));
 try {
  const key = await crypto.subtle.importKey('raw', await crypto.subtle.digest('SHA-256', utf8.encode(`${purpose}\0${secret}`)), 'AES-GCM', false, ['decrypt']);
  await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: utf8.encode(bound) }, key, data);
  return true;
 } catch { return false; }
}
// 0140 adds exactly these two nullable TEXT columns, without defaults. An earlier backup
// restores with NULL there. Never drop a value, a pre-existing NULL or an unknown column.
function additions(before, after) {
 const migration = '0140_vane_gap_notes.sql', added = new Map();
 if (!before?.migrations?.length || before.sourceIdentity !== after.sourceIdentity ||
     before.migrations.includes(migration) || !after.migrations?.includes(migration) ||
     !before.migrations.every(name => after.migrations.includes(name))) return added;
 for (const [name, column] of [['vane_alerts', 'silent_json'], ['vane_tracking_outages', 'note']]) {
  const old = before.tables.find(table => table.name === name), current = after.tables.find(table => table.name === name);
  if (!old || !current || old.columns.some(c => c.name === column)) continue;
  const columns = [...old.columns, { name: column, type: 'TEXT', notnull: 0, pk: 0 }];
  if (canonicalJson(current.columns) === canonicalJson(columns)) added.set(name, column);
 }
 return added;
}
function count(rows, row, amount = 1) {
 const hash = createHash('sha256').update(canonicalJson(row)).digest('base64');
 rows.set(hash, (rows.get(hash) ?? 0) + amount);
}
const relay = new Map();
let lastSequence = 0;
async function read(path, backup) {
 const tables = new Map(), defaults = new Map();
 let manifest, added;
 for await (const record of fileRecords(path, readArchive)) {
  if (record.kind === 'manifest') {
   if (record.product !== installationPolicy.product) throw Error('Expected a Vane installation archive.');
   if (journal && backup && record.sourceIdentity !== backup.sourceIdentity) throw Error('The restored copy belongs to another installation.');
   manifest = record;
   added = additions(backup, manifest);
   for (const { name } of record.tables) tables.set(name, new Map());
  }
  if (record.kind === 'part') for (const item of record.items) if (item.kind === 'row') {
   if (journal && !backup && item.table === 'agent_door_relay') {
    relay.set(item.row.decision_id, item.row);
    lastSequence = Math.max(lastSequence, item.row.sequence);
   }
   const column = added.get(item.table);
   if (column && item.row[column] === null) {
    const { [column]: unused, ...original } = item.row;
    count(tables.get(item.table), original);
    defaults.set(item.table, (defaults.get(item.table) ?? 0) + 1);
   } else count(tables.get(item.table), item.row);
   // Authenticators can come from the later export, so they are tried as the restored copy holds them.
   if (settings && path === (item.table === 'vane_totp_credentials' ? after : before)) await check(item.table, item.row);
  }
 }
 for (const [name, n] of defaults) console.log(`${name}: ${n} rows with NULL in ${added.get(name)}, added by migration 0140.`);
 return { manifest, tables };
}
const { manifest, tables: left } = await read(before), { tables: right } = await read(after, manifest);
function only(a, b) {
 let total = 0;
 for (const [row, count] of a ?? []) total += Math.max(0, count - (b?.get(row) ?? 0));
 return total;
}
// For exact replacements the whole table must match, including all unchanged rows. Even zero
// differences from the backup would be wrong if a pending request should have become a refusal.
const projected = new Map();
function expect(table, from, to) {
 if (!projected.has(table)) projected.set(table, new Map(left.get(table)));
 if (from) count(projected.get(table), from, -1);
 if (to) count(projected.get(table), to);
 // 0119 lists the answered decision anew, for the same Business, in update order.
 if (table === 'agent_door_approvals' && to && from.state !== to.state) {
  const listed = relay.get(JSON.parse(to.saved).decision_id);
  if (listed) expect('agent_door_relay', listed, { ...listed, sequence: ++lastSequence });
 }
 // An execution inherits the original decision's Business through the audit insert trigger.
 if (table === 'agent_door_audit' && !from && to) {
  const row = JSON.parse(to.row), listed = relay.get(row.decision_id);
  if (listed && row.door === 'mcp' && row.consent != null) {
   expect('agent_door_relay', undefined, { ...listed, decision_id: to.id, sequence: ++lastSequence });
  }
 }
}
// For the remaining tables keep the existing limits on how many rows the restore changes.
const { statements, ended } = await restoredStatements(before, journal, expect).catch(error => {
 if (error.exitCode !== 4) throw error;
 console.error(error.message);
 process.exit(1);
});
const kept = { ...ended };
for (const statement of statements) { const table = statement.match(/^UPDATE (\w+)/)?.[1]; if (table && !Object.hasOwn(ended, table)) kept[table] = (kept[table] ?? 0) + 1; }
const rows = manifest.tables.reduce((sum, table) => sum + table.count, 0);
let same = 0, unexpected = 0;
for (const name of [...new Set([...left.keys(), ...right.keys(), ...projected.keys()])].sort()) {
 const expected = projected.get(name), restored = right.get(name);
 if (expected) {
  const missing = only(expected, restored), extra = only(restored, expected);
  if (missing || extra) {
   unexpected++;
   console.log(`${name}: ${missing} expected rows missing, ${extra} unexpected rows in the restored copy.`);
   continue;
  }
 }
 const missing = only(left.get(name), restored), added = only(restored, left.get(name));
 if (!missing && !added) { same++; continue; }
 let why = Object.hasOwn(EXPECTED, name) ? EXPECTED[name] : undefined;
 if (!why && (expected || Math.max(missing, added) <= (kept[name] ?? 0))) {
  why = journal ? 'ended since, and kept so from the later export' : 'people whose access had already ended keep no sites and no place with a client';
 }
 if (!why) unexpected++;
 console.log(`${name}: ${missing} rows only in the backup, ${added} only in the restored copy${why ? ` (expected: ${why})` : ''}`);
}
console.log(`${rows} rows in the backup; ${same} tables are identical, ${unexpected} differ unexpectedly.`);
if (left.get('vane_sites')?.size && !right.get('vane_sites')?.size) console.log('The restored copy holds no site: the import into it did not finish. Run rer import again, then export and compare.');
let locked = 0;
if (!settings) console.log('Not tried: whether the kept SESSION_SECRET opens the stored connections. Name the settings file of the backup after the two archives to try it.');
if (settings) {
 if (!secret) console.log('The settings file holds no SESSION_SECRET.');
 if (!connections.size) console.log('The backup holds no stored connection, so the SESSION_SECRET could not be tried.');
 for (const [name, count] of connections) {
  locked += count.locked;
  console.log(`${name}: ${count.unchecked ? `${count.unchecked} stored, not checked` : `the SESSION_SECRET opens ${count.opened} of ${count.opened + count.locked}`}`);
 }
}
process.exitCode = unexpected || locked || settings && !secret ? 1 : 0;
