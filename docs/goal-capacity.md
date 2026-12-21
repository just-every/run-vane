# Add goal 21 without losing the first twenty

Local rehearsal on 2026-12-21 UTC, Vane 0.1.46, rer 0.2.262, migrations
through 0136. A site can use **50 active page and scroll rules combined** and
separately 30 custom goals. A recovered page or scroll rule stored in
`customGoals` uses a custom slot. Each matching name counts independently.
Never add their conversion counts to estimate distinct visitors.

## Work one campaign

For a native change, open the exact site's **Collection settings**. Keep
every existing line and append `deep=/offer@75` after the twenty rules.
For a page load instead use `offer-seen=/offer`. Prepare the proposal,
check the full settings in **Approvals** and have the owner approve.
Reopen Settings and compare the lines by name. The commands API accepts
a complete replacement. Omitting rules can remove them. Preserve custom
rules, consent, retention and reporting settings.

For a delegated analyst, follow [Team delegation](delegation.md) once for
the correct sponsor, agent, origin and goals permission. Leave unrelated
rights alone. Request `vane:read vane:goals vane:manage` for this installation
through Business. Use the paired MCP resource and refresh `tools/list`.
Review records the operation without a per-call decision. Respect any
approval hold, Pause or Stop. A refusal or withdrawn grant ends work.

With the [campaign guide's call helper](campaign-goals.md), select the
approved site ID and run this example only for the indicated origin.
Keep the request privately before submitting it.

```js
const access = await call("vane.management.inspect", { site_id })
const view = await call("vane.goals.list", { site_id })
const origin = "https://fern.example"
if (!access.goals || !access.delegation_revision ||
    [view, access].some(v => v.site_id !== site_id || v.origin !== origin) ||
    view.goals.some(g => g.goal === "deep")) throw Error("Recheck site and grant")
const request = { site_id, origin, site_version: view.site_version,
  delegation_revision: access.delegation_revision, goal: "deep", mode: "create",
  rule: { kind: "scroll", path: "/offer", depth: 75 },
  idempotency_key: crypto.randomUUID() }
const saved = await call("vane.goals.save", request)
```

Retry a lost reply with identical arguments and key. Reconcile the receipt,
proposal, audit and any review before another write. On a stale version
inspect again. Compare every previous rule and revision with the new list.
For a correction use `replace` with the fresh version and a new key.
Restore the prior rule the same way. Earlier measurements keep their dates.

For an ended UTC day after approval call `vane.stats.query` with
`{site_id, goal:"deep", from:"2026-03-02", to:"2026-03-03"}` and repeat
for an earlier name. Qualify partial coverage and withhold missing or failed
figures. For visits that converted, use ordinary Stats with site-local
dates, `metrics:["visits"], imported:"off", filters:["goal:is:deep"]`.
Keep public reporting, sharing, schedules and alerts off for this exercise.

## Replace a finished campaign at capacity

A correction with `replace` can change a page rule to scroll even at 50.
Rule 51 and custom goal 31 are refused. To free a slot for a different
campaign, follow [the worked retirement and replacement](delegation.md#free-a-goal-slot-after-a-campaign).
The owner must explicitly grant **Also retire goals** in Team. Older grants
keep their limits. History uses no slots. Check both the old outcome and
the new settings after a change.

In the local mixed test, a load of `/offer` followed by 50%, 80% and 80%
scroll readings produced one pageview, one visit and one hit per matching
rule, including rule 50. Thirty custom event rules remained separate.
On a second full site the analyst retired a page rule, filled its slot and
later reused its name for an event after freeing a custom slot. March 2 UTC
still showed one converting visit under revision 1. March 6 had no active
rule. March 8 showed zero events under revision 2. The saved investigation
kept its original evidence. Public sharing and scheduled reporting stayed off.

## Why bound overlap

The retained 0.1.44 release refused rule 21 with HTTP 400. On a separate
synthetic installation, a batch of 1,000 distinct page IDs matching 20
rules returned HTTP 500 and left zero pageviews and zero goal hits.
The old insert repeated a complete page for every match.

The candidate binds each matched page once with its names, splits JSON
near 1 MB to stay below D1's 2 MB value limit, and expands names inside
the same guarded transaction. A scroll ping uses one update and at most one insert
for all qualifying names. Neither path binds a parameter per goal.

A full 1,000-page batch can still fan out to 80,000 goal rows at 50 plus
30 recovered rules. With maximum-length ASCII names, the built local Worker
measured 6,255 config bytes, 18.2 seconds and 407,706 D1 rows written
including derived data. Replay took 217 ms and accepted zero new pages.
The summary took 8.2 seconds and read 14,938,041 rows. All 80 labels had 1,000 hits.
This cost motivates stopping at the tested bound. Use smaller batches for
heavy overlap. These synthetic results cover one shared path and visitor.
Hosted CPU, D1 latency, quotas, many distinct contexts, long histories
and concurrent peak traffic remain unproved.

## Reverse and return

Keep reporting off and hold affected approvals, actions and paid reads.
Externally isolate affected reads and writes even through Business Stop,
undo and return. Include independent Stats keys, audit and histories.
Stop submissions, retries, schedules and queue consumers. Reconcile
outstanding approvals and receipts, drain work, pause agents and take a
tested backup. Keep the current database, migration history, policies,
grants, reviews, revocations and receipts together. Never trim the settings
or revert the database just to fit the old limit.

The released .45 Worker can read 21 active rules. A complete settings
write exceeds its limit, but a shorter replacement can silently lose rules.
It also lacks the separate retirement right. Before switching code, isolate externally, allowing only
authorized owner inspection via
`GET /api/vane/sites`. Block every other route including native forms,
approvals, provisioning, collection and MCP. Disable non-HTTP writers too.
Agent Pause alone leaves native writes open. Record the collection gap.
Return to the capable build before restoring access. Verify settings,
versions, history, counts, policy, withdrawals and outstanding work before
resuming. Recheck rights and recover original receipts under live policy.

Keep reporting off. Keep the same bindings, access retirements, erasure
journal and signed policy head. Recheck the paired installation and exact
policy limits. The rehearsal starts on the unmodified release, upgrades,
retains 21 active rules and a retired name during isolated reversal, then
checks the original review receipt, enforcement and dated outcomes on return.

For undo keep signed .45 (`e34995a2294903bbf5794985dc5ed0a9624a4a33`)
and its matching assets together. Reload all editors on return. Reconcile
privately against the originals. Do not convert, reissue, widen, replay
or rewind.

### Earlier .44 rehearsal

The .44 Worker also lacks the newer paired read and exact policy checks.
Use the untouched release `8ae3ebff1156f656e145c5cca60bdee754186ceb`
built separately with its migrations. From the built candidate, run the
following with the pinned Node and process reaper.

```sh
VANE_STATS_ROOT="$HOME/vane44" "$HOME/reap" node --test tests/goal-reversal.journey.mjs
"$HOME/reap" node --test tests/goal-capacity.test.mjs tests/goal-volume.test.mjs tests/goal-retirement.test.mjs
```
