import { createHash, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';
import { parseJsonc } from '@runeditrun/rer/jsonc';
import { createPortability } from '@runeditrun/rer/modules/portability';
import { exportArchive } from '@runeditrun/rer/modules/portability/files';
import { migrationReplay } from '@runeditrun/rer/modules/portability/migration-history';
import { appliedMigrations, platformMigrationDeclaration } from '@runeditrun/rer/portability-migrations';
import { portabilityPlan, ensurePortabilitySchema } from '@runeditrun/rer/internal/modules/container/portability-schema.mjs';
import { installationPolicy } from './portability-policy.mjs';

// `rer export --target remote` runs this. Cloudflare writes one consistent SQL copy of the hosted database; it is
// loaded into an empty local database here and leaves as an ordinary .rer archive, which `rer import` restores and
// checks like any other. One thing is written to the hosted installation, once: the identity its archives carry. Without
// it every copy would get another one, and `rer import --journal` would take two backups of it for two installations.
const root = process.cwd();
const { values } = parseArgs({ options: { remote: { type: 'boolean' }, environment: { type: 'string', default: 'production' }, out: { type: 'string' }, origin: { type: 'string' } } });
const fail = message => { console.error(message); process.exit(4); };
if (!values.out || !/^[a-z0-9-]+$/.test(values.environment)) fail('Provide --out FILE and a plain environment name.');

// Cloudflare's copy names triggers before the views they stand on, so it does not load as it is, here or with
// `wrangler d1 execute`. Tables and rows load first; what still misses something is tried again after the rest.
function load(copy, sql, split) {
 const next = /['"`;]|--|\/\*/g;
 let start = 0, schema = sql.length;
 for (let match; (match = next.exec(sql));) {
  const mark = match[0];
  if (mark !== ';') {
   const end = sql.indexOf(mark === '--' ? '\n' : mark === '/*' ? '*/' : mark, next.lastIndex);
   if (end < 0) break;
   next.lastIndex = end + (mark === '/*' ? 2 : 1);
   continue;
  }
  start = next.lastIndex;
  if (/^\s*CREATE\s+(TEMP\w*\s+)?(TRIGGER|VIEW)\b/i.test(sql.slice(start, start + 200))) { schema = start; break; }
 }
 copy.exec('BEGIN'); copy.exec(sql.slice(0, schema));
 let waiting = split(sql.slice(schema));
 while (waiting.length) {
  let failure;
  const missed = waiting.filter(statement => { try { copy.exec(statement); return false; } catch (error) { failure = error; return true; } });
  if (missed.length === waiting.length) throw failure;
  waiting = missed;
 }
 copy.exec('COMMIT');
}

const record = await readFile(join(root, '.rer/deploy', `${values.environment}.json`), 'utf8').then(JSON.parse, error => { if (error.code === 'ENOENT') return null; throw error; });
const databases = Object.entries(record?.owned?.d1 ?? {}).filter(([, entry]) => entry.status === 'created');
const account = process.env.CLOUDFLARE_ACCOUNT_ID || record?.accountId, id = process.env.VANE_REMOTE_DATABASE_ID || (databases.length === 1 ? databases[0][1].id : undefined);
if (!/^[a-f0-9]{32}$/.test(account ?? '') || !/^[a-f0-9-]{36}$/.test(id ?? '')) {
 fail(`This checkout has no record of the hosted database (.rer/deploy/${values.environment}.json). Run the export in the folder you deployed from, or set CLOUDFLARE_ACCOUNT_ID and VANE_REMOTE_DATABASE_ID.`);
}

const config = parseJsonc(await readFile(join(root, 'wrangler.jsonc'), 'utf8'));
await mkdir(join(root, '.wrangler'), { recursive: true });
const work = await mkdtemp(join(root, '.wrangler/vane-hosted-export-'));
await chmod(work, 0o700);
// Interrupted, it leaves no copy of the database behind.
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { rmSync(work, { recursive: true, force: true }); process.exit(130); });
let proxy;
try {
 const configPath = join(work, 'wrangler.json'), sql = join(work, 'hosted.sql'), state = join(work, 'state/v3');
 await writeFile(configPath, JSON.stringify({ name: config.name, account_id: account, compatibility_date: config.compatibility_date, compatibility_flags: config.compatibility_flags,
  d1_databases: [{ binding: 'DB', database_name: databases[0]?.[0] ?? 'foundation', database_id: id }] }), { mode: 0o600 });
 const hosted = (verb, ...args) => {
  const ran = spawnSync('pnpm', ['exec', 'wrangler', 'd1', verb, 'DB', '--remote', '--config', configPath, ...args],
   { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', env: { ...process.env, CLOUDFLARE_ACCOUNT_ID: account, WRANGLER_SEND_METRICS: 'false' } });
  // Wrangler prints a download link to the whole database: it never reaches this output or its kept log.
  if (ran.status !== 0) throw new Error(`Cloudflare did not hand over the hosted database, so there is no backup. CLOUDFLARE_API_TOKEN needs D1 edit permission for this account. Wrangler said: ${`${ran.stdout}${ran.stderr}`.replaceAll(/https?:\/\/\S+/g, '[link]').trim().slice(-1500)}`);
 };
 hosted('execute', '--yes', '--command', `INSERT OR IGNORE INTO rer_portability_state(id,source_identity) VALUES(1,'${randomUUID()}')`);
 console.log('Copying the hosted database. It answers no visits or pages while Cloudflare makes the copy, usually a few seconds.');
 hosted('export', '--skip-confirmation', '--output', sql);

 console.log('Building the archive from the copy.');
 const { getPlatformProxy, unstable_splitSqlQuery } = await import('wrangler');
 const open = () => getPlatformProxy({ configPath, persist: { path: state }, remoteBindings: false });
 proxy = await open(); await proxy.env.DB.prepare('SELECT 1').run(); await proxy.dispose(); proxy = undefined;
 const files = (await readdir(state, { recursive: true })).filter(name => name.startsWith('d1/') && name.endsWith('.sqlite') && !name.endsWith('metadata.sqlite'));
 if (files.length !== 1) throw new Error('The local copy could not be opened.');
 const copy = new DatabaseSync(join(state, files[0]), { enableForeignKeyConstraints: false });
 load(copy, await readFile(sql, 'utf8'), unstable_splitSqlQuery);
 // The sealed GitHub release key stays where it is, as in the history archive (src/vane/archive.ts).
 const githubKeys = copy.prepare('DELETE FROM vane_github_keys').run().changes; copy.close();
 await rm(sql);

 proxy = await open();
 const declaration = platformMigrationDeclaration();
 const migrations = async () => migrationReplay(await appliedMigrations(root, proxy.env.DB, 'DB', declaration, unstable_splitSqlQuery), installationPolicy, declaration);
 await ensurePortabilitySchema(proxy.env.DB, await portabilityPlan(unstable_splitSqlQuery));
 const service = await createPortability({ db: proxy.env.DB, policy: installationPolicy, migrations });
 const receipt = await exportArchive(service, resolve(root, values.out), ['Worker logs and caches']);
 const rows = receipt.tables.reduce((sum, table) => sum + table.count, 0);
 console.log(`Hosted backup complete: ${rows} rows in ${receipt.tables.length} tables. SHA-256 ${createHash('sha256').update(await readFile(resolve(root, values.out))).digest('hex')}`);
 if (githubKeys) console.log(`Not in it: the GitHub release key of ${githubKeys} site${githubKeys === 1 ? '' : 's'}. Create it again after a restore.`);
 // A first deployment that stopped before its health check has a Worker with a generated secret that was never saved here.
 const settings = `.rer/deploy/${values.environment}.secrets.env`, kept = /^SESSION_SECRET=./m.test(await readFile(join(root, settings), 'utf8').catch(() => ''));
 console.log(kept ? `Keep ${settings} with it: without its SESSION_SECRET the restored connections stay locked.`
  : `Not in it, and not in ${settings}: SESSION_SECRET. After a restore no stored connection opens without it. If you chose its value yourself, keep that with the backup. Otherwise nobody has it: run rer deploy --rotate-secret SESSION_SECRET, enter each connection again under Settings and make a new backup.`);
} catch (error) {
 console.error(error.message);
 process.exitCode = 1;
} finally { await proxy?.dispose(); await rm(work, { recursive: true, force: true }); }
