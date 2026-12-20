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

## MCP discovery (2026-12-20T10:42:17Z)

Starting at Vane `8a7d1edb8e7bb5e413e935ad2a1c88821a55f424`, Base's
`refresh-base --copy src/modules/agent-door` advanced just that record from
`270c0a32603162ce6a0ac1c945230a0d3fe2e419` to #967
`3964f76b29405d0099b0c2f28637044201cf0b04`. Keep `tool-list.ts`, `index.ts`,
`transport.ts`, `subscriptions.ts` and the record together. The #964 scope
checks and #965 queues remain in place. No grant, capability or schema changed.

### Worker evidence and integration

With populated synthetic D1, an analyst and an admin using `vane:read` saw
five names before this change. Calling the advertised `vane.growth.brief`
returned `forbidden`. They now see four reads. An owner still sees five
and can save a brief. The native role comes from the authenticated person.
The filter removes only that full name for non-owners, preserving other
eligible candidates including any built-ins. It performs no tool calls.

- `tests/agent-discovery.test.mjs` checks disjoint and narrowed credentials,
  a changed site grant, promotion and demotion under one credential, consent
  withdrawal and a restart. Approving the exact held brief after demotion
  leaves it refused and saves no work.
- `tests/tracking-agent.test.mjs` keeps the admin's path to an owner decision.
  Autonomous execution by the admin fails. A Stop during the public fixture
  recheck prevents the change. Discovery cannot decide a particular target,
  policy outcome or evidence revision. The restart fixture now advances
  from the actual repair timestamp. A fixed one-second offset could put
  browser evidence before the repair on a slower run.
- The Stats-key Worker used to list four tools even with questions off.
  `tests/vane-mobile-and-api.mjs` now expects the two unconditional reads
  and still checks direct write refusal and unchanged annotations.
  `tests/ask.test.mjs` checks the owner switch inside and outside key scope.
- Vane declines subscriptions. An isolated test of the copied door with
  subscriptions enabled on synthetic storage observed list changes after
  name filtering and scope narrowing, retention of the eligible events tool
  and closure on Stop. No stream is enabled in Vane.
  `tests/agent-queues.test.mjs` repeats both independent dashboard and API
  journeys past 400 inaccessible rows per queue.

The separate `currentScopes` adapter must merge alongside `filterTools` in
`src/vane/agent-door/index.ts`. On this branch an analyst holding both
scopes or an admin holding only `vane:repair` can still see the three
tracking writes. Capture refuses them with `forbidden` and
`insufficient_scope` respectively. The adapter owns the common read
requirement, nonempty site access and repair scope narrowing to admins
and owners. Recheck the analyst capture expectation when that lands.
Keep native site, approval and effect checks and regenerate the edition
lock from the combined changes.

Before and after refresh the seed verifier flags `ONBOARDING.md` and
`src/modules/owner-claim/verify.{mjs,d.mts}`. Base's adaptation-aware
verifier recognizes both owner-claim files as acknowledged adaptations.
Onboarding remains modified. No unrecorded copies were found.

To reverse this change, restore the previous recorded copy and its record,
Vane discovery changes, tests, docs and matching edition lock together.
Rebuild and re-list. If later work is present, retain its access checks
and regenerate the lock. Keep the database including grants, revocations,
briefs, drafts, approvals, reviews and audit. Earlier listings return and
completed actions remain in effect.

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
When integrating native `currentScopes` in `src/vane/agent-door`, retain the
#965 copy and its `base-copies.json` entry, then regenerate `sources.lock.json`
with the adapter edits. Preserve the site and analyst checks.

On the built Worker, 400 newer rows for other people in each queue left
the old dashboard saying nothing was waiting. Only the reviews API linked
onward. With #965, `tests/agent-queues.test.mjs` follows both lists through
two empty windows to the exact visible IDs, including after a new arrival.
It checks browser decisions, revocation, Business Stop and Worker restart on
synthetic local D1. See [client behavior](docs/agents.md#find-older-approvals-and-reviews).
Pages reflect current access and state on each read, without a frozen snapshot.

To undo this change alone, restore the prior source, recorded door and
edition lock together, rebuild and reopen `/agents` without cursors. Retain
the database, including pending work, decisions, reviews and audit history.
Completed actions stay completed. The earlier limits on finding older work
return and discovery can again advertise tools outside a credential's scopes.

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
