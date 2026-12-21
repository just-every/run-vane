# Delegate goals and funnels

An owner can let one company agent maintain conversion definitions on one
site. Choose goals, funnels or both. The sponsor keeps their existing role.
A site grant alone still leaves an analyst or admin, including a site admin,
needing the current owner's approval for each paired save. An owner sponsor
can already save under company policy. Native proposals still go to the owner.

## Set up one agent

1. In **Team**, check that the sponsor is an active Business teammate with
   explicit analyst or admin access to the intended site. Viewers and agency
   clients are ineligible. Have the agent use the paired Business door once,
   for example to call `vane.sites.list` with `vane:read`.
2. As owner, open **Team** and expand **Delegate** beside that person. Match
   the agent ID with the company's records. Check the exact origin. Choose
   one site and tick **Create and replace goals**, **Create, replace and
   retire funnels**, or both. Select **Delegate selected changes**.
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
the previous definition against the latest version. Use native owner review
to remove a goal. See [campaign goals](campaign-goals.md) and
[signup funnels](signup-funnels.md) for validation and decision checks.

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
