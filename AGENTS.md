# Vane: agent instructions

Vane is a Run Edit Run seed at just-every/run-vane with the run site run-vane.com.
Run commands from the seed root. Use the exact `@runeditrun/rer` version in
`package.json` for package-mode seeds. For example, run
`npx -y --cache .rer-home/npm @runeditrun/rer@PIN dev` with the recorded pin.

## Launch for review

Run `rer dev` for a local look. It sets up a fresh checkout on its own.
Share the ready address and keep `RER_OPEN`, a sign-in credential, private to
the owner. Stop with `rer dev --stop` before building or verifying.

## Set up for a company

Run `rer install`, then `rer setup --answers PATH --non-interactive` with
a private mode-0600 JSON file keyed by `rer-setup.json`. Use the company's
approved details and owner mailbox. Keep answers, credentials and sign-in
links out of Git and logs. Use `rer dev` to check setup and sign-in locally.
Follow [bring-it-up](https://github.com/runeditrun/agent-harness/blob/main/skills/bring-it-up/SKILL.md)
for handover and owner approvals.

## Change, deploy and prove

Read `CONTRACT.md` and the seed notes below. Change the UI, rules, schema or
infrastructure to meet the company’s requirements. Run typecheck, the affected
journeys and `rer build`. Use the owner-approved account and settings for
`rer deploy`. After an authorized deployment, run `rer smoke` against that
environment and check the declared job and its cleanup. Use synthetic records
and local mail sinks during development. The owner handles provider sign-in
and payments.

## Take an update

Follow [take-update](https://github.com/runeditrun/agent-harness/blob/main/skills/take-update/SKILL.md)
to merge the release tag and rehearse schema changes on restored data.
For a rer pin move, run `node /path/to/base/foundation/pin-move.mjs --to VERSION`
from the seed root. Review the reported migrations and run the door tests.
Regenerate the edition source lock after the last source or documentation change.

## Agent door and data

Keep the shared [agent door](https://github.com/runeditrun/base/blob/main/modules/agent-door/ADOPTING.md)
and its declared conformance journey current with the rer pin. Enforce live
authority, scoped grants and consent at the server. Require native human
approval when the door declares it. Preserve audit and erasure guarantees.

Keep applied migrations byte-for-byte and put schema changes in new numbered
files. Back up before destructive work and rehearse restore in an empty
destination. Use the product’s signed-in move-in flow to review and reconcile
incoming records. Keep exports private and follow
[backup-and-restore](https://github.com/runeditrun/agent-harness/blob/main/skills/backup-and-restore/SKILL.md).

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
in server-only modules. Site commands are prepared before an owner approves
them. Preserve collection consent, data retention, erasure and archive behavior.

[Company agents](docs/agents.md#company-agents) use the read-only site and stats
tools in `agent-surface.json`. Preserve sponsor mapping, scope checks and audit.
Run the agent-door conformance with `rer verify`.

Stage intentional edits, then update the edition source lock.

```sh
node scripts/edition-authoring/cli.mjs changes
node scripts/edition-authoring/cli.mjs lock
node scripts/edition-authoring/cli.mjs check
git add sources.lock.json
```
