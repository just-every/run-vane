import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { readArchive } from '@runeditrun/rer/modules/portability';
import { fileRecords } from '@runeditrun/rer/modules/portability/files';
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
async function read(path) {
 const tables = new Map();
 for await (const record of fileRecords(path, readArchive)) {
  if (record.kind === 'manifest') for (const { name } of record.tables) tables.set(name, new Map());
  if (record.kind === 'part') for (const item of record.items) if (item.kind === 'row') {
   const row = createHash('sha256').update(JSON.stringify(Object.entries(item.row).sort(([a], [b]) => a < b ? -1 : 1))).digest('base64'), seen = tables.get(item.table);
   seen.set(row, (seen.get(row) ?? 0) + 1);
   // Authenticators can come from the later export, so they are tried as the restored copy holds them.
   if (settings && path === (item.table === 'vane_totp_credentials' ? after : before)) await check(item.table, item.row);
  }
 }
 return tables;
}
const [left, right] = [await read(before), await read(after)], only = (a, b) => [...a ?? []].reduce((sum, [row, count]) => sum + Math.max(0, count - (b?.get(row) ?? 0)), 0);
// How many rows of each table this restore ended or changed, by the backup alone or by the later export; more than that is a
// difference to look at.
const { statements, ended } = await restoredStatements(before, journal), kept = { ...ended };
for (const statement of statements) { const table = statement.match(/^UPDATE (\w+)/)?.[1]; if (table && !Object.hasOwn(ended, table)) kept[table] = (kept[table] ?? 0) + 1; }
// The door lists a request anew for the Business once it is answered.
if (kept.agent_door_approvals) kept.agent_door_relay = kept.agent_door_approvals;
let rows = 0, same = 0, unexpected = 0;
for (const name of [...new Set([...left.keys(), ...right.keys()])].sort()) {
 const missing = only(left.get(name), right.get(name)), added = only(right.get(name), left.get(name));
 rows += only(left.get(name), new Map());
 if (!missing && !added) { same++; continue; }
 const why = EXPECTED[name] ?? (Math.max(missing, added) <= (kept[name] ?? 0) ? journal ? 'ended since, and kept so from the later export' : 'people whose access had already ended keep no sites and no place with a client' : undefined);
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
