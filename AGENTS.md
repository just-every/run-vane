# Vane: agent instructions

Vane is a Run Edit Run seed at just-every/run-vane with the run site run-vane.com.
Run commands from the seed root with Node 22 or later. In a package-pinned
seed, `rer VERB` means `npx -y --cache .rer-home/npm @runeditrun/rer@PIN VERB`,
where `PIN` is the exact `@runeditrun/rer` version in `package.json`.

## Launch for review

Run `rer dev` for a local look. It sets up a fresh checkout on its own.
Share the ready address and keep `RER_OPEN`, a sign-in credential, private to
the owner. Stop with `rer dev --stop` before building or verifying.

## Set up for a company

Start from a fresh checkout of the chosen public release. Read `rer-setup.json`
and the seed's notes below. Fill in the declared answers from approved company
records, including the owner's mailbox, and use the seed's defaults where
appropriate. Keep the JSON answers file outside the checkout with mode 0600.
Let rer generate fields the manifest marks as generated.

```sh
rer install
rer setup --answers PATH --non-interactive
rer dev
```

Check the local owner session using `RER_OPEN` and complete the seed's
first-run setup and initial content from the approved answers. Share
`RER_READY` and the verified handover steps with the owner. Share `RER_OPEN`
only privately with the owner. Keep private answers, credentials and links
out of Git and logs. Check source changes from setup for approved public
branding and content. Obtain owner approval before connecting live accounts,
granting agent access, sending real messages, incurring charges or deploying.

## Change, deploy and prove

Read `CONTRACT.md` and the seed notes below. Change the UI, rules, schema or
infrastructure to meet the company’s requirements. Run typecheck, the tests
your change touches and `rer build`. Exercise the affected journeys. CI runs
`rer verify`. Use the owner-approved account and settings for
`rer deploy`. After an authorized deployment, run `rer smoke` against that
environment and check the declared job and its cleanup. Use synthetic records
and local mail sinks during development. The owner handles provider sign-in
and payments.

Every private route and server function checks the native session and role
itself; a route guard is not enough. A lookup by a request-derived name uses
`Object.hasOwn`. Deploy secrets and mail settings go in a private mode-0600
`--env-file`, never in deploy.json or on a command line.

## Take an update

Read the target tag's release notes (RELEASE.json and CHANGELOG.md in a
published seed) and confirm its provenance. Record the current
commit, back up the installation and rehearse restore as described below.
Commit the owner's source changes before creating a separate update worktree.
Replace `vX.Y.Z` with the exact seed release tag:

```sh
git worktree add -b review-update ../seed-update HEAD
cd ../seed-update
git fetch https://github.com/just-every/run-vane.git refs/tags/vX.Y.Z
git merge-base HEAD FETCH_HEAD && git merge FETCH_HEAD
```

Merge when the release and checkout share Git history. For a managed copy
with separate history, use its documented updater, or review the diff between
the previous and target release and apply it on the candidate. Preserve owner
changes, settings and applied migration files. Rehearse a schema change by
restoring at the old revision first, then switching to the candidate in that
disposable checkout. Run the candidate's `rer install` and `rer setup` with
the same local owner and origin to apply pending migrations. Check the
restored data, sign-in, owner requirements and affected journeys. Stop the app,
refresh the edition source lock if present, then run `rer verify`. Keep the
pre-update source and tested backup together for rollback.

Once the owner approves the cutover, stop the app and take a fresh backup.
For a local install, return to the original checkout and run
`git merge --ff-only review-update`, then repeat the tested install, setup
and sign-in checks there. If the owner branch has changed, reconcile the
candidate and rehearse again. For hosted cutover, follow the seed's
deployment procedure with the approved environment and credentials.

A seed release may already carry its new rer pin. For a separate pin move
with recorded agent-door copies, use a public Base checkout. From the seed
root, run:

```sh
git clone https://github.com/runeditrun/base.git ../base
node ../base/foundation/pin-move.mjs --to VERSION
```

Use the target rer version for `VERSION`. Review the reported edition
migrations and pass `--edition-migration ID` for the ones the owner approves.
Run the seed's door tests. For an edition with a source lock, stage the
reviewed source changes and run `rer run source:lock` if declared, or use
the seed's documented lock command. Run its source check after locking.

## Agent door and data

Keep the shared [agent door](https://github.com/runeditrun/base/blob/main/modules/agent-door/ADOPTING.md)
and its declared conformance journey current with the rer pin. Enforce live
authority, scoped grants and consent at the server. Require native human
approval when the door declares it. Preserve audit and erasure guarantees.

Keep applied migrations byte-for-byte and put schema changes in new numbered
files. Use the product’s signed-in move-in flow to review and reconcile
incoming records.

## Back up and restore

Stop running dev and preview servers before taking a local backup.

```sh
rer export --output exports/before-change.rer
```

Keep the archive private, encrypted and separate from the installation.
Record its checksum, source revision and rer pin. For a restore drill, make
a separate empty checkout at the recorded revision. Use local-only setup
answers for the drill. Stage a mode-0600 copy of the archive under its
`exports/` and run:

```sh
rer install
rer import --input exports/before-change.rer --yes
rer setup --answers PATH --non-interactive
rer dev
```

Check records, attachments and owner access. Sessions and credentials stay
outside the archive. Before a real cutover, confirm how staff will receive
fresh invites and which provider connections and agent grants require
renewed approval. Keep private settings separately. If recovering an older
archive, follow the seed's erasure policy and use a later erasure journal
with `--journal` when available. Keep the live installation intact during
the drill.

Plain `rer export` backs up the local copy. For a hosted install, use the
seed's documented hosted backup and restore for the correct environment.
Run `rer describe` to inspect the seed's capabilities. Some seeds support
`rer export --target remote` through their adapter.
Verify coverage of databases, files and other durable data before relying
on a hosted backup. A database-only dump leaves object storage behind.

<!-- The sections above are Base's, regenerated from Base's foundation/template/AGENTS.md. Everything below is this seed's own and is kept as it is. -->

## Work on Vane

Use a private setup answers file with `OWNER_EMAIL` and the company's name
and time zone in `company`. An optional `company.website` registers its origin
as the first site if the installation has no sites. Keep real company answers
and generated branding and first content in the company's own edition.

Vane's project ID is `analytics/vane` and its catalogue ID is `vane`. Start
with [Adapt Vane](docs/adapt-vane.md) for branding, site settings, approval and
reporting. Use [Run locally](RUN-LOCALLY.md) for sign-in, mail and deployment.
The product code lives in `src/vane/` and the Worker entry is `src/server.ts`.

Use native owner/operator sessions. Enforce the actor's current site access in
each private HTTP handler and server function. Keep secrets and data access
in server-only modules. Native site commands require owner approval. The company decides delegated
selector repairs through the live policy class. Preserve collection consent, data retention, erasure and archive behavior.

[Company agents](docs/agents.md#company-agents) use the scoped analytics and tracking
tools in `agent-surface.json`. Preserve sponsor mapping, scope checks and audit.
Run the agent-door conformance with `rer verify`.

For the [paired Business door](https://github.com/runeditrun/agent-harness/blob/d988a618fe3654f82ce77114d139969b72731bf5/skills/operate/SKILL.md#the-door), request `vane:read` for the Vane installation with `rer business call app.access`.
For organic page comparisons only, request additional `vane:search` permission
with a site analyst, admin or owner sponsor. See [Google Pacific dates](docs/agents.md#choose-a-landing-page-for-organic-search)
and [Bing source weeks](docs/agents.md#compare-bing-landing-pages).
For [manual launch notes](docs/launch-notes.md), request separate
`vane:annotations` with `vane:read`. Check site-local dates and the current
revision. Keep launch timing separate from traffic attribution.
For history from [Google Analytics](docs/move-from-google-analytics.md) or [Plausible](docs/move-from-plausible.md), request
separate `vane:history` with `vane:read` and an owner sponsor. Preview, check the
counts, apply, then read back. Keep imported figures apart from Vane's own.
For [saved funnels](docs/signup-funnels.md), request separate `vane:funnels`
with `vane:read`. Inspect origin and version before changing one name.
By default analysts and admins need owner approval. Compare saved and inline steps
over site-local dates and qualify incomplete coverage.
For [campaign goals](docs/campaign-goals.md), request additional `vane:goals`
on the paired door. Inspect the exact site before each new change. Use an
owner sponsor for standing live authority or check [Team delegation](docs/delegation.md).
Analysts and admins otherwise need owner approval. For delegated goal or
funnel saves also request `vane:manage`, confirm `vane.management.inspect`
for the exact site and include the returned `delegation_revision`.
Respect company reviews and holds. Only the owner changes delegation in Team.
For [local roll-ups](docs/agents.md#save-and-read-a-local-roll-up), request
additional `vane:rollup` with a current admin or owner for every site.
Request additional `vane:repair` permission only for tracking writes. Follow
the company review choice and the sponsor’s native site access.
Keep the short-lived bearer in memory and use it at the returned MCP resource.
For [scheduled work](https://github.com/runeditrun/agent-harness/blob/d988a618fe3654f82ce77114d139969b72731bf5/skills/manage-on-schedule/SKILL.md#scheduled-authority), follow the company's standing access and holds.

Stage intentional edits, then update the edition source lock.

```sh
node scripts/edition-authoring/cli.mjs changes
node scripts/edition-authoring/cli.mjs lock
node scripts/edition-authoring/cli.mjs check
git add sources.lock.json
```
