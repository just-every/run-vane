import { createHash } from 'node:crypto';
import { readArchive } from '@runeditrun/rer/modules/portability';
import { fileRecords } from '@runeditrun/rer/modules/portability/files';

// Proof that a backup restores: export the restored copy and compare it with the backup, row by row, in every table.
// node scripts/installer/compare-archives.mjs BACKUP.rer RESTORED.rer  (names and counts only; never a row's content)
const [before, after] = process.argv.slice(2);
if (!before || !after) { console.error('Usage: node scripts/installer/compare-archives.mjs BACKUP.rer RESTORED.rer'); process.exit(2); }

// What every restore changes on purpose.
const EXPECTED = {
 oa_operators: 'team members wait for a new invitation',
 oa_invitation_cancellations: 'team members wait for a new invitation',
 oa_auth_settings: 'sign-in through an identity provider is off until the owner turns it on again',
 oa_identity_providers: 'the identity provider is linked again by the owner',
 rer_dependency_link: 'the company’s connection is linked again by the owner',
 vane_restore: 'the restore itself',
};
async function read(path) {
 const tables = new Map();
 for await (const record of fileRecords(path, readArchive)) {
  if (record.kind === 'manifest') for (const { name } of record.tables) tables.set(name, new Map());
  if (record.kind === 'part') for (const item of record.items) if (item.kind === 'row') {
   const row = createHash('sha256').update(JSON.stringify(Object.entries(item.row).sort(([a], [b]) => a < b ? -1 : 1))).digest('base64'), seen = tables.get(item.table);
   seen.set(row, (seen.get(row) ?? 0) + 1);
  }
 }
 return tables;
}
const [left, right] = [await read(before), await read(after)], only = (a, b) => [...a ?? []].reduce((sum, [row, count]) => sum + Math.max(0, count - (b?.get(row) ?? 0)), 0);
let rows = 0, same = 0, unexpected = 0;
for (const name of [...new Set([...left.keys(), ...right.keys()])].sort()) {
 const missing = only(left.get(name), right.get(name)), added = only(right.get(name), left.get(name));
 rows += only(left.get(name), new Map());
 if (!missing && !added) { same++; continue; }
 if (!EXPECTED[name]) unexpected++;
 console.log(`${name}: ${missing} rows only in the backup, ${added} only in the restored copy${EXPECTED[name] ? ` (expected: ${EXPECTED[name]})` : ''}`);
}
console.log(`${rows} rows in the backup; ${same} tables are identical, ${unexpected} differ unexpectedly.`);
process.exitCode = unexpected ? 1 : 0;
