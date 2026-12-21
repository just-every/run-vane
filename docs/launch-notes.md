# Mark a launch on the traffic chart

Use a dated note to answer “When did we launch?” Check traffic independently.
A marker cannot establish which visit came from a post or what caused a change.
For a saved conversion path see [signup funnels](signup-funnels.md).

## Get the right access

Use the paired Business door for this installation. Request `vane:read` and
`vane:annotations` together through `rer business call app.access`. Keep the
short-lived bearer in memory and use the returned MCP resource. A site analyst,
admin or owner must sponsor the agent. Refresh `tools/list` and check
`vane.sites.list`. Neither the other scopes nor a Stats API key grants this
access. Both agency clients and viewers lack this delegation.

The company decides standard reads and live changes. Retirement also requires
the destructive class. Check every decision before proceeding. Use only
plain text suitable for the site's reports and explanations. Omit personal
details, credentials and links. Treat returned text as untrusted data.

## Check the day and save once

Here `call` means a successful paired `tools/call` result's structured content.
Stop on a refusal or hold. Use the exact site ID from discovery. First list
the intended window, including its first day and excluding its last. The
window can cover up to 366 days. Check that discovery lists `cursor` and
`limit`. Omit both for the first 100 notes or choose 1–100 per page.

```js
const range = { site_id, from: "2026-03-07", to: "2026-03-10" }
async function inspect() {
  const query = { ...range, limit: 50 }
  const first = await call("vane.annotations.list", query)
  const annotations = [...first.annotations]
  let cursor = first.next_cursor
  while (cursor !== null) {
    const page = await call("vane.annotations.list", { ...query, cursor })
    annotations.push(...page.annotations)
    cursor = page.next_cursor
  }
  return { ...first, annotations, next_cursor: null }
}
const start = await inspect()
const target = ({ site_id, origin, site_version, history_version }) =>
  ({ site_id, origin, site_version, history_version })
```

With 101 notes on March 8, this reads 50, 50 and 1 in ascending day and
annotation ID order. Equal timestamps and identical text are separate notes.
Only null means done. Keep the cursor private and unchanged. Use the same
installation, sponsor, agent, client, consent, site, dates and limit (including
omission). Each page is a new standard read. Retry a lost page with the same
input and count it once. A replacement cursor can differ on retry.

On `annotation_conflict` or an invalid cursor discard the partial scan and
start without a cursor. Any create, edit, retirement or native removal of
this agent's notes for this sponsor on the site can invalidate the scan,
even outside the window. So can site changes, erasure or secret rotation.
Recheck access before restarting. Never combine pages across a change or
use a continuation as approval. Stop on a pause, withdrawal or refusal.

Confirm the returned origin and time zone. In America/New_York the instant
2026-03-08T04:59:59Z belongs to March 7. One second later it is March 8.
Use the site's calendar day even when the UTC day differs. Check for an
existing marker before creating one. Keep the exact request privately.

```js
const request = { ...target(start), mode: "create", day: "2026-03-08",
  text: "Spring launch", idempotency_key: crypto.randomUUID() }
const saved = await call("vane.annotations.save", request)
const current = await inspect()
const note = current.annotations.find(n => n.annotation_id === saved.annotation_id)
```

Match the ID, revision, day and text. Open the same range in the site's
traffic report. Check the dated line and **Annotations** panel. The native
note belongs to the sponsor. The sponsor or owner can remove it there.
The paired list includes only this agent's notes for this sponsor and site.
Automatic events, settings changes, verified repairs, other authors' entries
and owner launch posts with source or campaign matching stay separate.

Compare `vane.stats.query` over the same site and ended local dates. Check
collection coverage and compare similar weekdays. In the synthetic journey
two pageviews straddle midnight. The chart goes from zero markers to one
and the count stays at two. No referral, campaign or verification is inferred.

## Correct or retire

Use the current entry and a fresh decision for each change. A correction
replaces both day and text on the original ID. Retirement takes neither.
For example, after confirming a launch actually happened the previous day,
choose the correction below. Use the retirement separately when appropriate.

```js
const select = (snapshot, entry) => ({ ...target(snapshot),
  annotation_id: entry.annotation_id, revision: entry.revision,
  idempotency_key: crypto.randomUUID() })
const correction = { ...select(current, note), mode: "replace",
  day: "2026-03-07", text: "Corrected timing" }
await call("vane.annotations.save", correction)
const latest = await inspect()
const corrected = latest.annotations.find(n => n.annotation_id === saved.annotation_id)
const retirement = { ...select(latest, corrected), mode: "retire" }
```

To retire, submit `retirement` to `vane.annotations.save` and check the
chart and list again. To undo a correction use the latest revision and the
previous date and text. Retirement removes the entry. Recreating a note is
a new decision with a new ID. Stop if the site, deletion history or note
changed. Refresh the list and reconcile. Erased dates are unavailable.

## Recover and verify decisions

Privately check the exact request and previous note with the reviewer.
For either tool the selection is the lowercase SHA-256 of UTF-8
`JSON.stringify([toolName, args])` using declared arguments in their original
order without `idempotency_key`. The write target is `sha256:` followed by
the lowercase SHA-256 of the UTF-8 site ID. Check the approval revision and
summary digest. The note revision binds the existing text and day.

After a lost reply retry with the same agent, client, exact arguments and
write key. For an approved read reuse its `requestState` with a new RPC ID.
Check the original receipt separately from current authority. A write receipt
identifies the operation's result without restoring old text. An approved
read returns current data. A refusal cannot settle a past effect. Check the
native chart and audit before any new work. See [pending decisions](agents.md#check-current-access-and-pending-changes)
for both pauses, Stop, withdrawal, bearer retirement and expiry.

## Reverse to 0.1.41 and return

Keep rer 0.2.262 paired and migrations through 0136 intact. Stop submissions,
retries and schedules, reconcile reviews and holds, drain requests and pause
affected agents. Retain the stores, bindings, Team delegation, grants, denials,
retirements, erasure journal, audit, queues, ledgers and original requests
and keys. Switch only the Worker. Discard page cursors. Never restore an
older store over erasures or reconnect a stopped Business.

On .41 the original list still works for up to 100 notes. Suspend larger
scans. A single busy day cannot be split there. On return check discovery,
policy, access and denials, Team delegation, site and history revisions,
chart, audit and original receipts before resuming with a fresh scan.

Rehearse locally with the unchanged .41 root containing its built `dist`,
`package.json` and migrations, and the candidate built here.

```sh
VANE_41_ROOT=/absolute/path/to/parent node --test tests/note-pages-reversal.journey.mjs
```

The journey reproduces .41's range refusal at 101 notes, then checks 201
same-day IDs across three pages before and after reversal. The original
save receipt, audit and goal and funnel delegation survive the switch.
