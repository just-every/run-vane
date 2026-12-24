import { RerError } from '@runeditrun/rer/errors';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { parseJsonc } from '@runeditrun/rer/jsonc';
import { createPortability, readArchive, PortabilityError } from '@runeditrun/rer/modules/portability';
import { fileRecords, importArchive } from '@runeditrun/rer/modules/portability/files';
import { migrationReplay } from '@runeditrun/rer/modules/portability/migration-history';
import { appliedMigrations, platformMigrationDeclaration } from '@runeditrun/rer/portability-migrations';
import { portabilityPlan, ensurePortabilitySchema } from '@runeditrun/rer/internal/modules/container/portability-schema.mjs';
import { ASK_OWNER, restoredStatements, unfinishedRestore } from './restored.mjs';
import { installationPolicy } from './portability-policy.mjs';

function refuse(message) { throw new RerError('safety_refusal', message, 4); }

// `rer deploy` claims the owner itself, so a fresh deployment already holds that owner and the entry of the claim.
// Where nobody has done anything since, the archive's own owner takes that place, in the same transaction as every
// other row. Every table that is not named here must still be empty, or hold the installer's untouched first site.
export async function freshDeploymentPolicy(db) {
 const owners = (await db.prepare('SELECT id,role FROM oa_operators LIMIT 2').all()).results;
 if (owners.length !== 1 || owners[0].role !== 'owner') return installationPolicy;
 const used = await db.prepare("SELECT EXISTS(SELECT 1 FROM vane_audit WHERE actor<>'installer' AND (action<>'sign-in' OR actor<>?)) AS used").bind(owners[0].id).first();
 if (used.used) return installationPolicy;
 await db.prepare('DELETE FROM oa_sessions WHERE operator_id=?').bind(owners[0].id).run();
 return { ...installationPolicy, replaceableTables: ['oa_operators', 'oa_bootstrap', 'oa_auth_settings', 'vane_audit'] };
}

// This is a command operated with the destination owner's Cloudflare credential.
// No remotely reachable restore endpoint or application sign-in bypass is added.
export async function remoteImport({ root, path, journal, platform, legacyRecovery, store }) {
 if (journal || legacyRecovery || (platform && platform !== 'workers')) refuse('Hosted restore supports a complete v2 archive on Workers only.');
 const account = process.env.CLOUDFLARE_ACCOUNT_ID, database = process.env.VANE_REMOTE_DATABASE_ID;
 if (!/^[a-f0-9]{32}$/.test(account ?? '') || !/^[a-f0-9-]{36}$/.test(database ?? '') || !process.env.CLOUDFLARE_API_TOKEN) {
  refuse('Hosted restore needs the destination CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN and VANE_REMOTE_DATABASE_ID in its private environment.');
 }
 if (process.env.VANE_REMOTE_TRANSFER_PAUSED !== '1') refuse('Stop the destination Worker and scheduled writers, then explicitly set VANE_REMOTE_TRANSFER_PAUSED=1 for the restore.');
 // Verify integrity before opening a provider binding or creating bookkeeping.
 for await (const record of fileRecords(path, readArchive)) { void record; }
 const config = parseJsonc(await readFile(join(root, 'wrangler.jsonc'), 'utf8'));
 if (config.d1_databases?.length !== 1 || config.d1_databases[0].binding !== 'DB' || config.r2_buckets?.length || config.kv_namespaces?.length || config.durable_objects?.bindings?.length) {
  refuse('Hosted restore requires reviewed coverage of every declared resource; this adapter covers Vane’s single D1 binding only.');
 }
 const directory = join(root, '.wrangler');
 await mkdir(directory, { recursive: true });
 const configPath = join(directory, `vane-remote-import-${process.pid}.json`);
 await writeFile(configPath, JSON.stringify({ name: config.name, account_id: account,
  compatibility_date: config.compatibility_date, compatibility_flags: config.compatibility_flags,
  d1_databases: [{ binding: 'DB', database_name: 'foundation', database_id: database, remote: true }],
 }), { mode: 0o600, flag: 'wx' });
 let proxy, step = 'connecting to the database';
 try {
  // Loading Wrangler with proxy settings changes the process-wide fetch dispatcher.
  const { getPlatformProxy, unstable_splitSqlQuery } = await import('wrangler');
  proxy = await getPlatformProxy({ configPath, remoteBindings: true });
  const declaration = platformMigrationDeclaration();
  step = 'reading its applied migrations';
  const plan = await appliedMigrations(root, proxy.env.DB, 'DB', declaration, unstable_splitSqlQuery);
  const migrations = async () => migrationReplay(plan, installationPolicy, declaration);
  // Destination migrations must already be applied, without bootstrapping owner
  // data. The shared importer verifies the exact schema and refuses occupied data.
  await ensurePortabilitySchema(proxy.env.DB, await portabilityPlan(unstable_splitSqlQuery));
  const unfinished = await unfinishedRestore(path, undefined, async sql => (await proxy.env.DB.prepare(sql).all()).results);
  if (unfinished) store.report('This archive went in before, and the restore was cut off after that. Finishing it now.');
  step = 'writing the archive into it';
  const policy = unfinished ? installationPolicy : await freshDeploymentPolicy(proxy.env.DB);
  const service = await createPortability({ db: proxy.env.DB, policy, migrations });
  const receipt = unfinished ?? await importArchive(service, path, ['local runtime caches and logs'], undefined,
   progress => { if (progress.phase) store.report(`Hosted restore: ${progress.phase}`); });
  try {
   const { statements } = await restoredStatements(path);
   await proxy.env.DB.batch(statements.map(sql => proxy.env.DB.prepare(sql)));
  } catch {
   throw new RerError('transfer_failed', 'The archive is restored, but the restore was not finished: messages that were already sent could be sent again. Do not start this deployment. Run the same import again: it finishes the restore.', 1);
  }
  store.report(ASK_OWNER);
  return { ...receipt, target: 'remote', input: relative(root, path) };
 } catch (error) {
  if (error instanceof RerError) throw error;
  // Native provider errors may contain private input; report symbolic categories.
  if (error instanceof PortabilityError) refuse(`Hosted restore refused (${/^[\w:]+$/.test(error.code) ? error.code : error.code.split(':')[0]}). Keep the source and use an empty, migration-compatible destination.`);
  throw new RerError('transfer_failed', `Hosted restore failed while ${step}, before a completed receipt. Keep the source installation and inspect the destination with its owner credential.`, 1);
 } finally { await proxy?.dispose(); await rm(configPath, { force: true }); }
}
