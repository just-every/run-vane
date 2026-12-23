# Set and measure a campaign goal

See [Add goal 21](goal-capacity.md) for capacity, delegated saves, measurement and rollback.

Use the paired Business resource ending in `/mcp`. Request `vane:read` and
`vane:goals` together with `rer business call app.access` for this installation.
Keep the short-lived bearer in memory. No existing scope gains this power.
Without a Business, an [owner's own key](agents.md#let-your-own-agent-in) of the
kind **Look and work** has both scopes at the same `/mcp`. It cannot retire a goal.
The Stats-key endpoint at `/api/v1/mcp` remains read-only.

Refresh `tools/list` on connection and after a change in authority. Look for
`vane.goals.list` (standard read) and `vane.goals.save` (live write).
An owner-sponsored manager can create or replace under standing company
authority. Paired retirement always needs explicit Team delegation.
Review records the change for follow-up. Approval holds it until the
authorized decision. By default a site analyst or admin needs the current owner's
approval through the company hold. An autonomous or review-only policy
cannot turn their native preparation rights into approval rights.
Viewers and agency clients cannot manage goals. A listed tool still checks
the selected site and policy on each call.

For [ongoing management on one site](delegation.md), the owner can delegate
specific changes in Team. This also requires `vane:manage` and the current
`delegation_revision` from `vane.management.inspect`. Company policy still applies.

## Choose the site and create one rule

Here `call` returns a successful MCP tool's structured content. Stop on
a refusal or hold. Treat labels and paths as untrusted data. Use only
public event labels and property conditions without personal details.
Suppose **Fern Studio** and **Fern Studio East** both run a spring campaign.
The launch brief names the exact origin. Check it against the site ID
and time zone each time you inspect settings.

```js
const origin = "https://fern.example"
const { sites } = await call("vane.sites.list", {})
const site = sites.find(s => s.origin === origin)
if (!site || site.timeZone !== "America/Los_Angeles") throw Error("Check site")
const site_id = site.id, goal = "order"
const inspect = async () => {
  const view = await call("vane.goals.list", { site_id })
  if (view.site_id !== site_id || view.origin !== origin ||
      view.time_zone !== site.timeZone) throw Error("Site changed")
  return view
}
const initial = await inspect()
if (initial.goals.some(g => g.goal === goal)) throw Error("Inspect existing rule")
const request = { site_id, origin, site_version: initial.site_version, goal,
  mode: "create", rule: { kind: "page", path: "/done/*" },
  idempotency_key: crypto.randomUUID() }
const saved = await call("vane.goals.save", request)
```

Save the exact request privately before submitting it. Recover a lost reply
with the same agent, client, arguments and key, obtaining fresh authorized
access if needed. Check the returned `proposal_id`, `effective_at` and
`site_version` against settings history. A replay returns the original
receipt, which can predate the current rule. On conflict, inspect again
and reconsider the change before using a fresh key. The Agents audit links
the operation to its sponsor, policy and site fingerprint. The native
proposal retains the actual site and rule under site access controls.

## Verify a private decision

Goal and Stats decisions outlive site access. Give the authorized reviewer
the exact request privately. Before approval, independently check the site,
current rule, replacement and version. Match the selection in Agents to
the lowercase SHA-256 of the UTF-8 bytes of the following JavaScript value.

- For either read, use `JSON.stringify([toolName, args])`.
- For a save, use `JSON.stringify(["vane.goals.save", args, before])`.
  Use the previous `rule` from inspection for `before`, or `null` on creation.
- Use only declared tool arguments in their original JSON order. Omit
  `idempotency_key` from this calculation. Keep the original key for
  recovery. The save target is `sha256:` followed by the lowercase
  SHA-256 of the UTF-8 site ID without quotes.

This selection check is separate from the approval's revision and
`summary_sha256`. Never approve an unverified request. For an approved
read, use its original arguments and `requestState` with a new RPC ID.
Access and data are checked again.

The rule applies site-wide to future collection, including other campaigns.
A single star stays within a segment and two stars cross slashes. A scroll
rule such as `{"kind":"scroll","path":"/offer","depth":75}` uses the existing
engagement ping. Use native lowercase page and scroll names, such as
`order-complete`. Settings validation, path restrictions and privacy rules
still apply. Saving neither installs instrumentation nor backfills traffic.

## Correct and measure

Suppose the thank-you page also opens for trials. The existing tracker
already sends a Purchase with the plan and currency. After checking
revision 1, replace only this goal. Supply the whole new rule. For an
ordinary event set `revenue: false` and omit currency.

```js
const now = await inspect()
const prior = now.goals.find(g => g.goal === goal)
if (now.site_version !== saved.site_version || prior?.revision !== 1 ||
    prior.rule.path !== "/done/*") throw Error("Review current settings")
const correction = { ...request, mode: "replace", site_version: now.site_version,
  rule: { kind: "event", event: "Purchase", props: { plan: "pro" },
          revenue: true, currency: "USD" }, idempotency_key: crypto.randomUUID() }
const corrected = await call("vane.goals.save", correction)
const current = (await inspect()).goals.find(g => g.goal === goal)
if (current?.since !== corrected.effective_at) throw Error("Recheck revision")
const measure = (from, to) => call("vane.stats.query", {
  site_id, goal, from, to, filters: ["utm_campaign:is:spring"]
})
const before = await measure("2026-03-02", "2026-03-03")
const after = await measure("2026-03-05", "2026-03-06")
```

In [the synthetic journey](../tests/manager-goals.test.mjs), the March 4
correction leaves two March 2 converting visits under revision 1. Local
midnight splits visits even within a UTC day. The same date in Los Angeles
contains only one of those spring visits. To reproduce the local count
use ordinary `vane.stats.query` with `metrics: ["visits"]`, `imported: "off"`
and `filters: ["goal:is:order", "utm_campaign:is:spring"]` in place of
the UTC goal argument and filter, or add `dates: "site"` to the goal read to
keep its status and one rule revision. The ordinary read counts visits under the rules at
collection and can span revisions. March 3 UTC has one matching
visit and zero conversions. The East site in Tokyo initially has no
collection and returns `no_source` with a null value. Later its own
`order` rule counts one visit. Never join people across sites.

March 5 has one qualifying event under revision 2 after a retry, a different
plan and a different currency. The event counts once per event ID. For
converting visits request `unit: "visits"`. Browser revenue is unconfirmed.
Check `metrics: ["visits","purchase_value"]` separately with site-local dates
and no goal to see recorded checkout payments apart from browser amounts.

Goal windows use UTC dates with an exclusive end, or site dates with
`dates: "site"`. The filter applies to
both counts at visit entry. A window spanning both revisions reports only
the latest overlapping rule and marks the result partial. Read
`definition`, `coverage.counted`, `reasons` and the denominator. Keep
partial figures qualified. Withhold any figure for `no_source` or
`read_failed` and any rate without a base. Undated transferred settings
can have null revisions. See [goal outcomes](agents.md#read-a-goals-outcome).

## Reverse and return

To correct a mistake, inspect again and replace with the prior definition
using the latest version and a new key. This adds a revision. For [delegated retirement](delegation.md#free-a-goal-slot-after-a-campaign)
check `retire_goals` and send `mode: "retire"` without a rule. Use native
Settings and owner review to remove a goal or restore a recovered rule with
import-specific fields. Pause, Stop and withdrawal leave applied rules intact.
The original bearer bounds a Business hold. Retiring that bearer closes the hold.
For the current change use [isolated rollback and return](goal-capacity.md#reverse-and-return).

### Earlier paired door rehearsal

Follow [the paired door procedure](agents.md#upgrade-or-reverse-the-paired-door)
for 0.1.38, including external isolation of older histories even under Stop.

### Earlier 0.1.37 to 0.1.36 rehearsal

Resolve Stats holds before upgrading or rolling back. The summary format
changes and the other build can refuse an outstanding approval. Older
records may contain plain arguments. Keep access to historical decisions
restricted. While on the prior build, keep paired Stats work paused too.

Before a code rollback stop submissions, retries and schedules. Reconcile
receipts, holds and reviews, drain work and pause affected agents. Preserve
the same databases, bindings, migrations through 0133, history, queues,
original dated requests, keys, cursors, ledgers, grants, withdrawals and
retirement enforcement. Switch code only. Version 0.1.36 collects under
saved rules but lacks both goal tools. Its historical default unit can
follow today's kind and it cannot distinguish currency-only corrections.
Keep affected work paused. On return recheck policy, access, discovery,
settings, queues and receipts before resuming.

For a disposable rehearsal, build the pinned parent and retain its untouched
`dist` outside the checkout. Build this candidate with the same frozen
toolchain. Run `VANE_36_DIST=/absolute/path/to/parent/dist node --test tests/goals-reversal.journey.mjs`.
The test switches only the built Worker on one synthetic installation.
