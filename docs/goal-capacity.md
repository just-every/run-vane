# Add goal 21 without losing the first twenty

Local rehearsal on 2026-12-21 UTC, Vane 0.1.42, rer 0.2.262, migrations
through 0136. A site can use **50 page and scroll rules combined** and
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
No schedule, public report, sharing, alert or delivery is required.

## Why bound overlap

The original build refused rule 21 with HTTP 400. A synthetic batch of
1,000 distinct IDs at one path matching 20 page rules returned HTTP 500
and accepted zero. The old insert serialized a full page for each match.
The candidate binds each matched page once with its names, splits JSON
near 1 MB below D1's 2 MB value limit, and expands names inside the same
guarded transaction. A scroll ping uses one update and at most one insert
for all qualifying names. Neither path binds a parameter per goal.

A full 1,000-page batch can still fan out to 80,000 goal rows at 50 plus
30 recovered rules. With maximum-length ASCII names, the built local Worker
measured 6,255 config bytes, about 16 seconds and 407,706 D1 rows written
including derived data. Replay accepted zero new pages. The summary took
about 5.5 seconds and read 14.9 million rows. All 80 labels had 1,000 hits.
This cost motivates stopping at the tested bound. Use smaller batches for
heavy overlap. These synthetic results cover one shared path and visitor.
Hosted CPU, D1 latency, quotas, many distinct contexts, long histories
and concurrent peak traffic remain unproved.

## Reverse and return

Stop submissions, retries, schedules and queue consumers. Reconcile
outstanding approvals and receipts, drain work, pause agents and take a
tested backup. Keep the current database, migration history, policies,
grants, reviews, revocations and receipts together. Never trim the settings
or revert the database just to fit the old limit.

The original .42 build reads all 21 names but refuses to revalidate the
full document. A shorter replacement could pass. Before switching code,
isolate externally, allowing only authorized owner inspection via
`GET /api/vane/sites`. Block every other route including native forms,
approvals, provisioning, collection and MCP. Disable non-HTTP writers too.
Agent Pause alone leaves native writes open. Record the collection gap.
Return to the capable build before restoring access. Verify settings,
versions, history, counts, policy, withdrawals and outstanding work before
resuming. Recheck rights and recover original receipts under live policy.

Keep the untouched 9b4c23c2 build outside the checkout. After building
the candidate run the following with the pinned Node and process reaper.

```sh
VANE_42_DIST="$HOME/base-dist" "$HOME/reap" node --test tests/goal-capacity-reversal.journey.mjs
"$HOME/reap" node --test tests/goal-capacity.test.mjs tests/goal-volume.test.mjs
```

For integration after snapshots and retirement (488201b2), retain their
history, authority and retirement semantics. Count active page and scroll
rules together. A replacement or retirement at capacity must remain
possible. Reconcile discovery and the source lock, then retest retiring
one of 21, reading earlier outcomes and reusing the slot. This independent
candidate does not include those topics.
