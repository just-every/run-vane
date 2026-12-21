# Delegate goals and funnels

An owner can let one company agent maintain conversion definitions on one
site. Choose goals, funnels or both. The sponsor keeps their existing role.
A site grant alone still leaves an analyst or admin, including a site admin,
needing the current owner's approval for paired goal creation, replacement
and funnel saves. An owner sponsor can already make those changes under
company policy. Paired goal retirement requires separate delegation.
Native proposals still go to the owner.

## Set up one agent

1. In **Team**, check that the sponsor is an active Business teammate with
   explicit analyst or admin access to the intended site. Viewers and agency
   clients are ineligible. Have the agent use the paired Business door once,
   for example to call `vane.sites.list` with `vane:read`.
2. As owner, open **Team** and expand **Delegate** beside that person. Match
   the agent ID with the company's records. Check the exact origin. Choose
   one site and tick **Create and replace goals**, **Create, replace and
   retire funnels**, or both. To let the agent retire a goal as well,
   tick **Also retire goals** alongside **Create and replace goals**.
   Select **Delegate selected changes**.
3. Check the existing Business policy with the company. These saves still
   use the **live** class. A company can keep owner approval for live work
   generally and use a more specific rule for seed `vane` and this agent ID.
   Use a dedicated agent with only the scopes below. A live rule can also
   affect other live work for that agent. Team changes no policy.
4. Through `rer business call app.access` request `vane:read`, `vane:manage`
   and only the needed scopes from `vane:goals` and `vane:funnels`. Keep the
   bearer in memory and use the returned MCP resource ending in `/mcp`.
   Refresh `tools/list`. The separate Stats endpoint stays read-only.

Autonomous saves take effect immediately. Review also records the applied
change for follow-up. Approval waits for the required decision including
the current owner. A block prevents the save. Never resubmit a hold through
a different route. No delegation here sends messages, publishes a change,
repairs tracking, changes access or edits collection or consent settings.

## Set a goal and measure a signup path

Here `call` returns the structured content of a successful `tools/call`.
Stop on any hold or refusal. Select the exact site from `vane.sites.list`
and check the returned origin against the intended address before saving.
This example needs both rights and a site that counts these paths.

```js
const site = { site_id }
const rights = await call("vane.management.inspect", site)
if (!rights.goals || !rights.funnels || !rights.delegation_revision)
  throw Error("Check Team and the Business scopes")
const target = snapshot => {
  if (snapshot.site_id !== site_id || snapshot.origin !== rights.origin ||
      snapshot.origin !== expectedOrigin) throw Error("Check site")
  return { site_id, origin: snapshot.origin, site_version: snapshot.site_version,
    delegation_revision: rights.delegation_revision,
    idempotency_key: crypto.randomUUID() }
}
const first = await call("vane.goals.list", site)
const goal = { ...target(first), mode: "create", goal: "joined",
  rule: { kind: "page", path: "/thanks" } }
const result = await call("vane.goals.save", goal)
```

Check that the name is unused before creating it. Confirm the new rule and
effective time. Rules apply to future collection. Read the site again because
the goal consumed the previous settings version.

```js
const latest = await call("vane.funnels.list", site)
const funnel = { ...target(latest), mode: "create", name: "signup",
  unit: "visits", steps: ["/offer", "/start", "goal:joined"] }
const saved = await call("vane.funnels.save", funnel)
const period = { site_id, from: "2026-03-01", to: "2026-03-04" }
const outcome = await call("vane.stats.query", { ...period, goal: "joined" })
const paths = await call("vane.stats.query", { ...period, dimension: "funnel" })
```

Use an observed window after setup. The end date is exclusive. Goals use
UTC and funnels use site-local days. Check status, reasons, rule revision
and coverage before quoting figures. Qualify partial results and withhold
unavailable figures. In the synthetic UTC journey three visits started,
two reached the second step and one finished in order. Two visits reached
the goal because one visited the confirmation page before the second step.

Inspect again before correcting one name with `replace`. Current funnel
steps apply to retained activity. To retire a funnel send its name and
`mode: "retire"` with a fresh target and omit steps and unit. To undo, save
the previous definition against the latest version. For goal retirement
follow the separate steps below. See [campaign goals](campaign-goals.md) and
[signup funnels](signup-funnels.md) for validation and decision checks.

## Free a goal slot after a campaign

Only the owner enables retirement in Team. Existing grants, including
both goals and funnels together, leave it off. To opt in, reconcile pending
work, end the old delegation and select the required permissions again.
Funnel authority stays independent. The owner's Settings and Approvals
route remains available. An owner sponsor, a live approval or an old
`goals` right alone cannot authorize paired retirement.

Request `vane:read vane:goals vane:manage` at the paired resource. Check
`tools/list` for `retire` on `vane.goals.save`. Treat missing or false
`retire_goals` as disabled. Suppose all 20 page and scroll slots are full
and the brief names the first revision of a finished campaign on the
selected origin. Check the rule before freeing its slot.

```js
const site = { site_id }
const auth = await call("vane.management.inspect", site)
const view = await call("vane.goals.list", site)
const prior = view.goals.find(g => g.goal === "spring")
if (!auth.retire_goals || !auth.delegation_revision ||
    auth.site_id !== site_id || view.site_id !== site_id ||
    auth.origin !== expectedOrigin || view.origin !== expectedOrigin ||
    prior?.revision !== 1 || prior.rule.kind !== "page" ||
    prior.rule.path !== "/spring/done") throw Error("Check campaign and authority")
const request = { site_id, origin: view.origin, site_version: view.site_version,
  mode: "retire", goal: prior.goal, delegation_revision: auth.delegation_revision,
  idempotency_key: crypto.randomUUID() }
const ended = await call("vane.goals.save", request)
const refreshed = await call("vane.goals.list", site)
if (ended.rule !== null || refreshed.site_id !== site_id ||
    refreshed.origin !== expectedOrigin || refreshed.site_version !== ended.site_version ||
    refreshed.goals.some(g => ["spring", "summer"].includes(g.goal)))
  throw Error("Reconcile settings")
const replacement = await call("vane.goals.save", { ...request,
  site_version: refreshed.site_version, mode: "create", goal: "summer",
  rule: { kind: "page", path: "/summer/done" }, idempotency_key: crypto.randomUUID() })
const spring = await call("vane.stats.query", { site_id, goal: "spring",
  from: "2026-03-01", to: "2026-04-01" })
```

Omit the rule for retirement. A funnel step or experiment using the goal
blocks the change. Check with the owner and handle dependencies separately
under their own authority. Never cascade. Each save has its own live
decision, receipt and effective time. On a hold or refusal stop and
reconcile before continuing. Check the proposal in Approvals and
`agent.goal.retire` in Audit. Retry lost replies exactly as described below.

Page and scroll goals share 20 slots. Custom goals have their own limit of
30. Retirement stops future matches and leaves retained results in place.
For a dated rule, check UTC `definition.revision`, `since`, `until` and
`coverage.counted`. The current revision is null while retired. A gap has
no figure. Recreating the same name starts another revision, even with the
same rule. A spanning window measures the latest overlapping revision only.
Ordinary Stats filters still use site-local dates and the stored goal name.
Prefer distinct names for separate campaigns. Undated transferred rules
cannot establish a historical interval. To reverse a retirement, inspect
again and create the prior rule with a free slot and fresh key. Use owner
Settings for import-specific fields. This cannot backfill the gap.

## End delegation and reconcile work

In **Team**, expand **Delegated** for this person and agent and select
**End delegation**. Confirm that inspection returns no standing rights.
End the old delegation before changing sites or permissions. Saving team
access again, losing the role, changing the primary origin or owner,
erasing site history and Business Stop also end delegation. Re-enabling
creates a different revision. Removing a delegation leaves saved definitions
and ordinary reporting access intact. Remove native site access or withdraw
Business access as well if the manager should lose reads.

Both local and Business pause stop calls. Stop, consent withdrawal and
bearer retirement prevent use of the affected access. Recheck discovery,
site and delegation after a change. A former revision cannot authorize a
new request, release a held save or recover its private receipt after
revocation. Never add a revision to an earlier request.

If a reply is lost, retry the identical arguments and write key under the
same agent, client and consent. Compare the original receipt with today's
decision. A refusal leaves the original effect unresolved. Check native
Approvals and Audit before starting new work. Reviewers should privately
verify the selection fingerprint using the [goal](campaign-goals.md#verify-a-private-decision)
or [funnel](signup-funnels.md#verify-and-recover-a-decision) procedure,
including the delegation revision in the arguments. Preserve the original
argument order. Decision summaries omit the site, paths and names.

## Upgrade, reverse to 0.1.40 and return

Keep rer 0.2.262 paired. Drain requests and retries and reconcile reviews
and pending decisions. Pause affected agents. Back up and apply
`0136_vane_management.sql` once after 0135. Switch the Worker. The new
installation authority starts empty and stays out of history archives.

Before reversing, repeat the drain and reconciliation. End any delegation
that should stay off on return. Keep the migrated store, bindings, grants,
withdrawals, retirements, erasure journal, queues, audit, original requests,
keys and ledgers. Switch only the Worker. Keep delegated work paused.
The old Worker lacks inspection and ignores the new argument, so a retry
can conflict with the stored digest. It still requires owner approval.
Do not reuse keys for fresh requests or restore an older store.

On return verify the origin, current scope and rights, company policy,
denials, decisions, receipts and counts before resuming. Rehearse with an
untouched .40 build, its package.json and migrations in a separate directory.

```sh
VANE_40_ROOT=/absolute/path/to/parent node --test tests/management-reversal.journey.mjs
```

## Retained 0.1.42 reversal and return

2026-12-21 UTC. Keep rer 0.2.262 and migrations through 0136 unchanged.
The extra right is recorded on a new owner-issued delegation revision.
A .42 regrant issues a plain revision and leaves retirement disabled.

Pause agents, drain writes and retries, reconcile holds, reviews and
receipts, and back up the store. End any grant that should stay off.
Switch only the Worker, retaining bindings, policy, grants, queues, audit,
ledgers, withdrawals, bearer retirements and erasure journal. Keep
retirement work paused. The .42 Worker rejects this mode and cannot show
the extra right in Team. It can still read retained local Stats filters.
Its UTC goal tool needs an active name. Do not recreate a goal to read it.
On return check discovery, origin, rights, policy, denials, recorded counts
and original receipts before resuming. Never restore an earlier ledger.

Rehearse with an untouched .42 build and its migrations and package.json.

```sh
VANE_42_ROOT=/absolute/path/to/parent node --test tests/goal-retirement-reversal.journey.mjs
```

For .44 integration after .43, preserve both sets of discovery instructions
and the snapshot reads. Reconcile the combined source lock, repeat the
focused journeys and rehearse reversal against the actual .43 build before
release. The independent .42 rehearsal does not cover that combination.
