import { randomUUID } from 'node:crypto';
import { readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { RerError } from '@runeditrun/rer/errors';
import { canonicalJson, readArchive, sha256 } from '@runeditrun/rer/modules/portability';
import { fileRecords } from '@runeditrun/rer/modules/portability/files';

// What somebody ended after the older backup was made stays ended: who is written to, who is told, who may look.
// The value names each table's key. A row that the later archive no longer has was taken away in between.
const ENDED = {
 vane_report_subscriptions: 'id', vane_report_sends: 'id', vane_chat_schedules: 'id', vane_chat_connections: 'id', vane_webhooks: 'id',
 vane_push_subscriptions: 'id', vane_share_links: 'id', vane_api_keys: 'id', vane_mail_stops: 'email', vane_alerts: 'id',
 // Daily files go to the latest place with the latest key, or nowhere.
 vane_exports: 'site_id,endpoint,bucket,prefix,access_key_id,sealed_secret',
 // An address domain that no longer lets its people in through the company's sign-in.
 oa_domain_rules: 'domain,provider_id',
 // The owner's lasting yes to an agent's sends. Taking one back marks its row (below).
 agent_door_standing_approvals: 'id',
 // Making a new secret or connection ends the one before it.
 vane_annotation_hooks: 'site_id,secret_hash', vane_github_keys: 'site_id,sealed_key', vane_scim_credentials: 'issuer,token_hash',
 vane_search_connections: 'site_id,generation', vane_ga4_connections: 'site_id,generation', vane_bing_connections: 'id',
 // What the owner had allowed for a site or page, and names in the team's own words.
 vane_ask_sites: 'site_id', vane_heat_pages: 'site_id,path', vane_annotations: 'id', vane_segments: 'id',
 // A site that left a client is no longer that client's to see.
 vane_agency_sites: 'site_id,client_id',
 rer_mail_event_states: 'provider,tenant_id,event_namespace,provider_message_id,recipient', rer_mail_event_receipts: 'provider,tenant_id,event_namespace,event_id',
};
// Rows that stay and say something else afterwards.
const CHANGED = ['vane_follow_policy', 'vane_sites', 'vane_proxy_connections', 'vane_security_management', 'vane_security_policy', 'vane_totp_credentials', 'vane_totp_recovery', 'vane_second_step_resets',
 'vane_proposals', 'vane_follow_items', 'vane_agent_dismissals', 'vane_agency_brands',
 'agent_door_agents', 'agent_door_state', 'agent_door_access_revocations', 'bs_settings'];
// What a site may collect, from whom, for how long and what it shows to everyone: the owner's latest word counts, whole.
// Goals, funnels, names and the other settings are the site's own record and go back with it.
const LIMITS = ['consent', 'consentRegions', 'consentAdapter', 'consentedVisitors', 'consentLifetimeMonths', 'declinedCounter', 'signalCounter', 'sampleRate',
 'retentionDays', 'retentionMonths', 'retainForever', 'paths', 'excludePaths', 'excludeIps', 'excludeCountries', 'rewrites', 'queryKeys', 'searchParam', 'propertyNames', 'propertySources',
 'origins', 'autoEvents', 'incumbentCompatibility', 'eventDefinitions', 'publicReports', 'publicIndexing'];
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
const insert = (table, row) => `INSERT INTO ${table}(${Object.keys(row).join(',')}) VALUES(${Object.values(row).map(literal).join(',')})`;
const upsert = (table, key, row, columns) => `${insert(table, row)} ON CONFLICT(${key}) DO UPDATE SET ${columns.map(name => `${name}=excluded.${name}`).join(',')}`;
const assign = (row, columns) => columns.map(name => `${name}=${literal(row[name])}`).join(',');
const byId = rows => new Map(rows.map(row => [row.id, row]));

// Rules that were tightened since, and questions that were settled.
function endedRules(older, later, ended) {
 const statements = [], end = (table, ...sql) => { ended[table] = (ended[table] ?? 0) + 1; statements.push(...sql); };
 const known = byId(older.vane_sites), people = byId(older.oa_operators);
 const sites = byId(later.vane_sites), limits = config => JSON.stringify(LIMITS.map(name => config[name] ?? null));
 for (const row of older.vane_sites) if (sites.has(row.id)) {
  const was = JSON.parse(row.config_json), now = JSON.parse(sites.get(row.id).config_json);
  if (limits(was) === limits(now)) continue;
  const config = Object.fromEntries([...Object.entries(was).filter(([name]) => !LIMITS.includes(name)), ...LIMITS.filter(name => now[name] !== undefined).map(name => [name, now[name]])]);
  if (config.origins) config.origins = config.origins.filter(origin => origin !== row.origin);
  end('vane_sites', `UPDATE vane_sites SET config_json=${text(JSON.stringify(config))} WHERE id=${text(row.id)}`);
 }
 // How people must sign in, with the authenticators and unused recovery codes that go with it. An authenticator is the only
 // way in once a second step is required, so it comes along with the requirement. One that was lost and reset since stays
 // gone, and that person still sets up a new one first.
 const [policy] = later.vane_security_policy;
 if (policy && canonicalJson(policy) !== canonicalJson(older.vane_security_policy[0] ?? null)) end('vane_security_policy', upsert('vane_security_policy', 'singleton', policy, ['require_sso', 'require_second']));
 const steps = ['vane_totp_credentials', 'vane_totp_recovery', 'vane_second_step_resets'], held = (rows, table) => new Set(rows[table].filter(row => people.has(row.operator_id)).map(canonicalJson));
 const missing = (a, b) => [...a].filter(row => !b.has(row)).length, differ = table => Math.max(missing(held(older, table), held(later, table)), missing(held(later, table), held(older, table)));
 if (steps.some(differ)) {
  for (const table of steps) if (differ(table)) ended[table] = differ(table);
  statements.push(...steps.toReversed().map(table => `DELETE FROM ${table}`), ...steps.flatMap(table => later[table].filter(row => people.has(row.operator_id)).map(row => insert(table, row))));
 }
 // The address somebody gave up does not open their account again.
 // It may be somebody else's now, so all of them are given up before the new ones are written.
 let moved = later.oa_operators.filter(({ id, email }) => people.has(id) && people.get(id).email !== email);
 for (let before; before !== moved.length;) {
  before = moved.length;
  const ids = new Set(moved.map(row => row.id)), taken = new Set(older.oa_operators.filter(row => !ids.has(row.id)).map(row => row.email));
  moved = moved.filter(row => !taken.has(row.email));
 }
 statements.push(...moved.map(({ id }) => `UPDATE oa_operators SET email=${text(`moving:${id}`)} WHERE id=${text(id)}`));
 for (const { id, email } of moved) end('oa_operators', `UPDATE oa_operators SET email=${text(email)} WHERE id=${text(id)}`);
 // A rejected proposal does not wait again. Preflight rules out reopening an approved site edit.
 const proposals = byId(later.vane_proposals);
 for (const { id, state } of older.vane_proposals) if (state === 'pending' && proposals.get(id)?.state === 'rejected') end('vane_proposals', `UPDATE vane_proposals SET ${assign(proposals.get(id), ['state', 'approved_by', 'approved_at'])} WHERE id=${text(id)}`);
 // A follow-up item that somebody took, handed on or resolved reminds nobody of it again.
 const items = byId(later.vane_follow_items), answer = ['state', 'responsible', 'next_action', 'outcome', 'resolved_by', 'resolved_at'];
 for (const row of older.vane_follow_items) if (row.state !== 'resolved' && items.has(row.id) && answer.some(name => items.get(row.id)[name] !== row[name])) end('vane_follow_items', `UPDATE vane_follow_items SET ${assign(items.get(row.id), answer)} WHERE id=${text(row.id)}`);
 const dismissed = row => JSON.stringify([row.site_id, row.type]), hidden = new Set(older.vane_agent_dismissals.map(dismissed));
 for (const row of later.vane_agent_dismissals) if (known.has(row.site_id) && !hidden.has(dismissed(row))) end('vane_agent_dismissals', insert('vane_agent_dismissals', row));
 // Shared links, reports and alerts show what their segment lets through.
 const segments = byId(later.vane_segments);
 for (const { id, filters_json: was } of older.vane_segments) if (segments.has(id) && segments.get(id).filters_json !== was) end('vane_segments', `UPDATE vane_segments SET ${assign(segments.get(id), ['filters_json'])} WHERE id=${text(id)}`);
 // A client's own address or look that was switched off.
 const brands = byId(later.vane_agency_brands);
 for (const row of older.vane_agency_brands) {
  const now = brands.get(row.id), off = row.enabled && !now?.enabled, left = row.custom_origin && now?.custom_origin !== row.custom_origin;
  if (off || left) end('vane_agency_brands', `UPDATE vane_agency_brands SET ${[...off ? ['enabled=0'] : [], ...left ? ['custom_origin=NULL'] : []].join(',')} WHERE id=${text(row.id)}`);
 }
 return statements;
}

// A call that can no longer run needs no arguments. The door drops them at its next cleanup (src/modules/agent-door/
// held-payload.ts), and they can be larger than one statement may be.
function withoutCall({ state, saved }) {
 if (!['rejected', 'refused', 'expired', 'uncertain'].includes(state)) return saved;
 const { args, reads, returned, ...rest } = JSON.parse(saved);
 return args === undefined && reads === undefined && returned === undefined ? saved : JSON.stringify(rest);
}

// Match the door's claim, including the separate claimKey of a keyed read.
const claim = ({ agent, key, decision_id, digest }) => JSON.stringify([agent, key, decision_id, digest]);
function savedClaim({ principal, key, claimKey, decision_id, digest }) {
 return claim({ agent: principal?.agent?.id, key: claimKey ?? key, decision_id, digest });
}

const WITHDRAWALS = new Set(['approval_authority_lost', 'sponsor_unavailable']);
function unverifiedAnswer() {
 throw new RerError('safety_refusal', 'The later export cannot confirm an answered request and its replay records. Use a complete later export with the original decision and replay deadline, or restore the later export alone without --journal.', 4);
}
function decision(value) {
 try {
  const parsed = JSON.parse(value);
  if (parsed && typeof parsed === 'object') return parsed;
 } catch {}
 unverifiedAnswer();
}

// A Business request can end through 0135 or a person's decision. Match the original
// hold before carrying its answer back. Never restart the replay window at recovery.
function replay(request, answer, held, later) {
 if (!['rejected', 'expired', 'refused', 'executed', 'uncertain'].includes(answer?.state)) return;
 const saved = decision(answer.saved), pending = decision(request.saved), id = savedClaim(saved);
 const withdrawn = answer.state === 'refused' && WITHDRAWALS.has(saved.withdrawn);
 if (!withdrawn && !pending.businessAuthority) return;
 if (!pending.businessAuthority || !pending.decision_id || !pending.principal?.agent?.id || !pending.digest ||
     savedClaim(pending) !== id || pending.result?.approval?.id !== request.id ||
     saved.expires_at !== pending.expires_at || saved.tool !== pending.tool || saved.principal.person?.id !== pending.principal.person?.id ||
     saved.result?.requestState !== pending.result.requestState || saved.result?.approval?.id !== request.id) unverifiedAnswer();
 const keyed = (pending.claimKey ?? pending.key) !== null, before = held.get(id), after = later.get(id);
 // The door answers rejections and expiries from the approval alone. No replay clock was started.
 if (answer.state === 'rejected' || answer.state === 'expired') {
  if (answer.result !== null || keyed && (!before || !after || canonicalJson(before) !== canonicalJson(after))) unverifiedAnswer();
  return;
 }
 const result = decision(answer.result), state = answer.state === 'executed' ? 'done' : answer.state;
 if (result.decision?.id !== pending.decision_id || result.approval?.id !== request.id ||
     canonicalJson(result.approval) !== canonicalJson(pending.result.approval) ||
     result.outcome !== (state === 'done' ? 'done' : 'refused')) unverifiedAnswer();
 if (withdrawn || !result.execution_id) {
  // closeLapsed records what changed in the refusal as well as the original decision.
  const lapsed = ['revision_conflict', 'approval_evidence_changed'].includes(saved.withdrawn) && saved.result.fields;
  if (state !== 'refused' || !(withdrawn || lapsed) ||
      canonicalJson(result) !== canonicalJson({ ...pending.result, ...lapsed && { fields: lapsed }, outcome: 'refused', code: saved.withdrawn })) unverifiedAnswer();
 }
 const record = { execution: result.execution_id };
 // An unkeyed read has no replay claim, but a completed one still needs its audit.
 if (!keyed) return record;
 // A purged or unrelated claim supplies no deadline. Neither renewing it nor dropping the hold is safe.
 if (!before || after?.state !== state || before.created_at !== after.created_at || before.expires_at !== null ||
     canonicalJson(decision(before.outcome)) !== canonicalJson(pending.result) ||
     !Number.isSafeInteger(after.expires_at) || after.expires_at <= before.created_at || after.outcome !== answer.result) unverifiedAnswer();
 return { ...record, before, after };
}

// approvalReplay looks up execution_id even for a refusal. Read only the linked
// executions and their charges, independent of the order of tables in the export.
async function executions(journal, hash, answers) {
 const runs = new Map();
 for (const { record } of answers) if (record?.execution) {
  if (runs.has(record.execution)) unverifiedAnswer();
  runs.set(record.execution, record);
 }
 if (!runs.size) return;
 const { contentHash } = await archive(journal, [], {
  agent_door_audit(row) { if (runs.has(row.id)) runs.get(row.id).audit = row; },
  agent_door_usage(row) { if (runs.has(row.decision_id)) runs.get(row.decision_id).usage = row; },
  agent_door_relay(row) { if (runs.has(row.decision_id)) runs.get(row.decision_id).recipient = row.business; },
 });
 if (contentHash !== hash) unverifiedAnswer();
 for (const { request, answer, record } of answers) if (record?.execution) {
  const pending = decision(request.saved), result = decision(answer.result);
  const { audit, usage, recipient } = record, row = audit && decision(audit.row);
  if (!row || row.id !== record.execution || row.decision_id !== pending.decision_id || row.approval?.id !== request.id ||
      row.agent?.id !== pending.principal.agent.id || audit.agent !== row.agent.id || row.sponsor?.id !== pending.principal.person?.id ||
      row.door !== pending.door || row.consent == null || row.consent !== pending.principal.consent ||
      row.tool !== pending.tool || row.idempotency_key !== (pending.claimKey ?? pending.key) || recipient !== pending.businessAuthority.business ||
      row.code !== (result.code ?? null) || (usage && usage.agent !== audit.agent)) unverifiedAnswer();
  if (result.outcome === 'refused' && !['refused', 'failed'].includes(row.outcome)) unverifiedAnswer();
  if (result.outcome === 'done' && (row.outcome !== 'done' || !audit.evidence || result.receipt?.approval_id !== request.id ||
      result.receipt.decision_id !== pending.decision_id || !usage || canonicalJson(decision(usage.classes)) !== canonicalJson(row.classes))) unverifiedAnswer();
 }
}

// A pause can be lifted before the later export. Keep the withdrawal on the read
// itself, and the removal of its authority at expiry, without issuing a new receipt.
function closedRead(request, answer) {
 if (request.state !== 'executed' || answer?.state !== 'executed' || request.saved === answer.saved) return false;
 const saved = decision(request.saved), later = decision(answer.saved);
 if (!saved.businessAuthority || saved.key !== null || saved.nativeCommitted) return false;
 if (!Object.hasOwn(later, 'businessAuthority')) delete saved.businessAuthority;
 if (!saved.withdrawn && WITHDRAWALS.has(later.withdrawn)) saved.withdrawn = later.withdrawn;
 return canonicalJson(answer) === canonicalJson({ ...request, saved: JSON.stringify(saved) });
}

// Agents that were stopped or paused, the rules they work by, and the requests somebody has answered.
function endedAgents(older, later, ended, answers, expect = () => {}) {
 const statements = [], end = (table, ...sql) => { ended[table] = (ended[table] ?? 0) + 1; statements.push(...sql); };
 function finish({ request, answer, record }) {
  const { id } = request, row = answer && { ...answer, saved: withoutCall(answer) };
  // Writing state again would list an already completed read anew in the relay (0119).
  const columns = request.state === 'executed' ? ['saved'] : ['state', 'saved', 'approvals', 'result', 'version'];
  end('agent_door_approvals', row ? `UPDATE agent_door_approvals SET ${assign(row, columns)} WHERE id=${text(id)}` : `DELETE FROM agent_door_approvals WHERE id=${text(id)}`);
  expect('agent_door_approvals', request, row);
  for (const [table, entry] of [['agent_door_audit', record?.audit], ['agent_door_usage', record?.usage]]) if (entry) {
   end(table, insert(table, entry));
   expect(table, undefined, entry);
  }
  if (!record?.before) return;
  const { before, after } = record;
  end('agent_door_calls', `UPDATE agent_door_calls SET state=${text(after.state)},outcome=(SELECT result FROM agent_door_approvals WHERE id=${text(id)}),expires_at=${after.expires_at}
   WHERE agent=${text(before.agent)} AND key=${text(before.key)} AND decision_id=${text(before.decision_id)} AND digest=${text(before.digest)}
    AND created_at=${literal(before.created_at)} AND state='pending' AND expires_at IS NULL`);
  expect('agent_door_calls', before, after);
 }
 // A rejection or expiry already settled the request before the stop. Letting 0135
 // withdraw it first would invent a replay deadline and list the decision twice.
 const beforeStop = ({ request, answer, record }) => record || request.state === 'executed' || answer?.state === 'rejected' || answer?.state === 'expired';
 for (const answer of answers) if (beforeStop(answer)) finish(answer);
 // The latest rules count whole: they say who is paused, who may act and who asks first.
 const rules = ['envelope', 'local_document', 'local_revision', 'local_paused'], [was] = older.agent_door_state, [now] = later.agent_door_state;
 if (now && rules.some(name => now[name] !== was?.[name])) {
  const row = { ...now, decision_lock: null, decision_until: null };
  end('agent_door_state', upsert('agent_door_state', 'id', row, rules));
  expect('agent_door_state', was, was ? { ...was, ...Object.fromEntries(rules.map(key => [key, now[key]])) } : row);
 }
 const standing = new Set(older.agent_door_standing_approvals.filter(row => row.revoked_at === null).map(row => row.id));
 for (const row of later.agent_door_standing_approvals) if (row.revoked_at !== null && standing.has(row.id)) end('agent_door_standing_approvals', `UPDATE agent_door_standing_approvals SET ${assign(row, ['revoked_at', 'revoked_by'])} WHERE id=${text(row.id)}`);
 // An owner's "off" for records coming in is an active row of its own (src/modules/owner-claim/import-switch.mjs), and a
 // new one each time, of which one can be active: the earlier ones are closed above.
 const closed = rows => rows.agent_door_standing_approvals.find(row => row.surface === 'imports-off' && row.revoked_at === null), off = closed(later);
 if (off && closed(older)?.id !== off.id) end('agent_door_standing_approvals', upsert('agent_door_standing_approvals', 'id', off, ['revoked_at']));
 // Also one that first came after the backup: it would be a new agent here, and let in.
 const stopped = new Set(older.agent_door_agents.filter(row => row.revoked).map(row => row.id));
 for (const row of later.agent_door_agents) if (row.revoked && !stopped.has(row.id)) end('agent_door_agents', upsert('agent_door_agents', 'id', row, ['revoked']));
 const retired = new Set(older.agent_door_access_revocations.map(row => row.token_id));
 for (const row of later.agent_door_access_revocations) if (!retired.has(row.token_id)) {
  end('agent_door_access_revocations', `INSERT OR IGNORE INTO agent_door_access_revocations(${Object.keys(row).join(',')}) VALUES(${Object.values(row).map(literal).join(',')})`);
  expect('agent_door_access_revocations', undefined, row);
 }
 // Every new delegation has a revision of its own and ends the one before it: another person, site or smaller permission.
 const acting = new Set(later.vane_security_management.filter(row => row.active).map(row => row.revision));
 for (const row of older.vane_security_management) if (row.active && !acting.has(row.revision)) end('vane_security_management', `UPDATE vane_security_management SET active=0 WHERE agent=${text(row.agent)}`);
 if (later.bs_settings[0]?.stopped && older.bs_settings[0]?.stopped === 0) {
  end('bs_settings', 'UPDATE bs_settings SET stopped=1 WHERE singleton=1');
  expect('bs_settings', older.bs_settings[0], { ...older.bs_settings[0], stopped: 1 });
 }
 for (const answer of answers) if (!beforeStop(answer)) finish(answer);
 return statements;
}

async function archive(path, tables, watch) {
 const rows = Object.fromEntries(tables.map(table => [table, []]));
 let manifest, contentHash;
 for await (const record of fileRecords(path, readArchive)) {
  if (record.kind === 'manifest') manifest = record;
  if (record.kind === 'closing') contentHash = record.contentHash;
  if (record.kind === 'part') for (const item of record.items) if (item.kind === 'row') {
   if (Object.hasOwn(rows, item.table)) rows[item.table].push(item.row);
   if (watch && Object.hasOwn(watch, item.table)) watch[item.table](item.row);
  }
 }
 return { manifest, contentHash, rows };
}

const SITE_EDITS = new Set(['vane.goals.save', 'vane.funnels.save', 'vane.tracking.repair']);
function mixedSettings() {
 throw new RerError('safety_refusal', 'Combining these exports could reopen a conflicting site rule or lose its approval history. ' +
  'Keep both stores, exports and journals. Leave interrupted copies stopped and freeze approvals and retries. ' +
  'If the intact later export holds the intended rules, restore it alone in an empty folder with --input and without --journal. See OPERATIONS.md before resuming.', 4);
}

function siteProposal(row) {
 try {
  const change = JSON.parse(row.payload_json);
  if (typeof change?.siteId === 'string' && change.siteId) return change;
 } catch {}
 mixedSettings();
}

// Today and approval both evaluate a waiting edit against the restored site. Rolling
// back even just its version can make a stale edit executable again.
function checkSiteDecisions(older, later, requests) {
 const mustMatch = new Set();
 for (const { request, answer } of requests.values()) {
  if (request.state !== 'pending') continue;
  const { tool, args } = decision(request.saved);
  if (!SITE_EDITS.has(tool)) continue;
  if (['rejected', 'expired', 'refused', 'uncertain'].includes(answer?.state)) continue;
  if (!isDeepStrictEqual(request, answer)) mixedSettings();
  // Cleanup can drop expired arguments before the state changes. Without them the door cannot execute the request.
  if (args) mustMatch.add(args.site_id);
 }
 const before = byId(older.vane_proposals), after = byId(later.vane_proposals);
 for (const row of before.values()) if (row.command === 'site.configure' && row.state === 'pending') {
  const proposal = after.get(row.id);
  if (proposal?.state === 'rejected') continue;
  if (!isDeepStrictEqual(row, proposal)) mixedSettings();
  mustMatch.add(siteProposal(row).siteId);
 }
 // Divergent copies can use the same version for different rules, even when
 // nobody is waiting any more. Check the whole site and its approved history.
 const sites = byId(older.vane_sites), current = byId(later.vane_sites);
 for (const [id, site] of sites) if (current.get(id)?.version === site.version) mustMatch.add(id);
 for (const id of mustMatch) if (!sites.has(id) || !isDeepStrictEqual(sites.get(id), current.get(id))) mixedSettings();
 // An agent's native site.configure records its authority even for a save made
 // entirely after the backup, with no old request to match. Compare the actual
 // approved timeline in both directions, independently of receipts and versions.
 for (const [from, to] of [[before, after], [after, before]]) for (const row of from.values()) {
  if (row.state !== 'approved' || !['site.create', 'site.configure'].includes(row.command)) continue;
  if (isDeepStrictEqual(row, to.get(row.id))) continue;
  const { siteId, authority } = siteProposal(row);
  if (authority || mustMatch.has(siteId)) mixedSettings();
 }
}

// Preflight and restart use the same checks. Only holds and reads still bound to an authority can be closed.
async function journalPair(path, journal, before, after = before) {
 const held = new Map(), claims = new Map(), requests = new Map(), answers = [];
 const knownApprovals = new Set();
 let laterEdit = false;
 const older = await archive(path, before, {
  agent_door_calls(row) { if (row.state === 'pending') held.set(claim(row), row); },
  agent_door_approvals(row) {
   knownApprovals.add(row.id);
   if (row.state === 'pending' || (row.state === 'executed' && decision(row.saved).businessAuthority)) requests.set(row.id, { request: row });
  },
 });
 const later = await archive(journal, after, {
  agent_door_calls(row) {
   const id = claim(row);
   if (held.has(id)) claims.set(id, row);
  },
  agent_door_approvals(row) {
   const pair = requests.get(row.id);
   if (pair) pair.answer = row;
   // No original hold or claim to close. Even a later refusal could be lost on a retry.
   else if (!knownApprovals.has(row.id) && SITE_EDITS.has(decision(row.saved).tool)) laterEdit = true;
  },
 });
 await checkJournal(older, later);
 if (laterEdit) mixedSettings();
 checkSiteDecisions(older.rows, later.rows, requests);
 for (const { request, answer } of requests.values()) {
  if (request.state === 'pending' && answer?.state !== 'pending') {
   answers.push({ request, answer, record: replay(request, answer, held, claims) });
  } else if (closedRead(request, answer)) answers.push({ request, answer });
 }
 await executions(journal, later.contentHash, answers);
 return { older, later, answers };
}

/** What the mark below means for the owner (src/vane/live-copy.ts). */
export const ASK_OWNER = 'Nothing goes to anybody outside the team until the owner signs in and presses "This copy is the live one".';

/** The statements that finish a restore: the mark the first scheduled run settles (src/vane/after-restore.ts) and,
 * with a later archive of the same installation, everything that was stopped, revoked or erased since the backup.
 * People whose access had ended keep no sites, with or without a later archive. The proof can
 * follow exact row changes with expect(table, before, after), without running any SQL. */
export async function restoredStatements(path, journal, expect) {
 const statements = [], ended = {}, changed = [], undone = [], added = [];
 const tables = [...PEOPLE, ...Object.keys(ENDED), ...CHANGED];
 const { older, later, answers } = journal ? await journalPair(path, journal, [...tables, 'ik_jobs'], [...tables, 'vane_audit']) : { older: await archive(path, PEOPLE) };
 statements.push(`INSERT INTO vane_restore(id,digest,restored_by,at) VALUES(${text(`unsettled:${Date.parse(older.manifest.exportedAt)}:${randomUUID()}`)},${text(older.contentHash)},'rer import',${Date.now()})`);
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
   const kept = new Set(later.rows[table].map(row => keyOf(row, key))), gone = [];
   for (const row of older.rows[table]) {
    const id = keyOf(row, key);
    if (kept.has(id)) continue;
    gone.push(id);
    if (table === 'vane_alerts') expect?.(table, row, undefined);
   }
   if (gone.length) ended[table] = gone.length;
   for (let at = 0; at < gone.length; at += 200) statements.push(`DELETE FROM ${table} WHERE (${key}) IN (VALUES ${gone.slice(at, at + 200).join(',')})`);
  }
  // Follow-up reminders that were switched off since.
  const off = new Set(older.rows.vane_follow_policy.filter(row => row.ended).map(row => row.site_id)), known = new Set(older.rows.vane_sites.map(row => row.id));
  for (const row of later.rows.vane_follow_policy) if (row.ended && known.has(row.site_id) && !off.has(row.site_id)) {
   ended.vane_follow_policy = (ended.vane_follow_policy ?? 0) + 1;
   statements.push(`INSERT OR REPLACE INTO vane_follow_policy(${Object.keys(row).join(',')}) VALUES(${Object.values(row).map(literal).join(',')})`);
  }
  statements.push(...endedRules(older.rows, later.rows, ended));
  // The other settings are the site's own record and go back with it, so the owner is told whose were changed since.
  const settings = new Map(later.rows.vane_sites.map(row => [row.id, row.config_json]));
  changed.push(...older.rows.vane_sites.filter(row => settings.has(row.id) && settings.get(row.id) !== row.config_json).map(row => row.name));
  // Figures are the backup's own as well: an import that was undone since is back, and a site that was added since is not there.
  const names = new Map(older.rows.vane_sites.map(row => [row.id, row.name])), imports = new Set(older.rows.ik_jobs.filter(row => row.state !== 'undone').map(row => row.id));
  undone.push(...new Set(later.rows.vane_audit.filter(row => row.action === 'import.undo' && imports.has(row.detail?.match(/^job ([\w-]+)/)?.[1])).map(row => names.get(row.subject)).filter(Boolean)));
  added.push(...later.rows.vane_sites.filter(row => !names.has(row.id)).map(row => row.name));
  for (const [table, key] of [['vane_api_keys', 'id'], ['vane_scim_credentials', 'token_hash']]) {
   const usable = new Set(older.rows[table].filter(row => row.revoked_at === null).map(row => row[key]));
   for (const row of later.rows[table]) if (row.revoked_at !== null && usable.has(row[key])) {
    ended[table] = (ended[table] ?? 0) + 1;
    statements.push(`UPDATE ${table} SET revoked_at=${literal(row.revoked_at)} WHERE ${key}=${text(row[key])}`);
   }
  }
  // A proxy that was revoked, or got a new credential, does not accept the old one again.
  const proxies = new Map(older.rows.vane_proxy_connections.map(row => [row.id, row]));
  for (const row of later.rows.vane_proxy_connections) {
   const was = proxies.get(row.id);
   if (!was || was.revoked_at === row.revoked_at && was.credential_hash === row.credential_hash) continue;
   ended.vane_proxy_connections = (ended.vane_proxy_connections ?? 0) + 1;
   statements.push(`UPDATE vane_proxy_connections SET revoked_at=${literal(row.revoked_at)},credential_hash=${literal(row.credential_hash)},rotated_at=${literal(row.rotated_at)} WHERE id=${text(row.id)}`);
  }
  statements.push(...endedAgents(older.rows, later.rows, ended, answers, expect));
  if (later.rows.vane_mail_stops.length) ended.vane_mail_stops = (ended.vane_mail_stops ?? 0) + later.rows.vane_mail_stops.length;
  for (const row of later.rows.vane_mail_stops) statements.push(`INSERT OR REPLACE INTO vane_mail_stops(email,status,occurred_at,created_at) VALUES(${[row.email, row.status, row.occurred_at, row.created_at].map(literal).join(',')})`);
  // An erased address (eraseAddress in src/vane/email-reports.ts) leaves its audit entries behind without it.
  for (const row of later.rows.vane_audit) if (row.detail?.includes('[erased address]')) statements.push(`UPDATE vane_audit SET detail=${text(row.detail)} WHERE id=${text(row.id)}`);
 }
 // The finished import leaves the whole archive staged in the database, with everybody who was erased since.
 statements.push('DELETE FROM rer_portability_segments', 'DELETE FROM rer_portability_parts');
 return { statements, ended, changed, undone, added, made: older.manifest.exportedAt };
}

/** Read before anything is imported: with the two archives swapped, everything made between them would be taken for ended.
 * An erasure of history or of a site (src/vane/deletion-fence.ts) leaves only a checkpoint, not the names of the erased
 * rows, so a backup from before it cannot be cleaned. A backup from before the ownership was handed over admits the former
 * owner and holds everybody else out, the new owner included. */
export async function refuseEarlierJournal(path, journal) {
 await journalPair(path, journal, ['oa_operators', 'vane_sites', 'vane_proposals']);
}

// The proof must not credit a journal the import would refuse. The shared importer
// also enforces the installation and erasure epoch when it commits the archive.
async function checkJournal({ manifest: older, rows: { oa_operators: before } }, { manifest: later, rows: { oa_operators: after } }) {
 if (later.product !== older.product || later.sourceIdentity !== older.sourceIdentity || later.epoch < older.epoch) {
  throw new RerError('safety_refusal', 'Use a later export of the same installation that covers every erasure in the backup.', 4);
 }
 if (later.epoch > older.epoch && later.journal.includes(await sha256(canonicalJson([older.sourceIdentity, 'rer_portability_state', { id: 1 }])))) {
  throw new RerError('safety_refusal', 'History or a whole site was erased after the backup given with --input was made, and that backup still holds it, so nothing was imported. Restore the later export alone: give it with --input and leave --journal out.', 4);
 }
 if (Date.parse(later.exportedAt) < Date.parse(older.exportedAt)) throw new RerError('safety_refusal', 'The archive given with --journal was made before the one given with --input, so nothing was imported. --input takes the backup to restore, --journal the later export.', 4);
 const owners = new Set(after.filter(row => row.role === 'owner' && row.status === 'active').map(row => row.id));
 if (before.some(row => row.role === 'owner' && row.status === 'active' && !owners.has(row.id))) {
  throw new RerError('safety_refusal', 'This Vane was handed over to another owner after the backup given with --input was made, and that backup would give it back to the former one, so nothing was imported. Restore the later export alone: give it with --input and leave --journal out.', 4);
 }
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
 store.report(ASK_OWNER);
 if (journal) store.report('Keep both decision histories. Freeze agent approvals and retries until you rebuild a separate feed view from zero and check live rules and waiting requests. A past success grants no authority now. See OPERATIONS.md.');
 const kept = Object.entries(ended).map(([table, count]) => `${table} ${count}`).join(', ');
 if (journal) store.report(kept ? `Stopped, revoked or erased since the backup, and kept so: ${kept}.` : 'No subscription, key, connection, access or address had been ended since the backup.');
 if (changed.length) store.report(`Settings were changed since the backup, for ${changed.join(', ')}. What the site may collect, consent, retention and the public stats page follow the later export; goals, funnels and its other settings are again as they were then: look at them before anyone relies on them.`);
 if (undone.length) store.report(`An import of older figures was undone since the backup and is back in the figures of ${undone.join(', ')}: undo it again under Data history.`);
 if (added.length) store.report(`Added since the backup, and not restored: ${added.join(', ')}. Where the old installation still opens, download the site there under Data history and transfer it in here; else add it again.`);
 // Setup makes a new secret when it finds none, and says nothing.
 if (!/^SESSION_SECRET=./m.test(await readFile(join(root, '.dev.vars'), 'utf8').catch(() => ''))) store.report('Before setup, put the SESSION_SECRET of the backup back into .dev.vars here (a local backup has the whole file, a hosted one the line in production.secrets.env). Setup makes a new one without it, and every stored connection then stays locked.');
 return ended;
}
