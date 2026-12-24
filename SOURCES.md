# Source custody

Started from the committed Base foundation at
`fc0e1041efa55771142bbb57c4ab4743147e264d`, converted to package mode with RER
0.2.17. `composition.lock.json` records foundation provenance and the original source
descriptor checksum. `base-copies.json` pins the maintained copies by path.
Vane pinned rer 0.2.194 and took its agent door from the corresponding Base
commit, `9cbf01f478aadf620417cdf6fc36c63aedf58543`. Migration
`0130_owner_mail_authority.sql` combines that revision’s owner mailbox and local
mail authority schemas. Vane’s copied auth service and store record that
proof in the existing transaction that consumes the owner’s sign-in link.

Adapted MIT sibling source:

- Spool `src/domain/origins.ts` at
  `9f75f060a66446f4c9dcf9cafddd0906d7698748`: canonical origins in
  `src/vane/privacy.ts`. Its admission and retention informed atomic fences.
  Free-text scrubbing is replaced with explicit approved analytics labels.
- Uptime `src/domain/schedule.ts` at
  `c699a67fa0358f79b736c27b7657a9189afaa9f4`: grid helpers in
  `src/vane/reports.ts` align comparison windows.
- Mango `src/core/features/insights/service.ts` at
  `7f27217b8ce03aeac9cf4eb3fa0c8eb7ebc28d3f`: evidence/time-window service
  structure in `src/vane/reports.ts`. Its contact/IP consent schema is replaced
  with event consent provenance without person identity.

Read package-mode examples run-coaster `3cdb77f`, run-beam `9029728` and run-pier
`dcd4c59`. No sibling repository was changed.

The exact published RER 0.2.17 package supplies bounded, nonblocking macOS listener ownership inspection. No local RER patches are applied.

## Waiting requests on the owner's Today (2026-12-23)

This took `src/modules/agent-door` whole from public Base
`8a5c7310c9b7404551e078050b19ea5224831b74`, without its tests and Penny
adoption example. "An owner's own agent keys" below refreshes it again and
lists what Vane keeps of its own.

`0137_agent_standing_approvals.sql` is Base's 0053 unchanged. No Vane tool
declares `standing`: each one reads the company's own statistics or writes its
own goals, funnels, notes, reports, selectors, history or drafts, and none
carries the `external` class or sends anything to a customer. The table stays
empty. A later tool that does names its kinds `vane.<name>`. Vane has no
person-level erasure map for the door, because it stores no customer identity.
The table names only operators and travels in the private installation archive
with the other door tables. The Vane history archive leaves all of them out.

`src/vane/agent-door/index.ts` routes on Base's `isAgentDoorPath` and the three
Business settings paths. See `tests/agent-receipts.test.mjs` and, for the
update, undo and return with waiting requests, `tests/door-return.journey.mjs`
with `VANE_52_ROOT` set to a clean built 0.1.52 tree. The same way from and
back to 0.1.55, with a filled store, is `tests/update-55.journey.mjs` with
`VANE_55_ROOT` set to a clean built 0.1.55 tree. From and back to 0.1.56 it is
`tests/update-56.journey.mjs` with `VANE_56_ROOT` set to a clean built tree of
its release commit d099e117. From and back to 0.1.57, with a reset second step and a
restored copy left open and answered, it is `tests/update-57.journey.mjs` with
`VANE_57_ROOT` set to a clean built tree of its release commit d4ad1e36. From and back
to 0.1.58, with an outage note, a named hostname and a held daily finding, it is
`tests/update-58.journey.mjs` with `VANE_58_ROOT` set to a clean built tree of its
release commit 1539649c.

`scripts/delivery/base/native-export.mjs` is no longer Base's bytes, so
`base-copies.json` no longer lists it. Its path check could take exponential
time on a long invalid path. The new expression accepts the same paths. Take
Base's file again once Base carries an equal fix.

## Mail kinds and sign-in (2026-12-22)

Vane 0.1.52 takes this on top of 0.1.51, whose agent door it keeps.
The exact rer pin moves from 0.2.262 to 0.2.273. The npm tarball SHA-256 is
`b9d3545fc9d8398117f32cfa607bb2f4587544f76a0ea35a5f4dffca69405c60`.
Public Base tag `rer-v0.2.273` peels to
`80735bef18e82394b7cd0afaf22f7df7158a03b8`. Base's pin tool also pins two
build-only copies of semver to 6.3.2.

`src/modules/mail` and `src/modules/operator-auth` are refreshed together.
Base now ships the owner mailbox proof that Vane had added by hand to the
copied account store and service, so both files are Base's again and are
recorded in `base-copies.json`. The agent door source did not change between
the two Base commits. No migration is added: 0130 holds the owner mailbox
tables, and Vane does not call the new scheduled policy, last sign-in or
business-open stores.

Base labels sign-in and confirmation links `auth`. In `src/mail.server.mjs`
Vane sends a message once more without its label when a relay that does not
know the label refuses it. A traffic alert to the person who set it up is
`transactional`. Invitations, scheduled reports and follow-up notices carry
no label, so a relay keeps applying its opt-outs to them. Base also lets
provider sign-in be turned on only for a configured provider, so
`src/auth.server.ts` names the configured SAML provider to it. Base's sign-in
page now carries the owner key link, so Vane's own link and its separate
`src/owner-key.mjs` copy are gone.

## Thirty days to answer (2026-12-22)

Takes the change of Base `rer-v0.2.275`, commit
`f3aeeb683874861ddaa0166e51dd2e4f1f1e34ed`, to `modules/agent-door` and
`modules/agent-access-revocation`, both together. Only that release's change
since `rer-v0.2.274` is merged onto the recorded copies. Not taken: the
other door changes up to 0.2.274 (`erasure.ts` search of long histories, the
`relatedDecisions` export and the extra fields on one 409 answer) and newer
conformance features, which stay at the baselines of the rer 0.2.262 pin.
That pin is unchanged and its door conformance accepts the new door.

`agent-access-revocation/index.ts` is the Base file itself.
`base-copies.json` records the 22 changed files against that commit. The
folder's other files keep `c48a39bc`. Vane's own door code changes with
them: a later bearer can collect a held request, and a held save is bound to
the policy in force at the yes. No migration, setting or binding.

## An owner's own agent keys (2026-12-23)

The exact rer pin moves from 0.2.273 to 0.2.282. The npm tarball SHA-256 is
`cc26c50d9fd18cc6fbeefd104003217cc1af3b997ee4d1cee30c6f91bbfe49ea`. Public Base
tag `rer-v0.2.282` peels to `a4492b07312521036c1ae6f57fa4bc959d7721fc`.
`src/modules/agent-door`, `src/modules/operator-auth` and
`src/modules/owner-claim` are refreshed to it together. It brings no migration.
`src/modules/agent-access-revocation` and `src/modules/demo` are the files of
`rer-v0.2.281` (`7b5c051624c58c85f62ae015b589529afaac9a42`). The first did not
change since. `src/modules/demo` comes along for one file, `label.mjs`:
operator-auth's local runner imports `RUNNING_PATH` from it.

Vane passes `provenNow`, so an owner whom mail reaches confirms by mail, or by a
fresh sign-in, before a key is made. It marks `vane.history.apply` as a call
that brings records in, so the owner's **Records coming in** switch at `/agents`
governs it. The owner key page is Base's own handler behind Vane's single
sign-on and second-step fence. Vane copies no `portability` module. It
runs the one in the pinned rer package, so the pin refreshes it.

Vane's own changes to the copies, all in `src/modules/agent-door`. The first
four are for `vane.growth.brief`, which reads a saved brief or saves a new one:

- `types.ts`: `readsExisting` on a tool, `confirmRead` on its context and
  `mixedRead` on a call's result.
- `pipeline.ts`: asks `readsExisting` before admission, and then holds and
  replays that call as a read, under a null key.
- `approval-execution.ts`: runs such a hold as a read, and completes the call
  under the key that claimed it.
- `execution.ts`: hands `confirmRead` to the tool, which tracking checks also
  use before each public page they fetch.
- `business-today.ts`: hands over a held read as one read, because
  `vane.sites.list` counts the sites it would show and that count stays private
  until the owner answers.
- `types.ts` and `pipeline.ts`: `presentAnswer` on a tool. Base gives an approved
  read again only with the records of its first answer, compared by `id`, `uri`,
  `email` or whole value. A row of figures has none of those names, so a changed
  count looked like a new record and its row was left out. Vane's tools answer
  with the company's own figures and settings, never records about people, and
  declare it: their approved read gives the whole present answer, as before.
- `pipeline.ts`: a read refused under Pause still records in the audit how much
  it asked for. Base records that for no call under Pause. A write stays so.

Every other copied file is Base's again, including the conformance features,
the `relatedDecisions` export and the 409 fields that were left out before, and
`owner-claim/verify.mjs`, whose import grant check Base now ships itself.

`0138_business_open.sql` is Base's `0050_business_open.sql`. It adds one table
that a signed Open from the Business needs. Base's portability keeps it out of
every archive. The keys use `agent_door_installer_grants`, which 0131 already
made. Base's table for lasting approvals is `0137_agent_standing_approvals.sql`,
added just before it. The two share no row: an own key belongs to no Business,
and a lasting approval is given in one.

`verify-base` can check these files against Base once the tag is published.
If it lands on another commit, replace that commit ID in `base-copies.json`
and in this section.

## Exact policy intake (2026-12-21T09:09:55Z)

Direct parent and isolated undo build
`6c836b954e829f3b61f17a288868ec2ac0aacd0c` retains #984 on Vane 0.1.44.
From public Base [#986](https://github.com/runeditrun/base/commit/a4296239a5b7a8d19e17061349beafafc770cedb)
take only `modules/agent-door/{policy-input,policy-store,page-style}.ts`
together, following [Preserve exact policy limits](https://github.com/runeditrun/base/blob/a4296239a5b7a8d19e17061349beafafc770cedb/modules/agent-door/ADOPTING.md#preserve-exact-policy-limits).
Compared all 100 recorded origin files before adoption, 86 at
`1435e2eb` and 14 at `8f6d62fa`. Only the four mixed-read adaptations
below differed from their own origins. Keep those adaptations, pairing,
the earlier documentation and conformance baselines, rer and schema 0136.

See [operator steps](docs/agents.md#save-exact-policy-limits).
After a frozen build run `node --test tests/agent-read-authority.test.mjs tests/agent-receipts.test.mjs`.
The pairing journey uses `tests/agent-door/policy-input.mjs` to check
raw PUT, browser PUT bytes and independently signed delivery on populated
local Workers. It compares policy state, events, approvals, usage and
receipts across refusals. Set `VANE_READ_ROOT` to the clean built parent
and `VANE_STATS_ROOT` to the clean built `8ae3ebff` tree for
`node --test tests/agent-read-return.journey.mjs`. Each run through
isolation preserves its own store and checks the policy receipt and
rejection on return. Use the origin check below with Base at #986.

## Paired read authority (2026-12-21T08:41:29Z)

The direct parent and isolated undo build is Vane 0.1.44 at
`8ae3ebff1156f656e145c5cca60bdee754186ceb`. This ports only the changes
from `3578e50b6d27f92f60730e54be61048e7cc8a485` to
`991ac63d2ddb83537146cceebccbe662550b147f`. The release sibling changes
only release metadata and the source lock. The port updates the undo
fixture and documentation to that sibling and regenerates the lock.
It preserves the corrected Stats selection, .43 investigation snapshots
and DASH-009 ordering.

Compared all 99 recorded files under `src/modules/agent-door` against
`modules/agent-door` at `8f6d62fa569828ad87d1a920e490cfd1cd3a4f39`.
The copied files matched. Base [#984](https://github.com/runeditrun/base/commit/1435e2eb2884e97153e736e4d038c153f3d0a8d8)
supplies the eleven Worker files listed in its
[adoption instructions](https://github.com/runeditrun/base/blob/1435e2eb2884e97153e736e4d038c153f3d0a8d8/modules/agent-door/ADOPTING.md#pairing-and-read-authority).
Its pipeline needs the intervening `audit.ts` and receipt checks from
`24e6ce5140a323c5caf5308c82c0aac4ebe01c6d`. They exclude only the proven
mutation's own charge on receipt collection. Keep rer 0.2.262 and 0136.

The copy record preserves the old documentation and conformance baselines
where upstream changed them. The intervening sponsor and currency changes
(`2b6e2bba` and `d5f06ba6`) touched tests, documentation or conformance
in this module. Neither supplies a runtime import. No conformance code was refreshed. Against
#984, Vane adapts `types.ts`, `pipeline.ts`, `approval-execution.ts` and
`execution.ts` for mixed calls and a request-local check before network
reads. The read hold uses a null mutation key for 0135 retirement and keeps
the original claim key for conflict detection. No bearer is saved. Vane's
people adapter still applies SSO, second step, native roles and site grants.
See [operations and limits](docs/agents.md#paired-reads-on-the-stats-candidate).

After a frozen install and build, run `node --test tests/agent-read-authority.test.mjs`.
For the retained journey use both clean builds as described above. Recheck the
copy record with the pinned package's edition CLI below. Its `--offline`
mode checks local bytes only. To compare origins without network access,
use the exact #986 checkout with all recorded revisions and blobs present.

```sh
GIT_ALLOW_PROTOCOL=file GIT_NO_LAZY_FETCH=1 node "$BASE_CHECKOUT/edition-authoring/cli.mjs" verify-base --base "$BASE_CHECKOUT"
```

At integration,
reconcile concurrent changes to both native branches and the copy record,
then regenerate the edition lock on the combined tree and rerun the journeys.

## Scoped Stats reads (2026-12-21T07:38:44Z)

The candidate starts at `bb32fddf025ed975b83d37bc9e8245a34355d6e9` (.43).
It takes the Stats MCP adapter from `57401ef7ac22c3d78b6f1382c381556681ea348d`.
Both revisions have parent `9b4c23c2216e0d4d76b567a0836ff7eb8fe7d2b7`.
The topic's note-pages test could delegate to the first agent in Team
instead of the intended one. The .43 fixture selects the agent first.
`tests/note-pages.test.mjs` now checks with siblings sorted on both sides.

See the [manager guide](docs/agents.md#check-signup-visits-by-source-with-a-stats-key),
`tests/stats-mcp.test.mjs` and `tests/stats-mcp-reversal.journey.mjs` for
the built Worker calls, REST and paired checks, and retained .43 rollback
and return. The candidate keeps rer 0.2.262 and migrations through 0136.

## Saved investigation evidence (2026-12-21T06:19:36Z)

Vane 0.1.43 starts at `9b4c23c2216e0d4d76b567a0836ff7eb8fe7d2b7`.
It retains rer 0.2.262, Base copies and migrations through 0136.
See the [manager guide](docs/launch-notes.md), `tests/movement-snapshot.test.mjs`
and `tests/snapshot-reversal.journey.mjs` for the paired calls, owner report,
erasure and retained .42 rehearsal.

## Chart note pagination (2026-12-21T05:30:37Z)

Vane 0.1.42 starts at `dcef9e7dd287b6050e3d26153c9f27e0436b8486`.
It keeps rer 0.2.262, Base copies and migrations through 0136.
See the [manager guide](docs/launch-notes.md), `tests/note-pages.test.mjs`
and `tests/note-pages-reversal.journey.mjs` for the paired Worker calls,
authority checks and the retained .41 rehearsal.

## One-site measurement delegation (2026-12-21T04:51:35Z)

Vane 0.1.41 starts at `43fff3d19103a3ac555f8021c07708536dcb21a3`.
The paired rer 0.2.262 and Base copies are unchanged. Migration 0136 adds
installation-only authority after 0135. The [manager guide](docs/delegation.md)
covers the Team setting, Business scopes and retained rollback. See
`tests/manager-delegation.test.mjs` and `tests/management-reversal.journey.mjs`
for the built Worker calls and the .40 store rehearsal.

## Manual chart notes (2026-12-21T04:01:38Z)

Vane 0.1.40 starts at `412537c4acb3848efd47692b85fe1f3e4daa987c`.
It retains rer 0.2.262, the paired Base copies and migrations through 0135.
See the [manager guide](docs/launch-notes.md), the built Worker journeys
in `tests/manager-annotations.test.mjs` and the retained .39 reversal in
`tests/annotations-reversal.journey.mjs`.

On 2026-12-21T04:19:04Z the conformance fixture gained a separate synthetic
origin for the destructive policy run. That run replays tracking repair
before note retirement. It needs the same healthy `#signup` baseline and
renamed `#join` control as the live policy run. Only outbound HTTP is
simulated. Vane captures the change and applies the repair through the door.

## Saved signup funnels (2026-12-21T02:22:15Z)

Vane 0.1.39 starts at `2ad26e565ab635b6af6ead8ac8bc58668fb1878b`.
It retains rer 0.2.262, the paired Base copies and migrations through
0135 unchanged. Goals and funnels share Vane's delegated settings transaction.
The [manager guide](docs/signup-funnels.md) covers reporting and the
retained reversal in `tests/funnels-reversal.journey.mjs`. See also
`tests/manager-funnels.test.mjs` and `tests/funnel-authority.test.mjs`.

## Paired approval receipts (2026-12-21T00:47:35Z)

Vane 0.1.38 starts at `dd3fbcfeac1a7fca9eec1af18b58cdb04b12cac5`.
The exact rer pin moves from 0.2.223 to 0.2.262. The npm tarball SHA-256 is
`152e875591ad7f33c04b2039752db351be82cf5014455c72f97c05a2f8386f35`.
Public Base tag `rer-v0.2.262` peels to
`8f6d62fa569828ad87d1a920e490cfd1cd3a4f39`. The dependency change is
limited to rer. Base's pin tool also proposed Vite and Babel changes,
which are outside this adoption.

`src/server.ts` calls `src/vane/agent-door/index.ts`. It uses the Worker
copy in `src/modules/agent-door` (previously `3964f76b`) and the sibling
`agent-access-revocation/index.ts` and `schema.sql` (previously `95f0b7ac`).
All three records now use the peeled commit. Upstream `execution.ts`
honors explicit read summaries, retiring the local patch. Vane still
supplies the goal, Stats and roll-up fingerprints, native checks and safe
refusal text. Base projects decisions in `wire.ts` and `transport.ts` and
projects approval events on delivery in `events.ts`. Vane keeps event
discovery and subscriptions disabled. The replay alias SQL in 0120 was
rechecked unchanged. The only new migrations copy Base 0051 and 0052 in
order. See [the cutover](docs/agents.md#upgrade-or-reverse-the-paired-door).

The installed package's `cli/lifecycle.mjs` runs `cli/agent-door.mjs`
with its own conformance modules, Vane's `agent-surface.json` and
`tests/agent-door/fixtures.mjs` against the built app. Run it directly
after a frozen install and build with
`node node_modules/@runeditrun/rer/cli/agent-door.mjs .`.
Use the edition CLI in `scripts/edition-authoring` for the source lock
and `node node_modules/@runeditrun/rer/edition-authoring/cli.mjs verify-base --offline`
for Base copies. The older embedded copy checker still reports the three
acknowledged onboarding and owner-claim adaptations described below.

## Delegated campaign goals (2026-12-20T23:29:04Z)

Vane 0.1.37 starts at `9f7b512afb25fd6ae66054eac9624f623fb75d6a`.
The paired tools use native site validation, versioned settings, approval
history, collection and goal outcomes. No Base, migration, instrumentation
or provider change. See `tests/manager-goals.test.mjs`,
`tests/goal-authority.test.mjs` and `tests/goals-reversal.journey.mjs`.
The [manager guide](docs/campaign-goals.md) includes the retained-install rehearsal.

## Local multi-site reports (2026-12-20T19:55:20Z)

Vane 0.1.36 starts at `e1c215d1686066d2eece3e262277dd6c7716232c`.
The paired roll-up tools use the existing view, reporting engine, Business
policy and audit. The local adaptation of modules/agent-door/execution.ts
honors an explicit read summary to keep private roll-up IDs out of durable
decision history. Other reads still use their arguments. No Base pin,
migration, provider or collection change.
See `tests/rollups.test.mjs`, `tests/rollup-reversal.journey.mjs` and
[the retained-install rehearsal](docs/agents.md#save-and-read-a-local-roll-up).

## Exact landing page rechecks (2026-12-20T18:13:52Z)

Vane 0.1.35 starts at `307ad0c8fe536e1358bacb285880a282a15679c6`.
The existing paired search read selects a retained label before ranking.
No Base, migration, authority, collection or provider changes. See
`tests/recheck-reversal.journey.mjs` and the rehearsal in docs/agents.md.

## Bing landing pages (2026-12-20T16:26:27Z)

Vane 0.1.34 starts at `5b07357cac155ba9e3bf20d6a0116711e7b132b9`.
The existing search tool reads retained Bing page and date rows using
the native position weights and source dates. It shares Google's path
checks and keeps the same authority. No Base copy, pin, migration,
collection, provider or sync change. The two-build rehearsal in
`tests/bing-reversal.journey.mjs` covers the parent ignoring the new
selector and recovery on the same stores. See docs/agents.md.

## Organic landing pages (2026-12-20T13:42:40Z)

Vane 0.1.33 starts at `759d082485c9078bba82f85b0fbc543fee9ab405`.
The native Search Console report and agent read share Pacific publication
rules. The agent reads only retained property and page aggregates. The
separate `vane:search` tool scope keeps existing Stats grants unchanged.
No Base copy, dependency, migration, provider connection or sync changed.
See docs/agents.md for the two-build rehearsal and recovery.

## MCP discovery (2026-12-20T10:42:17Z)

Starting at Vane `8a7d1edb8e7bb5e413e935ad2a1c88821a55f424`, Base's
`refresh-base --copy src/modules/agent-door` advanced just that record from
`270c0a32603162ce6a0ac1c945230a0d3fe2e419` to #967
`3964f76b29405d0099b0c2f28637044201cf0b04`. Keep `tool-list.ts`, `index.ts`,
`transport.ts`, `subscriptions.ts` and the record together. The #964 scope
checks and #965 queues remain in place. No grant, capability or schema changed.

Vane 0.1.32 integrates both commits on v0.1.31. The native
`currentScopes` check requires read scope and site access, and restricts
repair scope to owners and admins. The discovery filter additionally
hides saved briefs from non-owners. Calls, approvals and effects retain
their own checks. Vane does not enable subscriptions.

The pinned Base checker recognizes the existing acknowledged adaptations
to onboarding and both owner-claim verification files. The older embedded
checker reports those three files as modified. Keep their original records.

## Agent queues (2026-12-20T10:14:03Z)

For release review, the range after Vane 0.1.29 (`22b6df0`) already includes
the Stats goal change (`c75161b`) and tracking work (`5754a8e`). This queue
change starts at `5754a8eb951b3010d57c6375d43562a63084befd`. It refreshes
only `src/modules/agent-door` from Base `95f0b7ac84f91a45dacc883f738802c5ac16696c`
through `270c0a32603162ce6a0ac1c945230a0d3fe2e419` with Base's
`refresh-base --copy`. No package, grant, policy or migration change is needed.

Keep #965's `queue.ts`, `approvals.ts`, `reviews.ts` and `pages.ts` together.
The intervening #964 also supplies `transport.ts`, `principal.ts` and
`pipeline.ts`. MCP `tools/list` now omits tools outside the credential's
effective scopes. Listing still cannot confer site or repair authority.

On the built Worker, 400 newer rows for other people in each queue left
the old dashboard saying nothing was waiting. Only the reviews API linked
onward. With #965, `tests/agent-queues.test.mjs` follows both lists through
two empty windows to the exact visible IDs, including after a new arrival.
It checks browser decisions, revocation, Business Stop and Worker restart on
synthetic local D1. See [client behavior](docs/agents.md#find-older-approvals-and-reviews).
Pages reflect current access and state on each read, without a frozen snapshot.

See [recovery](docs/agents.md#updating-tool-discovery) before switching back.

## DASH-005 metro names (20 October 2026)

Vane ships no US metro-area (Nielsen DMA®) code-to-name table, and fetches none
at build or run time: no published source licenses DMA code-to-name pairs for
this MIT-licensed, redistributable repository (ct ruling, 20 October 2026
22:31Z). `metro_code` keeps the US DMA code Cloudflare provides; events never
store a name. Names come only from each site's own metro-name table, which a
site's owner or administrator uploads and the owner approves; it is site data
in the installation's database and is never committed, shipped or fetched.
Unnamed codes show as “Metro NNN (unnamed)” with the place most of their
visitors were in. Tests, fixtures, seeds and demo data use Cloudflare's own
example code (635, Austin, Texas) and synthetic codes and names such as 999 and
“Fixture Metro A”, never real DMA names.

Cloudflare documents the code field (a nullable 3-digit code, no name) at
https://developers.cloudflare.com/workers/runtime-apis/request/#incomingrequestcfproperties.
The legacy PEAR Net_GeoIP 1.0.0 mapping (12 May 2011,
https://pear.php.net/package/Net_GeoIP) is LGPL-2.1-or-later and a third-party
copy, so it has not been incorporated into this MIT seed.

Sources checked, all accessed 2026-10-20 UTC; each is refused in any form
(copied, scraped, derived, partial or test-only), as are community lists, any
Nielsen or reseller data without a written licence, and Census CBSAs as a
substitute geography:

- Cloudflare `request.cf.metroCode`, `ip.src.metro_code`, `cf-metro-code`: a
  code only (https://developers.cloudflare.com/ruleset-engine/rules-language/fields/reference/ip.src.metro_code/).
- Google Ads geotargets CSV 2026-10-06: no DMA rows; “For DMA data, contact
  The Nielsen Company directly”
  (https://developers.google.com/google-ads/api/data/geotargets). Google Ads
  API and Campaign Manager 360 `metros.list` give names only to signed-in API
  users under terms that forbid building databases or redistributing
  (https://developers.google.com/terms,
  https://developers.google.com/doubleclick-advertisers/rest/v4/metros/list).
  Google Ad Manager and Studio help pages send readers to Nielsen
  (https://developers.google.com/ad-manager/api/geotargets,
  https://support.google.com/richmedia/answer/3388373). The GA4 Data API has
  no DMA dimension
  (https://developers.google.com/analytics/devguides/reporting/data/v1/api-schema).
- Meta Marketing API: now Comscore Markets; Platform Terms forbid licensing
  Platform Data (https://developers.facebook.com/terms/).
- Xandr and Microsoft Advertising: client API only; Microsoft uses its own
  market areas
  (https://learn.microsoft.com/en-us/xandr/digital-platform-api/designated-market-area-service,
  https://learn.microsoft.com/en-us/advertising/guides/geographical-location-codes).
- Adobe Analytics names DMAs through a Nielsen partnership
  (https://experienceleague.adobe.com/en/docs/analytics/components/dimensions/us-dma).
- Nielsen: no public list; DMA boundaries and data are Nielsen's alone
  (https://www.nielsen.com/dma-regions/, https://www.nielsen.com/legal/terms-of-use/).
- Precisely, a Nielsen licensee: internal use only
  (https://www.precisely.com/legal/licensing/additional-terms-for-designated-market-area-regions-dmar-09-2025/).
- MaxMind: `metro_code` deprecated, no names, GeoLite EULA bars disclosure
  (https://dev.maxmind.com/geoip/docs/databases/city-and-country/,
  https://www.maxmind.com/en/geolite2/eula).
- IP2Location free ZIP Code to Metro: redistribution prohibited
  (https://www.ip2location.com/free/zipcode-metro, https://www.ip2location.com/terms).
- GeoNames, Natural Earth, OpenStreetMap, Wikidata and Wikipedia: no DMA
  code-to-name data (https://www.geonames.org/export/codes.html,
  https://www.naturalearthdata.com/about/terms-of-use/,
  https://en.wikipedia.org/wiki/Media_market).
- Census and OMB delineation files: CBSAs, a different geography
  (https://www.census.gov/geographies/reference-files/time-series/demo/metro-micro/delineation-files.html).
- FCC 47 CFR 76.55(e): refers to Nielsen's own publication
  (https://www.law.cornell.edu/cfr/text/47/76.55).

A bundled table (Outcome A) needs a written licence from Nielsen, or a licensor
it authorizes, that expressly covers redistribution in this public MIT
repository and every installation, reports, exports and APIs, and public pages
(or states what is excluded). Only the owner can obtain one, and its entry is
written here before any file lands: the dataset and edition; the rights holder;
the licensor and licence document (title, date, reference, URL); the exact
grants and any exclusions; the notice text and where it shows; term, expiry and
renewal; retrieval date and method, path, SHA-256, row count and code range;
the owner's approval; and the next review date. The file would be the
data-only `src/vane/us-metro-names.ts` with the notice in its header, reviewed
yearly after Nielsen's annual publication, never fetched at run time, and
removed if the licence lapses. No such licence exists.
