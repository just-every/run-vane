import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

const ACCOUNT = /^[a-f0-9]{32}$/, DATABASE = /^[a-f0-9-]{36}$/, folder = '.rer/deploy';
const where = 'The database id is `id` under `owned.d1` in the record of the deployment (.rer/deploy/NAME.json in the folder it was made from). Cloudflare shows it under D1 on the page of the database, and lists it with `wrangler d1 list`.';

// Every database a deployment from this folder made. A deployment made through a Business keeps its record under a
// name of the Business's own, so the file is found by what it holds.
async function recorded(root) {
 const names = await readdir(join(root, folder)).catch(error => { if (error.code === 'ENOENT') return []; throw error; });
 const found = [];
 for (const file of names.filter(name => name.endsWith('.json')).sort()) {
  let record;
  try { record = JSON.parse(await readFile(join(root, folder, file), 'utf8')); } catch { continue; } // Another file, or a broken one, is no record.
  for (const [database, entry] of Object.entries(record?.owned?.d1 ?? {})) if (entry?.status === 'created' && DATABASE.test(entry.id ?? '')) {
   found.push({ file, database, id: entry.id, account: record.accountId });
  }
 }
 return found;
}

/** The hosted database to copy. Throws a sentence that says what to do when it is not known for certain. */
export async function hostedDatabase(root, { CLOUDFLARE_ACCOUNT_ID, VANE_REMOTE_DATABASE_ID } = {}, environment = 'production') {
 // rer and a Business always say `production`, whatever the deployment is called. Any other word was chosen by a person.
 const records = (await recorded(root)).filter(record => environment === 'production' || record.file === `${environment}.json`), matching = VANE_REMOTE_DATABASE_ID ? records.filter(record => record.id === VANE_REMOTE_DATABASE_ID) : records;
 if (!VANE_REMOTE_DATABASE_ID && records.length > 1) {
  throw new Error(`This folder holds the records of ${records.length} hosted databases, so nothing was copied. Ask the owner which one to back up, set VANE_REMOTE_DATABASE_ID to its id and run the export again:\n${records.map(record => `  ${folder}/${record.file}: ${record.database}, id ${record.id}`).join('\n')}`);
 }
 const [record] = matching, account = CLOUDFLARE_ACCOUNT_ID || record?.account, id = VANE_REMOTE_DATABASE_ID || record?.id;
 if (!ACCOUNT.test(account ?? '') || !DATABASE.test(id ?? '')) {
  throw new Error(`This folder has no record of the hosted database: no file in ${folder} names one. Nothing was copied. Run the export in the folder you deployed from, or set CLOUDFLARE_ACCOUNT_ID and VANE_REMOTE_DATABASE_ID. ${where}`);
 }
 // A first deployment that stopped before its health check has a Worker with a generated secret that was never saved here.
 const secrets = record && `${folder}/${record.file.replace(/\.json$/, '.secrets.env')}`;
 const kept = secrets && /^SESSION_SECRET=./m.test(await readFile(join(root, secrets), 'utf8').catch(() => ''));
 return { account, id, name: record?.database ?? 'foundation', record: record && `${folder}/${record.file}`, secrets: kept ? secrets : undefined };
}

// Cloudflare's own codes for a token or connection that may not do this: 10000 and 10001 not authenticated,
// 9109 no right to the resource, 7403 no right to the account's D1.
const REFUSED = /\[code: (?:10000|10001|9109|7403)\]/;

/** Why there is no copy. Wrangler prints a download link to the whole database: it never reaches this text. */
export function copyFailure(output) {
 const said = output.replaceAll(/https?:\/\/\S+/g, '[link]').trim().slice(-1500);
 return REFUSED.test(output)
  ? `Cloudflare refused this token or connection the right to copy the hosted database, so there is no backup. Ask the owner for one that may export D1 databases of this account; the permission D1: Edit covers it. Wrangler said: ${said}`
  : `The hosted database was not copied, so there is no backup. The hosted Vane keeps its records. Read what Wrangler said and run the export again. If it fails the same way, check that the account and the database id belong together: ${where} Wrangler said: ${said || 'nothing'}`;
}
