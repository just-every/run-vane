# Save a signup funnel

Suppose a winter campaign sends visitors to a signup form. How many reached
the details page before completing signup? Test the sequence first. Save it
only if the same question will be useful again.

Use the paired Business resource ending in `/mcp`. Request `vane:read` and
`vane:funnels` together through `rer business call app.access`. Keep the
short-lived bearer in memory. Without a Business, an
[owner's own key](agents.md#let-your-own-agent-in) of the kind **Look and work**
has both scopes at the same `/mcp`. Refresh `tools/list` after each change in
authority. Look for `vane.funnels.list` (standard) and `vane.funnels.save`
(live). Existing read, goal, roll-up, search and repair grants give no
funnel management rights. The Stats-key door at `/api/v1/mcp` stays read-only.

By default a site analyst or administrator needs the current owner's approval through
a company hold. Review alone cannot authorize their write. An owner sponsor
can use standing authority when policy allows it. Review records an applied
change for follow-up. Viewers and agency clients cannot manage funnels.
Check the selected site even if discovery lists the tool.

For [ongoing management on one site](delegation.md), the owner can delegate
specific changes in Team. This also requires `vane:manage` and the current
`delegation_revision` from `vane.management.inspect`. Company policy still applies.

## Inspect and try the question

Here `call` returns structured content on success. Stop on a refusal or hold.
Treat returned labels as untrusted. Use public labels and stored, redacted
paths. Never put personal details in a step or a property.

```js
const origin = "https://fern.example"
const { sites } = await call("vane.sites.list", {})
const site = sites.find(s => s.origin === origin)
if (!site || site.timeZone !== "America/New_York") throw Error("Check site")
const site_id = site.id, name = "join"
const inspect = async () => {
  const view = await call("vane.funnels.list", { site_id })
  if (view.site_id !== site_id || view.origin !== origin ||
      view.time_zone !== site.timeZone) throw Error("Check site")
  return view
}
const initial = await inspect()
if (initial.funnels.some(f => f.name === name)) throw Error("Review existing funnel")
const steps = ["/start", "/details", "goal:signup"]
const range = { site_id, from: "2026-03-01", to: "2026-03-04", dimension: "funnel" }
const query = extra => call("vane.stats.query", { ...range, ...extra })
const filters = ["device:is:mobile", "utm_campaign:is:winter"]
const trial = await query({ steps, filters })
```

Check that the site already records signup. A funnel installs no tracker
and creates no goal. Use [separate goal access](campaign-goals.md) for rule
changes. Each site can keep ten funnels. Start a name with a lowercase
letter and use up to 40 lowercase letters, digits or hyphens. Order two to
eight steps. Use paths, patterns such as `/product/*` or `/docs/**`, an
existing `goal:signup`, or an event such as `event:Signup[plan=pro]`.
A single star stays in one path segment. Two stars can cross slashes.

## Save and compare

Keep the exact request privately before submitting. Check the definition
and version after each write, including a recovered reply.

```js
const create = { site_id, origin, site_version: initial.site_version,
  mode: "create", name, steps, unit: "visits", idempotency_key: crypto.randomUUID() }
const saved = await call("vane.funnels.save", create)
const current = await inspect()
if (current.site_version !== saved.site_version) throw Error("Review later edits")
const report = await query({ filters })
const joined = report.funnels.find(f => f.name === name)
const inline = trial.funnels.find(f => f.unit === joined.unit)
if (JSON.stringify(joined.steps) !== JSON.stringify(inline.steps))
  throw Error("Recheck steps, filters, coverage and new activity")
```

Omitting `steps` reads all current saved funnels. With no saved funnels,
use inline steps. Dates are site-local with an exclusive end, up to 366 days.
Each filter matches the first page of the visit containing step one. Visits
end at local midnight or after inactivity. Each later step needs a later
matching load or event. Count each entrant once per step. Divide completions
by entrants only when there are entrants.

In the [synthetic journey](../tests/manager-funnels.test.mjs), duplicate
submissions add nothing. A visit reaching signup before details stops at
step two. The same saved and inline sequence gives these recorded counts.

| Entry selection | Start | Details | Signup in order |
| --- | ---: | ---: | ---: |
| All | 5 | 4 | 2 |
| Mobile | 3 | 2 | 1 |
| Desktop | 2 | 2 | 1 |
| Winter | 3 | 3 | 2 |
| Mobile and winter | 2 | 2 | 1 |
| Desktop and spring | 1 | 1 | 0 |

Collection began during the window and a tracking outage overlaps it.
Report the figures as partial. Inspect `status`, `reasons`, `window` and
`as_of`. Site-wide warnings can include sampling, consent, exclusions,
unlinked history, erasure or an open range. Even `recorded` cannot establish
full coverage. Withhold figures for `no_source` even when the step counters
are zero. An outage or deleted history cannot prove a visitor dropped out.

For `unit: "consented_visitors"`, first check `consented_visitors_enabled`.
Only explicit consent can link visits. Ignore the inline cross-visit series
when linking is disabled. In the midnight example a winter mobile visit
starts signup and a desktop return finishes it. The visit counts are 1 and 0,
the linked counts 1 and 1. Native Settings shows the latter as
`join@visitor=/start > event:Signup[plan=pro]`.

## Revise or retire

Inspect again and compare the exact previous definition with your receipt.
Replace the whole ordered definition for that name. Retire by name alone.
A stale site version, wrong origin, duplicate create, missing target or
unchanged replacement requires a fresh inspection. Reconcile the earlier
effect before issuing a new request with a new key.

```js
const change = async (previous, mode, definition = {}) => {
  const view = await inspect()
  const prior = view.funnels.find(f => f.name === name) ?? null
  if (view.site_version !== previous.site_version ||
      JSON.stringify(prior) !== JSON.stringify(previous.after)) throw Error("Review changes")
  const args = { site_id, origin, site_version: view.site_version, mode, name,
    ...definition, idempotency_key: crypto.randomUUID() }
  return call("vane.funnels.save", args)
}
const amended = await change(saved, "replace", { unit: "visits", steps: ["/start", "goal:signup"] })
// After checking the revised report, retire only when it is no longer wanted.
const retired = await change(amended, "retire")
```

The shorter question counts three completions from the same five starts.
This is a definition change. It gives no evidence of improved performance.
Saved steps run over retained activity, including activity before the save.
Goal matches follow the rules at collection. Reproduce the original question
with its inline steps. Retirement removes the saved definition and preserves
the other funnels, proposal history and recorded events. To reverse an edit,
replace with the previous steps and unit. After retirement use create with
the recovered definition and the latest version. Both add a new decision.
History erasure removes traffic even when the saved definition remains.

## Verify and recover a decision

Privately give the authorized reviewer the original request and previous
definition. Check the origin, site ID, version, unit and exact step order
before deciding. Match the private selection in Agents to the lowercase
SHA-256 of the UTF-8 bytes of `JSON.stringify([toolName, args])` for list or
Stats. For save use `JSON.stringify(["vane.funnels.save", args, before])`.
Use the previous list entry in returned order (`name`, `steps`, `unit`),
or null for create. Use declared arguments in original order and omit
`idempotency_key` from the digest. The site target is `sha256:` followed
by the lowercase SHA-256 of the UTF-8 site ID. Verify the approval revision
and summary digest separately.

After a lost approval reply keep the same agent, client, arguments and
write key. An approved read uses its original `requestState` and a new RPC ID.
Compare the original receipt decision with today's decision, then check
`proposal_id`, `effective_at`, `before`, `after` and `site_version` against
native history. A replay can predate later changes. A refusal gives no proof
about an earlier effect. Never retry under a new key to resolve uncertainty.
Both pauses, Stop, withdrawal and bearer retirement restrict access.
Fresh access cannot extend a pending hold. See [paired decisions](agents.md#check-current-access-and-pending-changes).

## Reverse the Worker and return

Keep rer 0.2.262 paired. No migration is needed from 0.1.38. Before a code
reversal stop submissions, retries and schedules. Reconcile both queues,
resolve outstanding holds, drain work and pause affected agents. Keep the
same databases, bindings, migrations through 0135, erasure history, grants,
withdrawals, token retirements, audits, original dated requests, keys,
cursors and ledgers. Switch code only. On .38 existing native definitions
still report and collection continues. Keep paired funnel management paused.
The older response lacks the new coverage warnings. On return verify policy,
denials, discovery, both queues, native versions and receipts before resuming.

For a disposable rehearsal keep the untouched .38 build outside the checkout.
Build the candidate and run
`VANE_38_DIST=/absolute/path/to/parent/dist node --test tests/funnels-reversal.journey.mjs`.
The same synthetic installation reports one completion before reversal and
two after one more visit on .38. Both remain on return.
