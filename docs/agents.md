# Agents in Vane

## Let your own agent in

An owner lets an agent on their own computer in without a Business account and
without mail, on a hosted Vane or a [local copy](../README.md#run-locally):

1. Sign in as the owner and choose **Connect your agent** in the menu, or open
   `/agents/keys` on your Vane.
2. Name the agent, choose what it may do and for how long, and choose **Make key**.
   Where Vane can mail you and you did not sign in by mail or from the Business in
   the last 10 minutes, the page first mails you a link. Open it in the same browser.
3. For **Claude Code**, run the whole block in an interactive Bash or zsh
   terminal with `stty`. Wait for **Paste key (hidden)**. Only then copy **Key**
   separately, paste it at that prompt and press Enter. Nothing appears as you
   paste. Ctrl+C cancels. Never paste a key at the shell prompt. If the client
   cannot read JSON from standard input, update it before trying again.
4. For **Codex**, put the displayed lines in your private `~/.codex/config.toml`.
   Other MCP clients use the address ending in `/mcp` and the key as a bearer
   token. The key is shown once. The Codex block contains it and Claude Code
   saves it in plain text. Protect your clipboard, settings and backups.
5. Check the agent's rules before using it. In a fresh client session, ask which
   sites are in Vane. Check the last use under **Keys**.

A local copy answers only on its own computer and only while it runs. Run the
agent there. Its address and keys stay the same when you start it again.

| Key | What the agent can do |
| --- | --- |
| **Look only** | List your sites, read statistics, funnels and goal outcomes, organic landing pages and growth opportunities, and diagnose tracking. It is offered no tool that writes |
| **Look and work** | Also read and save goals, funnels, chart notes and roll-ups, and capture, repair and verify tracking |

Neither key imports or removes history, retires a goal, saves the weekly growth
brief or changes the team. An agent connected through a Business can be given
those. A key acts for the owner who made it. It ends on its end date, when the
owner stops it and when that owner's role or access changes. Requiring single
sign-on stops every agent. Requiring a second step stops the keys of an owner
who has not set one up.

Without a Business Vane carries out a **Look and work** call without asking.
To answer first, open **Agents** at `/agents`. Under **Agent policy** set
**Running services** to **Ask first** and choose **Save policy**. That covers goals,
funnels, chart notes and tracking repairs. Saving a roll-up, capturing tracking
evidence and verifying a repair are everyday work and still run at once. After the
first save the page shows your choices as text. Change them under **Edit policy
document**: Running services is the class `live`, and its rule says `"do":"approval"`
for Ask first, `"do":"autonomous"` for Allow and `"do":"blocked"` for Block. An
`approval` rule also names `approver` and `wait`; the others leave both out.

The agent gets `approval_required` with a link. The request also waits on `/agents`,
where you see what every agent did. Approve or refuse it, and let the agent call
again with the same arguments and `idempotency_key`. Each saved goal, funnel or note
moves the version of its site: approve one, then let the agent send the next. A second
request that waited beside it closes as a conflict and changes nothing. **Pause** on
the same page holds every agent.

If a Business runs this Vane, its policy applies to your own keys too. Open Vane
from the Business once before you make a key or approve. A sign-in with the owner
key or an `rer signin` link can read and stop agents, and it cannot make a key.
**Records coming in** on `/agents` then lets you stop agents from importing history.
It is on until you turn it off, and an earlier import can still be undone.

### Change or stop a key

**Stop an exposed key immediately** at `/agents/keys`. Reload that page if you
lost the one-time display. The next call is refused. Check any work already
under way before acting again. Other agents keep their access.

Each new key creates a different agent, even under the same name. Before a
planned change, hold its work and record the old Agent ID and rules. Stop the
old key. Check the new Agent ID under **Keys** and set any rules it needs
before letting it work. Prior approvals and waiting requests stay with the
old agent. Never give the client an old inline command from 0.1.69 or earlier.

Stopping a key leaves the client settings in place. Privately match the
profile, scope, Vane address and actual connection name. New entries use a
name such as `vane-1a2b3c`. Older ones may be called `vane` or use a custom
name. The name suggested under **Keys** cannot identify a local entry by
itself. For a verified Claude Code user entry, run
`claude mcp remove --scope user NAME` with that name. For Codex, remove only
the matching server section. Leave uncertain entries alone. Removing an
entry does not stop a key in Vane.

### Check a connection

Start with `vane.sites.list`, then pass a site's `id` as `site_id`.
`tools/list` holds every argument. Refusals carry `code`, `message` and `next`.
On a 401, stop and check with the owner. The key may have been stopped,
expired or copied incompletely. Only the owner can grant access again.

## Local agent work

The owner can request reviewable local work through the authenticated Vane HTTP API. These routes require the current native owner session and same-origin POST requests. The existing instrumentation GitHub connection remains limited to its approved exact script diff.

- `POST /api/vane/agent/draft` accepts `siteId`, evidence dates `from` and `to`, `title`, `effect`, `guardrail`, `measurement` and `target`. Each text field is plain text of at most 280 characters. Destinations are github, pane, webflow, mango and ads; all are draft-only. The draft records the expected effect, guardrail and measurement plan.
- `POST /api/vane/agent/ship` publishes an approved redirect through the site's self-hosted Next.js connection. Pane edits, general copy PRs, campaign writes and budget writes remain unavailable.
- `GET /api/vane/agent/work?siteId=...&id=...` reads saved local work. Omit `id` for the newest 100 records. Links stay within the installation and require the owner session.
- `POST /api/vane/agent/brief` accepts `siteId` and optional end-exclusive `to`. It analyzes seven ended local days of native observations, excluding imported history. The existing cron also produces the latest ended Monday-to-Monday week in each site time zone. Repeated production reuses the saved week. Settings shows the supported figures, source links, local drafts and dismiss controls. It returns up to five supported opportunities, with figures, report links and linked change drafts. With fewer than three supported opportunities it reports the evidence shortfall explicitly. Entry and exit opportunities require at least five entries and exits at least half the entries; a general campaign review requires at least five visits and conversion above the site's native visit rate; loading opportunities require five measured loads, p75 LCP above 2,500 ms and conversion below the visit-weighted conversion rate of other pages with five visits, five measured loads and p75 LCP at or below 2,500 ms; a funnel opportunity requires five entrants and fewer than half reaching the next step. These are review heuristics, not proof of causal lift. Search opportunities require finalized Search Console figures with at least 100 impressions and average position from 4 to 20 inclusive. One candidate per supported type is preferred before filling the five places.
- `POST /api/vane/agent/dismiss` accepts `siteId` and `type`: entry-exit, campaign, slow-page, funnel or search. The type is omitted from later briefs and from re-requesting the same brief. Saved brief reads and Settings also hide the dismissed type immediately and recalculate the evidence shortfall from the remaining opportunities. The stored historical evidence and linked drafts are preserved.
- `POST /api/vane/agent/measure` accepts `siteId`, `fixId`, `from`, `to`, `comparedFrom`, `comparedTo`, and optional `experiment` and `variant`. The owner can also choose **Compare conversion rates** in Settings under a verified fix. Enter two ended, non-overlapping windows of equal length (up to 31 whole local days) that start on the same weekday. For a before-and-after comparison, end the baseline by the fix's approval and start the second window after verification. The comparison uses native visitors who reached any tracked goal, reports the change in percentage points with a 95% Newcombe score interval, shows bounce rate in both periods and requires 20 visitors per window for a verdict. An explicit experiment and variant use the ordinary experiment report's control, interval and sample checks. An observed consent rate change, missing or capped coverage counts, settings or definition changes across the comparison, or deleted history can make the verdict inconclusive even when the observed lift and interval are positive. A visit definition changed between the two windows also makes the bounce rates incomparable. On unsampled sites that require consent everywhere and have a historically enabled declined counter, the consent rate is accepted native page loads divided by accepted plus counted declined loads. Blockers are outside that denominator.
- `POST /api/vane/agent/pursue` accepts `siteId`, `itemId` and the same evidence windows as the movement investigation. It saves hypotheses and unknowns and adds an evidence link to the unresolved follow-up for a person to review. Use the follow-up form to record a confirmed outcome, including an expected traffic dip.

### Automatic tracking follow-up

In a site's **Settings**, add a **Tracking health: the site, or one of its addresses, stops sending page loads** alert. Under **Alert follow-up**, choose the teammate responsible for that site's tracking and save the policy. A site analyst, admin or owner can take the assignment. The policy starts off. A sent silent-site alert runs the movement investigation, records native page loads on the alert's baseline days and attaches deploy or release annotations from the last accepted load through the outage day. The annotations establish timing. The assigned teammate gets one follow-up notification through Vane's configured email and browser alert channels. The same policy sends one reminder when an item stays unacknowledged past its business-hours deadline.

After restoring tracking, use the site's **Instrumentation** panel to verify the reviewed repair against the deployed pages and new accepted payloads. Scheduled follow-up checks for a full judged day after that deployment with accepted native loads on every recurring baseline path and no collection errors. Vane compares approved collection settings across the baseline and recovery. Sampled traffic, changed settings beyond the reviewed repair, a later deploy, or incomplete consent or page coverage leave the item open. On sites requiring consent, Vane needs comparable unsampled declined-counter history and a recovery rate at least as high as the outage's pre-outage baseline rate. When the checks pass, Vane records the verification and coverage figures and resolves the item as **Tracking fault fixed**. Owners can review the evidence from the item. A person can resolve the item directly when the available evidence needs judgment.

The scheduled test in `tests/tracking-pursuit.test.mjs` exercises a synthetic deploy and repair through the Worker and captures both follow-up messages in the test outbox. It covers site access, incomplete page coverage, a decline in consent, and an installation archive round trip. Automatic pursuit covers silent-site alerts. Owners can request an investigation for other alert types.

For a named campaign entering through the Email channel, the brief compares its converting visits per visit with the whole site's native visit rate for the same week. A qualifying email campaign can produce a resend draft with any positive visit count. Settings shows the figures, the next Thursday at 9:00 a.m. in the site's time zone and instructions to select recipients with no recorded open in the owner's email tool. The owner's subscribed weekly report links to that saved brief in Settings. Vane prepares the draft locally and the owner handles any send in their email tool.

Saved drafts contain owner-authored text; avoid entering personal details. Briefs, measurements and pursuits contain derived aggregate evidence and existing record references. These records do not create per-visitor histories. Whole-installation archives include them. History erasure removes them; retention removes work whose evidence begins before the retained window. Dismissals persist as owner preferences until site deletion. Per-site transfers exclude this work. Derived writes check the original settings version and deletion journal before committing, so an in-flight result cannot recreate erased evidence.

## Fix a recurring 404

1. Install the [self-hosted Next.js setup](/docs/first-party-proxy#owner-approved-redirects) on the site's primary origin. Enable 404 automatic events in Vane and mark the site's 404 page with `<meta name="vane-404">`.
2. In the report's **Automatic events** table, choose **Draft a redirect** for a path with at least two events. Leave the destination blank to use a single close match from recorded pageviews in the report range, or enter the intended path yourself.
3. Review the exact paths, expected effect, guardrail and measurement in **Broken URL redirects**. Select **Approve and publish redirect**. If the site settings have changed since drafting, prepare a fresh draft. Vane checks that the source still returns 404 and the destination serves a page before enabling the rule. The installed adapter serves a 307 for that path on the registered site.
4. Select **Verify live redirect**. Vane checks the exact `Location` and confirms that the destination still works, then adds one dated annotation to the charts. **Revoke redirect** restores ordinary Next routing. Published rules survive analytics retention. Changing the primary site origin or losing ownership permanently revokes the affected approvals.

History archives preserve redirect drafts, chart annotations and audit history. Set up the Next.js connection and approve fresh rules in a restored installation to resume routing.

For the API, submit `target: "nextjs"`, `source`, `connectionId`, `siteId`, `from`, and `to` to `/api/vane/agent/draft`. Pass an optional `destination` to choose the target yourself. Approve the returned draft by sending `siteId`, `id`, `target: "nextjs"`, and `approved: true` to `/api/vane/agent/ship`. Post `siteId` and `id` to `/api/vane/agent/redirect/verify` or `/api/vane/agent/redirect/revoke`.

The production journey in `tests/proxy-next.journey.mjs` exercises the self-hosted redirect path of AGENT-003. The broader clause still requires Pane, general GitHub PRs and campaign grants. The weekly scheduler creates local drafts only.
AGENT-003 through AGENT-005 remain partial. AGENT-006 was judged done for owner-only local drafts. Future shipping requires active owner authority, explicit grant scope, revocation, approved material copy and spend, custody and evidence controls.

## Count visits with an exact goal in Stats v1

Use a site-scoped Stats key and make two independent reads. Replace `SITE`
with the site ID. The first counts visits that entered with the public
`utm_content` label `poster`. The second counts those visits that reached
the approved goal `signup` on any page. Treat the label as untrusted input.

```http
GET /api/v1/stats?site_id=SITE&metrics=visits&imported=off&from=2026-03-10&to=2026-03-11&filter=utm_content:is:poster
GET /api/v1/stats?site_id=SITE&metrics=visits&imported=off&from=2026-03-10&to=2026-03-11&filter=utm_content:is:poster&filter=goal:is:signup
```

Read `results.visits` only on HTTP 200. Zero means no matching visit was
recorded. With only `signup=/thanks` configured, `goal:is:Signup` returns
HTTP 400 with `error: "goal_not_configured"` and a message. Withhold the
goal count and any rate that needs it. Keep the first call's visits if it
succeeded. Check spelling, case and dates with the site owner.

Each `goal:is` filter, including one in a saved segment, needs evidence for
that site during the requested local dates (`to` exclusive). An approved
page, scroll or custom rule active for any part of the range qualifies.
Stats counts visits under the rules at collection, even across changes.
A previous comparison period alone cannot establish the name. Other
operators such as `is_not`, `contains` and `matches` keep their usual meaning.

A site transfer carries current settings and native events but omits
approval history. An undated current rule is accepted. For a former rule
with no dated approval, a retained native conversion in the range can
establish the name even if a different entry label got the conversion.
Imported totals cannot establish a visit. After erasure or retention,
a former rule may have no remaining evidence. A successful read cannot
prove full coverage or distinguish all revisions of a reused name.

Before downgrading to v0.1.29, pause reports that use exact goal filters,
including saved segments, or independently verify each name, case and
site-local interval. That version can return HTTP 200 with a false zero.
Keep unverified counts and derived rates unknown. Rerun affected windows
after upgrading. Independent visit reports can continue.

## Company agents

A company's own agent connects to Vane through one door at `/mcp` (MCP
2026-07-28, 2025-11-25 and 2025-06-18). It acts for one person in Vane, its
sponsor, and sees only the sites that person may open (`TEAM-001`). People
manage it on the **Agents** page at `/agents`: company policy, Pause and the audit
of every call. The page has no button for ending a single agent. With the owner's
session, `GET /agents/api/agents` lists the agents with their `id`, and
`POST /agents/api/agents/ID/revoke` ends one for good; the others go on.

An [owner's own key](#let-your-own-agent-in) opens the same door without a Business.
**Look only** has `vane:read` and `vane:search`. **Look and work** also has
`vane:goals`, `vane:funnels`, `vane:annotations`, `vane:rollup` and `vane:repair`.
Where a section below asks for one of these through the paired door, the key has it.

| Tool | What it does | Class | Clauses |
| --- | --- | --- | --- |
| [`vane.annotations.list`](launch-notes.md) | Check your manual notes over site-local dates | standard | DASH-009, TEAM-001, API-004 |
| [`vane.annotations.save`](launch-notes.md) | Create, correct or retire one note | live, also destructive for retirement | DASH-009, TEAM-001, API-004 |
| [`vane.funnels.list`](signup-funnels.md) | Inspect ordered steps, units and site version | standard | CONV-005, TEAM-001, API-004 |
| [`vane.funnels.save`](signup-funnels.md) | Create, replace or retire one named funnel | live | CONV-005, TEAM-001, API-004 |
| [`vane.goals.list`](campaign-goals.md) | Inspect one site's rules, revision dates and settings version | standard | CONV-001, CONV-002, TEAM-001, API-004 |
| [`vane.goals.save`](campaign-goals.md) | Create or replace one goal, or retire it with explicit delegation | live | CONV-001, CONV-002, TEAM-001, API-004 |
| [`vane.history.read`](move-from-google-analytics.md) | List imports, add up an earlier product's figures by day, week or month, or set Google Analytics or [Plausible](move-from-plausible.md) beside Vane | standard | IMPORT-002, IMPORT-007, TEAM-001, API-004 |
| [`vane.history.preview`](move-from-google-analytics.md) | Check one export file from Google Analytics or [Plausible](move-from-plausible.md): rows, days, totals and what is left out. Saves nothing | standard | IMPORT-002, IMPORT-007, TEAM-001, API-004 |
| [`vane.history.apply`](move-from-google-analytics.md) | Import a previewed file from Google Analytics or [Plausible](move-from-plausible.md), up to about 1,000 rows a call. Repeat until `complete` is true. Files of about 1,000 rows work best | live to start, standard to continue | IMPORT-002, IMPORT-007, TEAM-001, API-004 |
| [`vane.history.undo`](move-from-google-analytics.md) | Remove one import, finished or not | live and destructive to start, standard to continue | IMPORT-002, IMPORT-007, TEAM-001, API-004 |
| [`vane.management.inspect`](delegation.md) | Check this agent’s delegated goal and funnel rights on one site | standard | TEAM-001, API-004 |
| [`vane.rollups.create`](#save-and-read-a-local-roll-up) | Save an ordered local multi-site report under separate delegation | standard | DASH-010, TEAM-001, API-004 |
| `vane.rollups.list` | Find accessible reports, including owner-created views | standard | DASH-010, TEAM-001, API-004 |
| `vane.rollups.read` | Compare aggregate totals across all members of one saved view | standard | DASH-010, TEAM-001, API-004 |
| `vane.sites.list` | The sites the sponsor may open: id, name, origin, time zone and whether the first event has arrived | standard | TEAM-001, API-004 |
| `vane.stats.query` | Totals and an optional breakdown for one site and range with status and coverage, checkout amounts by campaign or entry page, ordered funnels over site dates, or a goal outcome over UTC or site dates with status, rule revision, coverage and numerator/denominator, optionally compared with an earlier window | standard | API-001, API-004 |
| `vane.growth.preview` | Read up to five supported opportunities and the total eligible candidate count without saving owner work | standard | AGENT-006, API-004 |
| `vane.tracking.diagnose` | Read native arrivals, inspect public pages with site admin access and hand over a missing tag or consent choice, or compare matched windows after verification | standard | AGENT-001, API-004 |
| `vane.tracking.capture` | Save a scan, evidence and a local repair draft | standard | AGENT-001, API-004 |
| `vane.tracking.repair` | Apply or reverse one site-wide event selector addition | live | AGENT-001, API-004 |
| `vane.tracking.verify` | Check fresh page and payload evidence and annotate recovery once | standard | AGENT-001, API-004 |
| `vane.growth.brief` | The weekly growth brief for one site, as Settings shows it: up to five supported opportunities with figures and report links, or the evidence shortfall. The first call for a week saves it with its local change drafts; the sponsor must be the owner | standard | AGENT-006, API-004 |

Sites, Stats, growth preview and tracking diagnosis are reads. The owner brief saves local drafts. Tracking writes need separate permission. A deactivated sponsor is refused. When the installation
requires single sign-on, no agent is admitted (an agent has no identity-provider
sign-in); when it requires a second step, the sponsor must have enrolled one.
Page paths, referrers and event names come back as untrusted data. Plain-English
questions (`AGENT-007`) stay on the dashboard and the key-authenticated
`/api/v1/mcp`, because the door's audit would keep the question text that Vane
promises not to store.

Send only the arguments `tools/list` declares. `invalid_arguments` lists each
one to correct in `problems`. A new write with an undeclared argument is refused
with `undeclared_arguments` and changes nothing: correct it and keep the same
idempotency key. A read still answers and names in `_notice` what it left out,
so check that before you use the figures.

To move a company's history from another product, an owner's agent requests
additional `vane:history`. Follow [Move from Google Analytics 4](move-from-google-analytics.md)
or [Move from Plausible](move-from-plausible.md).
Imported figures keep the earlier product's name and never join Vane's totals.

Read the refusal's `code`, `message` and `next`. Native validation can
withhold selection details. Check `tools/list` for the argument schema and
`vane.sites.list` for the intended origin. Never switch sites to get a result.
The paired Business can retire one bearer with a signed command to
`POST /api/rer/agent-access/revoke`. Other bearers retain their own limits.

### Check current access and pending changes

Request `vane:read` through `rer business call app.access` for this installation.
Only the company can grant additional scopes.
Use `tools/list` again after access changes. Treat the result as private to
this grant. With all policy classes answered, a sponsor with site access
and read scope sees four tools for sites, Stats, growth preview and tracking
diagnosis. Only owners also see and can save `vane.growth.brief`. A site admin or owner with
both `vane:read` and `vane:repair` also sees capture, repair and verification.
An analyst, admin or owner with both `vane:read` and `vane:search` also sees
[`vane.search.pages`](#choose-a-landing-page-for-organic-search).
An admin or owner with `vane:read` and `vane:rollup` can also
[save and read a local roll-up](#save-and-read-a-local-roll-up).
An analyst, admin or owner with paired `vane:read` and `vane:goals` can
[inspect and submit goal changes](campaign-goals.md). By default live changes require
an owner sponsor or approval by the current owner.
With paired `vane:read` and separate `vane:annotations`, a site analyst,
admin or owner can [mark launch timing](launch-notes.md) under current policy.
Changes are limited to the same agent and sponsor's manual notes.
Check current entries against the chart. [Saved investigations](launch-notes.md#read-a-saved-investigation-after-a-correction)
retain historical evidence. Ask a current owner to rerun for the same windows.
On `vane.annotations.list` keep the site, dates and optional `limit` fixed.
Pass each `next_cursor` as `cursor` until null. Restart after a conflict.
For [saved signup funnels](signup-funnels.md) the same roles and owner
checks apply with paired `vane:read` and separate `vane:funnels`.
For [ongoing goal or funnel management](delegation.md), the owner can
opt in one agent on one site in Team. Request additional `vane:manage`.
Check `vane.management.inspect` and include the current `delegation_revision`
on each authorized save. Goal retirement requires the separate
[`retire_goals` right](delegation.md#free-a-goal-slot-after-a-campaign).
Live policy still applies.
Check the [private funnel selection](signup-funnels.md#verify-and-recover-a-decision).
For `vane.stats.query` and goal tools, [verify the private selection](campaign-goals.md#verify-a-private-decision)
before deciding. Keep original requests and keys private.
Each additional scope alone lists nothing. An explicitly empty site grant also lists nothing.
Vane reads the sponsor's current team and agency access on each request.
A missing scope gives HTTP 403 (`insufficient_scope`) even on a direct call.

A listing still leaves site, owner and policy checks to the call. For example,
a rule blocking live changes can leave repair visible but refuse the change.
An unanswered live class hides repair. Pause hides all tools. Use
`vane.sites.list` to check the sites available now.

The bearer only has to be live when the call is made. A held request then
waits for the person for 30 days, or for the shorter wait company policy
sets. It does not end with the bearer, which lasts minutes and never more
than a day. Approval starts the action at once, under the policy in force
then: a policy that now forbids it, or names someone else to approve it,
stops it. Rejection, Pause, Stop, unpairing, withdrawal of the consent or
agent, and retirement of the asking bearer close the request at once.
Current sponsor, scope, approval evidence and native site access still
apply at execution.

**After a restore, freeze approvals and retries.** A restored installation can
lack the original call, and its decision feed can reuse positions. Even a
successful receipt says nothing about the current rule or permission to act.
[Reconcile both histories and the live site](../OPERATIONS.md#reconcile-site-rules-and-decisions-after-a-restore)
before resuming.

For an ordinary status check within the replay window, call again with a
fresh bearer and the same `idempotency_key`. While Vane holds that claim it
returns the same waiting request or the receipt for the completed action.

On a pending reply, show the approval link. When the reply carries
`business_request` (also in `_meta`), pass its `arguments` unchanged to the
Business tool it names, `native_approval.reference`, once. The request then
shows on the owner's Today in their Business until they answer it here, it is
withdrawn or its time is up. It holds ids, digests and policy classes, not
your arguments. The field is absent when somebody other than the owner has to
answer. If the Business does not know the tool, send the owner the link: the
request waits in Vane either way. Then wait. Keep the original
arguments private. Use a new RPC ID for an authorized status check.

- For a read, send the returned `requestState` alongside `arguments`.
  Keep the same agent, sponsor and saved scopes. A later bearer with a
  consent of its own can collect it. A successful retry reads again under
  the policy in force then. If the sponsor now sees four sites instead of
  three, the current count can be four while the approval receipt still
  records three. The request must not have been withdrawn or passed its
  deadline.
- For a completed write, retain the original `idempotency_key` in
  `arguments`. The same agent and client can recover the saved effect
  under current authority within the replay window, including with fresh
  authorized access. The site may have advanced since that write.
- On success read `_meta["com.runeditrun/decision"]` for this call and
  `_meta["com.runeditrun/receipt"].decision` for the original approval.
  Compare the approval ID, revision and native evidence. Recovery does
  not apply or count the change again. On pending or refusal, class facts
  are empty when a decision is present. There is no report or receipt.
  A refusal cannot establish what happened earlier. Never change a key,
  widen policy or repeat work to find out.

Neither MCP endpoint offers list-change subscriptions. Re-list after
reconnecting or changing policy, grants or roles. A stale client can
offer an unavailable tool or miss one that has become available.
Keep cached lists separate by credential. Use `vane.growth.preview`
for a read without saving owner work.

The separate Stats-key endpoint at `/api/v1/mcp` lists `list_sites` and
`query_stats`. It lists `ask_question` only when AI is enabled and the
owner has enabled questions on at least one site covered by that key.
The selected site, question limits and provider availability are checked
when you ask. `add_annotation` is absent and direct requests still return
`grant_required`.

### Check signup visits by source with a Stats key

Use the existing site-scoped Stats key at `POST /api/v1/mcp`. Initialize,
refresh `tools/list` and confirm that `query_stats` advertises `imported`
with `on` and `off`. Call `list_sites` to check the ID, origin and time zone.
Replace `SITE` below. The last date is exclusive in that site's time zone.
Leave owner settings, public sharing and scheduled reporting alone.

Keep Business access at `/mcp`. Its `vane.stats.query` accepts a top-level
`goal` for a separate UTC outcome with coverage and status. Follow the
company's scope, reviews and holds there. Never substitute a Stats key for
a paused, stopped or withdrawn Business grant.

```json
{
  "jsonrpc": "2.0", "id": 1, "method": "tools/call",
  "params": {
    "name": "query_stats",
    "arguments": {
      "site_id": "SITE", "from": "2026-10-01", "to": "2026-10-06",
      "metrics": ["visits", "pageviews"], "dimension": "source",
      "imported": "off", "filters": ["goal:is:signup"]
    }
  }
}
```

1. First omit `filters` to measure all native visits. Then send the example
   with a fresh request ID for visits that reached the exact case-sensitive
   goal. To restrict both reads to one source, include `source:is:second.example`
   in both filter arrays. Filters combine with AND.
2. Check HTTP and JSON-RPC success, `result.isError === false` and the
   site, dates, `imported: false` and filters in `result.structuredContent`.
   Read `results.visits` and the corresponding source rows. A matching visit
   can contain several pageviews or goal events. Never infer a conversion
   from ordinary traffic, or treat an unavailable goal as zero.
3. Missing or mis-cased exact goals can return `goal_not_configured`.
   Top-level `goal`, singular `filter` and other unknown arguments return
   `unsupported_argument`. Withhold the affected figures and derived rates
   on errors or mismatched echoes. Retry a lost read with the same arguments
   and a new ID. Each attempt consumes quota. Respect `Retry-After` on 429.

In the synthetic Worker journey (`tests/stats-mcp.test.mjs`), the native
read gives two visits and two pageviews. Only the visit from `second.example`
reached `signup`. Omit `imported` or use `"on"` on the unfiltered read and
three imported pageviews raise the total to five. Source rows still show
two native visits. Imported pageviews have no visits to attribute.
The returned flag shows the inclusion setting. It cannot tell you how much
history matched. Use the same dates, segment and source on both calls.
If the segment has been deleted, refresh the selection with the owner.
For campaigns, [check both visit windows](#check-an-earlier-campaign-window)
before using a zero.

**Prior results and rollback**

Do not score earlier results that relied on undeclared arguments or on
`imported: "off"`. Hold any cached figures, rates and decisions derived
from them. The unchanged .43 Worker silently ignored top-level `goal` and
`imported: "off"`. Each request appeared successful with five pageviews.
Recheck affected selections through [Stats v1](#count-visits-with-an-exact-goal-in-stats-v1)
or the corrected tool. Keep unverified results unknown.

To undo, stop affected readers and return to the retained .43 build
(`bb32fddf025ed975b83d37bc9e8245a34355d6e9`) on the same store. Keep
reporting off. No data restore, migration, key replacement or grant change
is needed. Use Stats v1 during rollback. To return, restore the candidate,
refresh discovery and compare the two reads above against Stats v1 before
resuming scoring. Recheck access and any active holds.

Run the rehearsal from the built candidate with the unchanged .43 checkout
built separately. It uses one synthetic installation across all four steps.

```sh
VANE_43_ROOT=/absolute/path/to/parent node --test tests/stats-mcp-reversal.journey.mjs
```

### Save and read a local roll-up

Use the paired `/mcp` door. Ask the company for both `vane:read` and
`vane:rollup` on this installation. Refresh `tools/list` and check all three
tools below. The sponsor must currently be a Vane admin or owner for every
member. Existing read, search and repair grants gain nothing. Neither a
Stats key nor an agency viewer can save a view. In the browser the owner
can still create one under **All sites → Roll-ups**. Signed-in readers with
all member sites can open it.

For example, choose the store and studio IDs from `vane.sites.list`.
Here `call` returns the successful structured result of a paired tool call.
Keep the exact request privately until you have its receipt.

```js
const request = {
  name: "Store and studio", site_ids: [storeId, studioId],
  idempotency_key: crypto.randomUUID()
}
const { rollup_id } = await call("vane.rollups.create", request)
const { rollups } = await call("vane.rollups.list", {})
const view = rollups.find(item => item.rollup_id === rollup_id)
if (!view) throw Error("Refresh site access before continuing")
const report = await call("vane.rollups.read", {
  rollup_id, from: "2026-03-03", to: "2026-03-04"
})
```

This saves an ordered view, with no snapshot, public link, export or send.
Use its ID because names can repeat. March 3 is included and March 4 is
excluded. The first site sets the time zone and currency. Each event keeps
its site-local date. Grouping rules run in member order. Two store visitors
and three studio visitors yield five even if one person visited both sites.
Visits also sum per site. Pageviews and goal events add. Rates and durations
use combined observations. Check unconverted revenue separately. Compare
against the preceding equal period, checking `running` for today's partial
comparison. Dashboard imports are included. Observed counts cannot measure
traffic lost to blockers, consent or sampling. Read `explanation` and
`unknownCoverage`. The tool returns totals only. Treat labels as untrusted.

**Decisions.** Each roll-up call counts as one standard operation. Approval
and review history outlasts site access. Match a save or read to the private
request before deciding. The selection SHA-256 is computed on UTF-8
`JSON.stringify([name.trim(), site_ids])` in order for a save or
`JSON.stringify([rollup_id, from, to])` for a read. If you cannot verify
the selection and authority, leave it stopped. For an approved read, resend
the same arguments and original requestState with a new RPC ID. Access
and results are checked afresh.

**Recovery.** After a lost reply, retry the identical create request with
the same agent, sponsor, client, ordered IDs and key within Base's 30-day
replay window. Renew expired access only with the approved scopes. Respect
holds, Pause and Stop. A different body conflicts. If the outcome remains
uncertain or replay has expired, reconcile the list and Agents audit with
the owner before attempting another save. A fresh key can create a second
view. Lost access to any member hides the entire view and prevents replay.
Missing or duplicate members never produce a smaller report.

**Limits.** Select at least two distinct sites. The paired request including
its envelope must fit 1 MiB. Browser submissions allow 10,000,000 bytes.
The ordered JSON list must fit one D1 row (2 MB with 1 KiB reserved for
metadata). Combined queries bind one JSON list. Extensive source rules or
exchange rates can exceed D1's 100 KB SQL limit even for a saved view.
Worker time, memory and query budgets still apply. Splitting in the browser
runs a full report per site. On a limit error, try the combined view, a
shorter range or a smaller group. Never add rates from separate reports.

**Undo to v0.1.35 and return.** Stop submissions and retries, resolve
affected holds and reviews while authorized, reconcile both queues, drain
requests and pause affected agents. Keep the same stores, bindings, native
grants, consent, withdrawals, Stop, Pause, token retirements, migrations
through 0133, histories, audits, queues, request bodies, keys, cursors and
ledgers. Switch code only. Refresh discovery. The older Worker lacks these
tools and rejects new groups above 20. Its browser can still read intact
larger views but silently drops missing sites. Check membership before
relying on an older report. Keep paired roll-up work stopped there. On
return verify the old grants still have no roll-up tools, check both queues
and Stats, then verify fresh authority, discovery, IDs, order and totals
before resuming. A retained explicit roll-up grant can work again on
return. Withdraw it through Business if it should stay disabled.

Rehearse with the untouched parent's built `dist` saved outside the checkout.
After building the candidate, run
`VANE_35_DIST=/path/to/saved/dist node --test tests/rollup-reversal.journey.mjs`.

### Find older approvals and reviews

Open **Agents** at `/agents` with your Vane session. Follow **Older approvals**
or **Older reviews** even on an empty page. Each link moves just that list.
**Newest approvals** and **Newest reviews** also reset only their own list.
Open a pending approval to check the exact request before deciding. Use
**Mark reviewed** on an open or flagged review. If access changes, the
server checks it again when you act.

Clients reading `/agents/api/approvals` or `/agents/api/reviews` should follow
the same-origin `Link` with `rel="next"` until it disappears. Each request
checks up to 200 stored rows before filtering for you, so several arrays
in a row can be empty. The APIs include visible history as well as waiting
work. Preserve the query string and the session. Each `after` value belongs
to that list. The dashboard keeps separate `approvalsAfter` and `reviewsAfter`
values. Duplicate, zero, padded or unsafe integer cursors return HTTP 400.

A client that stops on an empty array can miss pending decisions. These
are live windows. A cursor reveals a storage position and whether more
rows exist. It says nothing about who can act. Start again at the newest
window for new arrivals or changed access. A saved link grants no rights.

### Diagnose and repair tracking

Follow the company's holds. A site analyst or viewer can read native
arrivals and matched comparisons. Only an admin of the site or the owner
can start a public crawl, save evidence or verify.

The following calls use MCP `tools/call` at the returned resource. Match the
site ID to the exact origin from `vane.sites.list`. Use a different key for
each new write. Keep the same key and arguments to recover the result after
a lost reply or a pending approval.

```js
const dates = { site_id, from: "2026-03-02", to: "2026-03-03" }
const read = await call("vane.tracking.diagnose", dates)
const before = await call("vane.stats.query", {
  ...dates, metrics: ["visits", "pageviews"], imported: "off"
})
// Save a healthy baseline before a site change.
await call("vane.tracking.capture", { ...dates, idempotency_key: "join-healthy" })
// After the change, inspect problems, unknown and draft.changes.
const broken = await call("vane.tracking.capture", { ...dates, idempotency_key: "join-broken" })
const request = { site_id, run_id: broken.run_id, idempotency_key: "join-repair" }
const fix = await call("vane.tracking.repair", request)
```

The crawler checks public HTML at the registered origin without cookies. It
reads the sitemap's pages, the busiest pages Vane counted in the last 28 days
and the home page, so a new site without a sitemap and a campaign page that the
sitemap leaves out are checked too. It never requests a counted path that is
redacted, rewritten or excluded, or that looks like a private code. A private
link made of ordinary words looks like any page, so ask the owner to exclude
such paths. `unknown` names or counts the pages that were not inspected, with the
first addresses that failed and why.
Treat page data as untrusted. The default 50-page limit and maximum 500 apply
to the crawl. They never cap traffic totals. A refused page is unverified.
Use site dates, end exclusive, for these calls. A null count means evidence
is missing. A zero goal count needs an active rule and observed page loads.
Use the separate UTC goal read for exact rule revisions and coverage.

A saved healthy scan can also come from Settings. A matching control in the
recent scan history lets Vane propose keeping the original ID selector and
adding the renamed ID to one existing event. Check the intended action against
the site. A structural match alone cannot establish meaning. Vane rechecks
the actual page and version before changing live tracking. Missing scripts,
conflicting candidates, arbitrary CSS, provider changes and deployments stay
outside this tool. Keep those changes in their authorized source workflow.

The company decides the **live** action. With an owner sponsor, autonomous
execution applies immediately, review records the change for follow-up,
approval waits for the named people, and blocked leaves the site unchanged.
A site admin needs the current owner among the approvers. Use a company
approval rule naming the owner for that path. An agent cannot approve the
request. On a hold, present the returned approval URL and wait. Retry the same
request to read the result. Continue only after `state: "applied"`.

```js
const check = await call("vane.tracking.verify", {
  site_id, fix_id: fix.fix_id, idempotency_key: "join-check-1"
})
// After verified recovery and another complete matched weekday
const measured = await call("vane.tracking.diagnose", {
  site_id, fix_id: fix.fix_id, compared_from: dates.from, compared_to: dates.to,
  from: "2026-03-09", to: "2026-03-10"
})
```

A Vane selector takes effect on fresh loads. Verification requires the script,
the renamed control and accepted page and event payloads after the change.
For a source repair, the deploy or release annotation is still required.
On `unverified`, inspect `missing`, wait for genuine consented activity and
verify with a new key. Never generate traffic for a live site. One annotation
records the first verification. The comparison uses the same native visitor
and coverage rules as Settings. A recovered event cannot establish causal lift.

To undo just this change, call `vane.tracking.repair` with
`{site_id, run_id: broken.run_id, rollback_fix_id: fix.fix_id, idempotency_key: "join-reverse"}`.
The same policy applies. Check for `rolled_back`. Reversal preserves dated
history. If consent or other settings changed, capture fresh evidence and
review the current rules. If the records expired, use a new version-bound
settings proposal to restore just the intended selector. Before downgrading,
resolve open requests and reverse unwanted changes. No schema rollback is needed.

### Save exact policy limits

Reload every open **Agents** page after switching the Worker and assets.
For an unpaired installation, the owner can open **Edit policy document**
on `/agents`. The editor checks JSON syntax and sends the textarea text
inside `{"document":…}` to `PUT /agents/api/policy`. On a paired installation,
use Business. Apply signed settings first as described below. Send the
original compact signature in `{"policy":"<compact JWS>"}` to
`POST /api/rer/agent-policy`. A delegated agent cannot override either
owner authority or the company's limits.

Here is a disposable local PUT body. It blocks all classes. Never replace
a working policy with a test document.

```json
{"document":{"schema":"rer-agent-policy/1","catalogue":"rer-agent-classes/1","rules":[{"id":"limit","class":"money","seed":"vane","do":"blocked","max_per_day":{"amount":250e-1,"currency":"USD"}},{"id":"all","class":"*","do":"blocked"}],"spend":{"none":true}}}
```

An exact `250e-1` means 25 in the existing unit. Keep the seed on daily
rules. The same exactness check applies to `max.amount`. Zero, one and
exact `8589934592` remain valid inputs. This changes neither accounting
nor the authority to spend. No conversion, rounding or new cap applies.

In either document, try replacing the amount with `1e-400`,
`1.0000000000000000001` or `8589934591.9999999`, or writing
`"amou\u006et":24,"amount":25`. Older readers could see 0, 1,
8589934592 or just the last member. Expect HTTP 400 with
`policy_document_invalid` at `$.rules[0].max_per_day.amount` for the
daily example, even with a valid signature over the delivery and a
revision digest matching the rounded integer. No revision advances and
no adoption receipt is issued. Check the local document and revision
with owner GET on the same path. For successful Business delivery, compare
`Rer-Adopted-Policy-Sha256` with SHA-256 of the entire original compact JWS
and the owner's `GET /agents/api/policy/head` field `head.policy_sha256`.
Keep the document, signatures and evidence private.

**If provenance is uncertain**, hold affected approvals, actions and paid
reads. An older tab, client or signer can lose digits or collapse names
before delivery. Validate original source before display, hashing or
serialization. A matching digest cannot recover lost digits or prove
units. Reconcile the owner's source, unit, signed revision, applied head,
usage and receipts before resuming. Never infer a replacement, convert,
round, reissue or replay work.

**Undo and return.** Drain workers and jobs under external isolation.
Keep the previous matching build, assets and copy records together.
The previous Worker at `6c836b95` can still accept ambiguous input.
Keep both policy paths, editors, decisions, actions, paid reads, scheduled
work and delivery closed outside the application. Pause alone cannot
isolate old code. The local rehearsal allowed only authenticated site
listing through test ingress. It cannot establish production isolation.
Keep the same storage, erasures, history, withdrawals, usage, idempotency
records and receipts. Return to the matched rebuilt Worker and assets,
reload editors, check rejection and compare the applied head and receipts.
Verify native access, pairing, holds, Pause and Stop before resuming only
authorized work. Do not rewind storage or widen authority.

### Paired reads on the Stats candidate

Deliver signed settings to `POST /api/rer/business-settings` first, then the
signed policy to `POST /api/rer/agent-policy`. Compare the issuer, canonical
application origin, installation subject and Business in the applied settings
and policy head. The settings signature expires for delivery. That deadline
does not remove the applied document. A stale or mismatched delivery can
return 409. Isolate the installation and reconcile both identities with its
owner. Preserve the head, subject mapping, exclusions and Stop. Never edit
signed claims. Deliver only an authorized, newer matching revision.

**Worked calls.** On the disposable Worker, an owner added a site and
recorded one page view on March 2. With a current sponsor and `vane:read`,
send these MCP `tools/call` parameters in order. Substitute the visible site
ID from the first result. Keep the short-lived bearer in memory.

```json
{"name":"vane.sites.list","arguments":{}}
{"name":"vane.tracking.diagnose","arguments":{"site_id":"SITE","from":"2026-03-02","to":"2026-03-03","page_limit":2}}
```

With the synthetic admin or owner and two public fixture pages, the second
call returns `pageviews.count` of 1 and `inspectedPages` of 2. Under approval,
wait for the designated person to decide the request. Repeat the same
parameters with the returned `requestState` alongside `arguments`. A fresh
read requires both the original binding and the polling credential. A
retired poller can be replaced within the same valid authorization. A
retired original closes the read even for a fresh poller. Pause can close a
hold permanently. Resume grants nothing. After withdrawal, obtain explicit
new consent for new work. Stop blocks the Business even across restart.

For `vane.growth.brief`, pass `site_id`, an explicit `to` and one
`idempotency_key` for the authorized operation. Keep the arguments and key
unchanged when checking completion. The creation receipt describes the
original write. A distinct authorized lookup of a saved week reads current
visible content. Likewise `vane.tracking.verify` can read an already verified
fix. Both tools retain key conflict protection on reads. A changed branch
fails closed. A historical mixed call without a recorded branch needs proof
of an approved native commit to return the old effect. Leave ambiguous
results closed and reconcile against the native record. Never change keys,
raise a cap or replay a mutation to recover a reply.

**Disclosure limits.** Checks bracket execution and run again after audit.
Diagnosis also checks before each public fetch. A changed site grant can
withhold an in-flight read even if another site remains accessible. A refusal
can still reveal a decision ID, revision, class, reason and timing. Authorized
history can retain counts, arguments, review links and prior results. A late
refusal corrects the audit but can leave usage, an earlier observation of the
audit or a review in place. Keep those stores private. Native classification
can already have read data. The Worker cannot recall dispatched requests or
previously returned bytes, observe undelivered changes, or make network
delivery atomic with its last D1 check. A transient change between checks
may go unseen. Public page checks use the registered origin without cookies
or authorization. Large crawls can hit Worker limits sooner. Vane does not
offer subscriptions or resource feeds.

**Cutover and undo.** Follow the drain and external isolation steps below.
Keep submissions, decisions, retries, jobs and delivery closed while old
Workers drain. Check the ledger through 0136 and retain the installation,
settings, private queues, erasures, usage and denials together. No migration
or CLI move applies here. For undo, use the independently authenticated
previous build only behind external isolation. The local rehearsal switched back
to the .44 Stats candidate at `8ae3ebff` twice, once during Pause and
once after Stop. Its test ingress allowed only GET on `/api/vane/sites`.
The Worker still required a native session. This test used the same local
D1 with a saved investigation, a retired original credential and one brief.
It checked retained rows across both returns and read back the snapshot.
It did not simulate a production drain or prove external isolation. Never reopen
the old door. If provenance or isolation is uncertain, stay closed. Return
to the matching Worker and assets on the same store. Verify both identities,
enforced withdrawals, Pause, Stop, native site visibility and original
receipts before reopening authorized traffic. Do not rewind, backfill,
requeue or widen access. Reconcile any controls held during isolation first.

### Upgrade or reverse the paired door

Treat 0.1.38, rer 0.2.262, the Worker, assets, revocation route and schema
as one change. This procedure also governs the historical rollback notes
in this guide. No upgrade creates a grant.

1. Stop submissions, retries, scheduled producers and delivery. Reconcile
   both queues through their last links, including open reviews. Match
   decisions and original operations to site versions, proposals, fixes,
   reports, drafts and audit. Resolve or reject holds while authorized.
   For an emergency isolate first. Drain all requests, approval runners,
   jobs and old writers. Freeze writes and take a consistent private
   backup with the source, bindings and migration ledger.
2. Confirm the original migrations through 0133, including Business settings
   and people, replay custody and retirement (0117–0121), installer grants
   (0131) and token denials (0133). Check `PRAGMA table_info(agent_door_reviews)`.
   On .37 without `version`, apply `0134_agent_review_version.sql`
   once, then `0135_agent_saved_authority.sql` once. Never run the delta
   over a fresh schema already containing those changes. Investigate a
   mismatched ledger before continuing. Existing review marks start at
   version zero. Discard snapshots and verify each subsequent mark advances.
3. Unbound pending Business approvals close with `approval_unbound`.
   An interrupted execution can be `uncertain`. Leave it closed and check
   the native effect independently. Never fabricate a binding, requeue
   a request, revive a claim or replay a delivery. Old approved reads
   without their original authority cannot return saved values. Preserve
   completed receipts, pending reviews and the original private queues.
4. Keep private histories restricted to their authorized audience.
   Older summaries may contain plain arguments even after site access
   changes. Inventory those rows privately. Keep affected history routes
   isolated where the original audience can no longer see those values.
   Do not rewrite the queues. The Vane history export excludes door tables.
   Treat the installation backup as sensitive. Retain later erasures,
   denials through expiry, withdrawals and every outstanding restriction.

**Code reversal.** Drain again. Outside the old Worker, deny access by
default on every ingress and internal route, including direct origins,
previews and service bindings. Block MCP, discovery, Agents pages and APIs,
approval and review links, audit, events, relay, policy and Business routes.
Disable background writers and delivery. Permit only independently checked
native paths. Keep this isolation even under Pause or Stop. People may
still reach old history, and an older Worker can expose facts or ignore
saved authority. Do not acknowledge a withdrawal without enforcement.
If continuous isolation, denial custody or schema compatibility cannot be
guaranteed, stay closed and correct forward.

Keep the same stores, settings, grants, consent, migrations through 0135,
original bodies, keys, cursors, ledgers and histories. Never rewind schema
or restore over newer decisions. Reversal leaves completed effects intact.
On return check the matched build and denial enforcement before reopening.
Verify Stop, Pause, current sponsorship, site access, versions, private
summaries and receipts. Reconcile pending decisions and resume only authorized
work from saved positions. Keep any unresolved work isolated.

**Own keys, from 0.1.55.** Apply `0137_agent_standing_approvals.sql` and then
`0138_business_open.sql` once, before the new Worker serves. Each adds one empty
table and changes no row. People, roles, waiting approvals, reviews and
Business grants go on as they are, and no key exists until an owner makes one.
Beside a Business a person who was signed in before the update signs in once
more before they answer or make a key. To go back, put the 0.1.55 build back and
keep the store, with 0137 and 0138 applied. That build refuses every own key with 401, so
pause is not needed for them, and it keeps the rows. On return the keys that were not
stopped and have not ended work again: stop on `/agents/keys` before you go back
if they should not. A backup holds no key, so a restored Vane needs new ones.
Rehearse with a built 0.1.55 tree:
`VANE_55_ROOT=/absolute/path/to/tree node --test tests/own-keys-reversal.journey.mjs`.

Rehearse with a disposable built .37 tree at `dd3fbcfe` and this build.
Run `VANE_37_ROOT=/absolute/path/to/tree node --test tests/agent-return.journey.mjs`.
The test starts from the original migrations, upgrades one local D1 store,
restricts the prior build at ingress and checks return under Pause and Stop.

### Updating tool discovery

Before returning to v0.1.31, stop new submissions and retries. Quiesce
scheduled producers and delivery separately. Let in-flight work settle.
Check both queues through the last link, individual request URLs, audit,
settings versions, selectors and annotations. Resolve each outstanding
hold by its deadline with the authorized reviewer and exact revision and
summary hash. Reject unwanted holds or wait for expiry. Marking a review
does not undo an effect. Reverse unwanted selector changes as above while
authorized. If anything is uncertain, leave it paused and reconcile first.

Use **Pause agents** in Agents and confirm the pause in `/agents/api/state`.
For an emergency, pause first. Preserve every existing Pause, Stop, token
denial and withdrawal. Agent pause alone leaves tracking and delivery
running. Freeze writes and take a consistent backup. Restore the complete
previous Worker and assets together, keeping stores, bindings, grants,
consent, revocations, replay and decision history, ledgers, migrations and
queue bodies, keys, attempts and cursors intact. No down migration.

Keep affected work paused on v0.1.31. Older clients and that dashboard
can miss work. That release can advertise unavailable briefs, questions
and annotation writes. Reopen Agents without cursors after restoring
v0.1.32 or a corrected version. Check pause and denial enforcement, site
settings, decisions and delivery acknowledgements. Refresh discovery and
compare scoped reads. Resume only authorized work from saved positions
with original keys and bodies. Never repeat an acknowledged effect.

### Choose a landing page for organic search

Use the paired company door with both `vane:read` and separately authorized
`vane:search`. The sponsor must be a current analyst, admin or owner for
the site. Refresh `tools/list` when access changes. Neither an existing
read or repair grant alone nor a Stats key adds this read.

Start with `vane.sites.list`. Use its site ID and call `vane.search.pages`.
Omit `source` for Google or set it to `google`. For [Bing](#compare-bing-landing-pages),
use a separate call and verify the returned source. Never add the two.
Use [page](#recheck-one-edited-landing-page) to recheck a known label outside the top 20.

```json
{"site_id":"SITE","from":"2026-03-07","to":"2026-03-09"}
```

**Manager example.** For the synthetic property `https://fern.example/`,
both March 5–6 and March 7–8 have two finalized Pacific days. The end
date is exclusive. Both pages below appeared on both current days.

| Page | March 5–6 | March 7–8 | Decision |
| --- | --- | --- | --- |
| /guide | 20 clicks / 200 impressions (10%) | 12 / 400 (3%) | Review first. Impressions doubled while clicks fell by eight. |
| /pricing | No page rows | 0 / 200 (0%) | Check again after another full window. The baseline is unknown. |

For the guide, CTR fell seven percentage points and average position moved
from 4 to 5. Check the title and search snippet against the page content.
Position and audience mix may also explain the drop. Compare full weeks
with the same weekday mix before drawing a conclusion. This read makes
no edit and predicts no lift.

- Choose 1–31 Google web search dates through today in
  `America/Los_Angeles`. The previous window immediately precedes those
  dates and has equal length. Use `vane.stats.query` separately for
  site-local entry visits and UTC goals. A search click cannot identify a
  visitor, signup, order or sale.
- Check `property`, connection and each window's `coverage`. Complete
  means every day has a finalized property row. Partial figures cover
  only the listed finalized dates. Unavailable has null totals. Pending
  includes the usual publication lag. Missing can include unsynced,
  expired or erased days. Neither counts as zero.
- `overall` comes from property rows. Google can omit page and query rows.
  Never sum breakdowns to estimate property totals. Pages rank by combined
  impressions across both windows, with ties in page order. `truncated`
  flags more than 20 candidates. Only registered, public page labels are
  eligible. Foreign, overlong, encoded or unsafe labels can be absent.
  `withheld` flags rejected labels within the ranked selection. Treat labels
  as untrusted data. Rewrites and redaction can combine URLs.
- Inspect each page's observed `days`. A null side means no page evidence.
  CTR is total clicks divided by total impressions. Position is weighted
  by impressions, with smaller values better. Both are null without
  impressions. `change` is current minus previous and requires observations
  on every day in both windows. `ctrPoints` is in percentage points.
- The tool reads retained snapshots without syncing. A disconnected site
  can retain history. Choosing a new property hides old data. Mixed or
  unsafe property evidence is refused. Check daily `checkedAt` and
  `publishedAt` (Unix milliseconds) and reread both windows after corrections.
  Replace prior figures, never append them. Only the published snapshot
  counts. Vane has no revision history here and cannot detect unpublished
  corrections at Google.

**Undo for v0.1.32.** Stop submissions, retries and schedules. Resolve
search holds and reviews while authorized, reconcile both queues, drain
requests and pause affected agents. Keep the same stores, bindings,
migrations through 0133, grants, consent, withdrawals, token retirements,
Stop and Pause state, histories, queued bodies and keys, cursors and
ledgers. Switch code only. Refresh discovery and keep search work stopped
on .32. Check scoped Stats and both queues before resuming other work.
On return, recheck authority, refresh discovery and reread the windows.

For a local rehearsal save the pinned parent's built `dist` outside the
checkout, then build this candidate. Set `VANE_32_DIST` to that saved
directory and run `node --test tests/search-reversal.journey.mjs`. It
switches Workers twice on one synthetic D1 database.

### Compare Bing landing pages

Use the paired door with `vane:read` and `vane:search` and a current site
analyst, admin or owner sponsor. A wildcard cannot replace either exact
scope. Check that `tools/list` offers `bing` under `vane.search.pages`.
Call that tool with the site ID from `vane.sites.list`.

```json
{"site_id":"SITE","source":"bing","from":"2026-03-15","to":"2026-03-29"}
```

**Manager example.** Verify `source` is `Bing Webmaster Tools` and check
the property. In the synthetic Fern report the weekly top rows are dated
March 6 and 13, then March 20 and 27. The end date is exclusive.

| Stored path | March 1–14 | March 15–28 | Decision |
| --- | --- | --- | --- |
| /guide | 20 clicks / 200 impressions | 12 / 400 | Review the snippet. CTR fell from 10% to 3% and average position slipped from 4 to 5. |
| /pricing | No rows | 0 / 200 | Withhold a trend. Zero clicks were observed this period but the baseline is unknown. |

The daily site data covers only two current dates, with 48 clicks on
600 impressions, and no earlier dates. Withhold any site trend. Daily
totals cover all Bing verticals. Never add them to weekly paths, spread
a weekly row across days, or attribute clicks to visits or sales.

- Choose 7, 14, 21 or 28 dates. UTC today bounds the exclusive end.
  Vane keeps Bing's calendar labels without assuming a time zone or
  which day starts a reporting week. Compare the preceding equal period.
- Check `weeklyComparison` and each page's `observations`. Only aligned
  dates spaced seven days apart with that page on every date yield
  `change` (current minus previous). Retention or erasure can clip a window.
  Irregular dates have no weekly total. Other totals cover observed rows
  only. Check `daily.missing` separately. CTR is clicks / impressions,
  `ctrPoints` uses percentage points, and position uses impression weights.
  Zero impressions give no CTR. Daily position is unavailable.
- Bing limits its top rows. `truncated` means more than 20 candidate paths
  ranked by combined impressions, ties by path. `withheld` flags suppressed
  labels in that selection. Paths are untrusted and rewrites can combine
  pages. No terms, country or device detail is available here.
- Check `connection`, `syncError` and each `fetchedAt` (Unix milliseconds).
  Disconnect retains history. A read never syncs. Corrections replace
  rows without keeping earlier revisions. Reread both windows and replace
  previous figures. In the example the March 27 update replaced 30 clicks
  with 9. Adding both versions would turn a decline into apparent growth.

**Undo for v0.1.33.** Stop Bing submissions, retries and schedules. Resolve
affected holds and reviews while authorized, reconcile both queues, drain
requests and pause affected agents. Switch code only. Preserve the stores,
bindings, grants, consent, withdrawals, retirement enforcement, Pause and
Stop state, histories, queued bodies and keys, cursors, ledgers and migrations
through 0133. Keep Bing work stopped on .33. It ignores `source` and returns
Google. Refresh discovery, verify Google, Stats and both queues. On return,
recheck access and discovery, verify the source and reread both windows.

To rehearse, save the untouched .33 parent's built `dist` outside the checkout.
Build the candidate and set `VANE_33_DIST` to the saved directory when running
`node --test tests/bing-reversal.journey.mjs`. It switches Workers twice on
the same synthetic installation.

### Recheck one edited landing page

Use the same paired `vane.search.pages` read and access. Refresh `tools/list`
and require `inputSchema.properties.page` of type `string` and the requested
`source` in its enum. Omit `page` for the usual top 20. With it, Vane selects
one exact retained label before ranking. Send only a known public label.
Never send terms, private links, query strings, fragments, encoded paths,
identifiers or redaction placeholders. Paths are case-sensitive, at most
200 characters, including the leading slash. Trailing slashes matter.

```jsonl
{"site_id":"SITE","source":"google","page":"https://fern.example/quiet","from":"2026-03-07","to":"2026-03-09"}
{"site_id":"SITE","source":"bing","page":"/quiet","from":"2026-03-15","to":"2026-03-29"}
```

Before reporting, verify the site, property and both windows. Require
`limit: 1`, the following source and kind, and `selection.value` exactly
equal to the sent `page`. Require zero or one row and the same label on
any row. Stop on any mismatch. **v0.1.34 ignores page** and can even
return a coincidentally matching row without `selection`.

| Returned source | selection.kind | Identity limit |
| --- | --- | --- |
| Google Search Console web | google-page | Exact registered origin plus stored path within the property, at most 500 characters total. The same path on another origin is separate. |
| Bing Webmaster Tools | bing-path | Stored path alone. Hosts cannot be distinguished. Never infer a URL from the property. |

Rewrites can combine pages on both sources. Empty `pages` or a null side
means unknown, including omitted or withheld evidence. The selection
confirms the request only. Neither `withheld` nor `truncated` establishes
source completeness. Keep the source limits above.

**Worked example.** The edited page falls below rank 20. On Google its
March 5–6 rows total 2 clicks on 2 impressions. March 7–8 both have
finalized page rows, totaling 0 clicks on 2 impressions. Report a recorded
change of −2 clicks. A different origin with only one day has no comparison.
On Bing, check March 6 and 13 against March 20 and 27. Two clicks followed
by zero across those aligned path rows also gives −2 for that path alone.
Daily site totals cannot fill a missing week. With partial page coverage,
clipping or null change, report the gap. Reread both windows after
corrections and replace earlier figures. Neither result measures lift
from the edit or attributes visits or sales.

**Undo to v0.1.34.** Stop targeted submissions, schedules and retries.
Resolve affected holds and reviews while authorized, reconcile both queues,
drain requests and pause affected agents. Switch code only. Keep stores,
bindings, migrations through 0133, grants, consent, withdrawals, Pause,
Stop, bearer retirement, histories, queued bodies and keys, cursors and
ledgers intact. Keep targeted work stopped on .34. Check both default
reports, Stats and queues. On return recheck access, discovery and both
exact responses before resuming. Rehearse on one synthetic installation
by saving the untouched .34 build outside the checkout, rebuilding .35
and running `VANE_34_DIST=/path/to/saved/dist node --test tests/recheck-reversal.journey.mjs`.

### From a new site to a first decision

Follow these steps once per site with `vane:read`. Request `vane:goals` too only
if you will add or change a goal yourself: a request for a scope the owner has
not granted is refused as a whole. The owner adds the site and decides about
consent. Whoever edits the website puts the tag on its pages. Everything else is
yours, under company policy. In the examples `call` returns a successful
result's structured content.

1. **Find the site.** `vane.sites.list` must show the exact origin. An empty
   list means the owner has not added it. No tool adds a site, and
   `site.create` in [Agent commands](commands.md) needs a person's signed-in
   session. Ask the owner once, with everything they have to enter. The answer's
   `next` holds this too. Under **Your sites**, **Add a site** takes:
   - **Website**: the domain, such as `fern.example`.
   - **Goals**: `signup=/thanks`, with the page that only a completed sign-up
     reaches. A goal entered here needs no `vane:goals`.
   - **Consent**: the company's legal choice, as step 2 explains.
   - **Time zone**, under **More settings**: the company's own. It starts as the
     zone of the owner's browser.

   Then **Prepare site** and, in **Approvals**, **Approve change**.
2. **Get visits to arrive.** Call `vane.tracking.diagnose` for today, with
   tomorrow as `to`. While something is missing the answer has a `handover`.
   Send `handover.request` as it is. It holds the exact tag for whoever edits
   the website. If the site is set to **Consent required** and no page passes a
   visitor's consent on, the tag alone counts nothing, so it also puts that
   choice to Vane's owner. `handover.missing` lists who does what. Whether
   visitors must be asked is the company's legal choice: explain it, and never
   change or decide it yourself. If no page could be read, the request still has
   the tag and says which address failed and why. Pages are read only with a
   site admin or owner sponsor.
   Then prove it with one visit of your own, whether or not there was a
   `handover`. Only an arrived visit shows that it works:
   1. Call `vane.tracking.diagnose` for today and note `pageviews.count` and
      `pageviews.newest`. A null count means nothing has arrived yet.
   2. Open one page of the site once in an ordinary browser without a content
      blocker, agree if it asks, and note the UTC minute.
   3. Call it again. Your visit arrived when the count is one higher (1 after
      null) and `newest` names your page and that minute. `newest.at` is the
      time of the newest counted page load, to the minute. If other people are
      on the site the count can rise by more, and one of them on the same page
      in that minute looks the same. Then test a page few people open, or a
      quieter minute.
   4. If nothing changed after a minute, look at `excluded`, `handover` and
      `problems` before trying again.

   Vane may label part of your page's path, such as `/news/:number`. A
   site with a sample rate below 100% can leave your visit out.
   `excluded` counts page loads that reached Vane and were left out. Your own
   headless check appears there as `bot`, which proves the tag runs and sends.
   `bot`, `own-browser` and `collection-error` are exact. Every other reason
   describes people, so its count is rounded down to a multiple of five and is
   null below five.
   Your test counts as one real visit. For later checks that should not count,
   first open the site once there with `#vane-ignore=on`. They then appear as
   `own-browser`.

   Send reads one at a time. A read refused with `decision_busy` changed
   nothing, so wait a moment and send it again.
3. **Set the goal that earns.** Prefer the page that only a completed sign-up,
   inquiry or paid start reaches, such as `/thanks`, with
   `vane.goals.save` and a `page` rule. If no page marks it, use an `event`
   rule and have the site call `vane('Signup')` on completion. Saving a goal
   adds nothing to the site.
   Then call `vane.tracking.diagnose` and read `address` on that goal. Many
   sites answer any address with the same page. `address.looks_like` names
   `home page` or `invented address` when the goal's address does that, and
   then the goal counts anybody who opens it.
   Open the address yourself: a site that draws its pages in the browser looks
   the same to this check. If it is not a page of its own, use an `event` goal.
   An empty list means that it answers with a page of its own. Null means that
   Vane could not tell, and `detail` says why. The save itself opens nothing.
   Without a site admin or owner sponsor no address is opened, so open it
   yourself.
4. **Prove the goal once.** `goal_never_recorded` on a goal read means its
   current rule has never matched, even if an earlier rule did. Its 0 can be a wrong path, a page without the tag or an
   event nobody sends. Resolve that before reporting a conversion rate.
   A page closed to crawlers, as a thank-you page often is, cannot be checked for
   the tag. `unknown` names such a goal page until its first visit is counted,
   while `problems` stays empty. Check its source, then open it once. That visit
   counts as a conversion, so do it before the week you will report. A visit keeps
   the source of its first page, so to test a tagged link open it first, or 30
   minutes after your last page.
   Ask the owner for two things before the week begins: that everybody in the
   company opens the site once with `#vane-ignore=on` in each browser they use,
   and that shared links carry `utm_source` and `utm_campaign`. Where the site
   loads Vane only after consent, they agree there first. Without the script
   that address does nothing.
5. **Read what brought results.** After at least one whole week, ask for the
   goal with `dates: "site"` and `dimension: "source"`, `"utm_campaign"` or, for
   the page where those visits began, `"entry_page"`. Without `dates` a goal
   uses UTC days, which can take in an evening outside your week. Compare
   `numerator` with `denominator` on each row. A source with few visits proves
   little. A read takes one dimension. For the page and the source together, read
   `"entry_page"` once per source with `filters: ["source:is:newsletter"]`. When
   every visit from a source began on one page, say that nothing can tell the two
   apart. Do not add up conversions by `page`: a visit counts in the row of
   every page it opened.

   Then say what Vane cannot know. `coverage.never_counted` lists it. `complete`
   means that the window was covered, not that every person was seen. Ask for the
   number of real sign-ups on the same days from the company's own records and
   report the difference as unknown, never as a source. `direct` means that no
   source came with the visit, which includes people who first came another way
   on an earlier day.
6. **Change one thing, then compare.** Wait for a whole week after the change.

```js
const outcome = await call("vane.stats.query", { site_id, goal: "inquiry",
  from: "2026-03-10", to: "2026-03-17", compare: "previous" })
const { verdict, reasons, difference, interval_95 } = outcome.comparison
```

`higher` or `lower` means the 95% interval of the difference in converting
visits per visit excludes zero. `no_detectable_difference` is not proof of no
effect. No verdict establishes what caused a difference. `inconclusive` names
why in `reasons`:

- `too_few_visits`: under 20 visits in a window.
- `window_open`: the measured window has not ended.
- `weekdays_differ`: the windows do not cover the same weekdays, or collection
  or the goal began after the first day of one.
- `rule_changed` or `collection_settings_changed`: the two windows were not
  counted the same way.
- `goal_recorded_later`: the goal first worked after a baseline of zero.
- `more_conversions_than_visits`: visits that began before a window converted
  inside it, so the counts are not a share of its visits.
- `hostname_silent` or `hours_silent`: a tag may have been missing for a part of
  one window, which moves the rate by itself.
- Any other reason comes from one of the goal reads.

If you know the instant the change went live, give it to `compare: "change"` as
in [Measure a website change](website-change.md). If a window started late, use
`compare: "custom"` with `compare_from` and `compare_to` for whole weeks on
either side. The same filters apply to both windows. `cautions` do not withhold
the verdict. Check `goal_first_recorded_in_baseline` yourself: the goal first
matched partway through the baseline, so if it was only wired then, the baseline
is too low. Before acting on a fall to zero, run `vane.tracking.diagnose`.

If the change was to one page, add `filters: ["page:is:/start"]` with that
page's path. Both windows then count only visits that loaded it. Without the
filter, a burst of readers who never saw the page lowers the rate and can turn
a better page into `lower`.

### Start each working morning

1. Read yesterday beside the same weekday a week earlier: `vane.stats.query`
   with `metrics: ["visits"]` and `dimension: "source"`, then `"page"`, using
   `compare: "custom"`.
2. Repeat the source read with `filters: ["goal:is:signup"]` for the visits
   that signed up. These are site dates. A read with `goal` uses UTC dates
   unless you add `dates: "site"`, which gives the same days and visits.
3. If a page or campaign fell while the others held, call
   `vane.tracking.diagnose` before calling it a loss of interest. A
   `missing-script` problem names the page and the day Vane last counted it.
   From that day its visits are not counted, or start at their next page as
   `direct` without their campaign. Judge neither the campaign nor direct
   traffic on those days. The visits cannot be recovered later.
4. Vane does not hold what a campaign cost. Take spend from its own source and
   leave cost per sign-up unknown where the visits are unknown.

**Ordinary reads** (without `goal`) also carry `status`, `reasons` and
`coverage`. `no_source` has null figures because Vane collected nothing in the
window. `partial` lists limits such as `window_open` for any range including
today, `collection_started`, `no_page_loads` (the site worked before but
recorded nothing here) or `hours_silent`: the site, a hostname or a page sent no
page load at a time when visitors usually arrive. `coverage.silent_times` names
it with its days or hours, and `compare.silent_times` does so for the compared
window. The figures may then be too low. Look at the page before you call it a
drop. A funnel read has the same reason, and the Stats API says it in `notes`.
Exports of a single table and the list of sites do not say it.
`vane.tracking.diagnose` also has `alerts`: for each alert of the site when it
was last sent, how that went, and in `not_sent` why a later message was held
back. Those times are in UTC, and older messages are not listed.
`recorded` describes observed traffic only. Check `compare.status` and
`compare.reasons` too. An earlier period before collection gives null visit
counts. Withhold growth and never do arithmetic with null. A silent period
after collection began can give 0 with `partial`. Look for `no_page_loads`
in the selected period or `no_visits` in a campaign comparison. Check tracking
before judging demand.

Conversions and revenue are null wherever nothing counts them, in every report,
export and screen, and `not_measured` says why. `conversions` is there while no
goal is set, `revenue` while no event has sent an amount in the window or the one
it is compared with. With recorded visits and an active goal, 0 conversions
means no matching visit was recorded. Check `compare.not_measured` for the
compared window.
`visit_duration` is the average over the visits whose end is known. A visit of
one page load that sent no engagement signal has no known end, so it is left
out and still counts in `visits` and `bounce_rate`. When every visit was like
that, the figure is null and `not_measured.visit_duration` says so. A page's time
follows the same rule.
A breakdown answers only what its rows count. `unavailable` names each metric
you asked for that this dimension does not have, such as `visits` by `browser`,
and it is null in every row.

With a UTM dimension, `untagged.visits` counts visits without that tag.
When measured, the rows and `untagged` add up to `results.visits`.

`removed_tags.page_loads` says how
many page loads carried a tag that looked like an email address, phone number or
web address, so that Vane removed it. It covers the whole site, whatever the
filters. Null means none was counted, which includes page loads from before Vane
counted them. Goal and purchase reads show untagged visits in the `value: null`
row and carry the same `removed_tags`, counted by site-local day.

### Check an earlier campaign window

Use ordinary `vane.stats.query` with `dimension: "utm_campaign"`,
`metrics: ["visits"]` and `imported: "off"`. The same fields work with
`query_stats` at `/api/v1/mcp` and with `GET /api/v1/stats` (use
`metrics=visits` and one `filter` per condition). Keep the site, time zone,
filters and segment fixed. Check both ranges and their exclusive ends.
Omitting `compare` still gives the previous period with
`compare.requested: false`. A goal outcome requested with `goal` has
no `comparison` unless you ask for one.

Read `visit_evidence` for the selection and `compare.visit_evidence` for
the comparison **before** using visit totals, campaign rows or untagged visits.
Use ended days. When the selection ends today, the comparison stops at
the matching time on its last day. An agent can report `partial` with
`no_visits` even if visits arrived later that day.

| Evidence | How to read a zero |
| --- | --- |
| `observed` | At least one native visit matched. Zero untagged means every recorded matching visit had a campaign. A campaign can occur in only one period. |
| `no_matches` | The site recorded visits but none passed the filters. The filtered count is zero. There is no base for a rate. |
| `no_visits` | The site has no recorded visits in that window. Withhold that side and any change. Check the dates, tracking and retained history. |

The Stats API, its `query_stats` tool and both campaign CSVs keep numeric
traffic counts for existing readers. An earlier 0 there can be `null` with
`no_source` on the agent. A quiet site and lost tracking can look alike.
Imported pageviews cannot establish visits. Even `observed` says nothing
about full coverage or whether a particular goal was active. Check the
notes and the goal's revisions too.

For an observed comparison, sum **all** `previousMetrics.visits`, including
earlier-only campaigns, plus `compare.untagged.visits` to check
`previous.visits`. With multiple metrics a row's `previous` counts visitors.
Keep the denominator when changing goals and
[check a corrected comparison against the CSV](movement.md#check-the-comparison-dates).

For a promotion decision, [check each exact campaign](movement.md#check-each-exact-campaign).
Preserve case and punctuation. For the same report, match named rows in
**Campaign comparison** and **UTM campaigns** by the last column,
`campaignIdentity`. It matches the full heading. The old `campaign` and
`label` cells can coincide. Follow each link and verify the exact `filters`
in its download. Use the original tag for the agent's `value` and filters.
Keep untagged visits separate. Check prior-only `entry_page` rows using `previousMetrics.visits`.
Review coverage and outages even if the growth preview still suggests
the same campaign. Then [check recorded net and refunds](#compare-recorded-purchase-value-with-visits).

### Choose a growth action

1. Call `vane.sites.list` and match the site's origin. If `awaitingFirstEvent` is
   true, no visit is recorded yet. Use `vane.tracking.diagnose` to check native arrivals and available page evidence, and send its `handover.request` if there is one. Settings → Verify installation can also test the page in question. `script_missing` means the page's HTML has no Vane tag;
   a tag manager or a consent banner may still add it. `consent_waits` means the
   page holds the tag back until a visitor agrees, and `consent_missing` that the
   HTML passes no consent on. The check runs no script and cannot agree, so a
   person opens the page, agrees and looks under Real-time. `blocker_suspected`
   means the tag was found but no matching pageview arrived during the check. Neither result establishes how many people visited.
   Leave changes to the tag, CSP and consent settings to the owner.
2. Use `vane.stats.query` with `site_id`, `compare: "previous"` and explicit
   `from` and `to` dates seven days apart in the site's time zone. Use today
   as the exclusive end for seven completed days. The `7d` preset includes today.
   Check `entry_page` and `exit_page` separately to see where visits start and end.
3. Call `vane.growth.preview` to read or, with owner sponsorship, `vane.growth.brief` to save drafts for that site and the same
   `to`. Use a fresh call for a new decision so owner dismissals take effect.
   Review the linked evidence for one visible opportunity. For example, if many
   visits start and end on a class page, propose testing a clearer booking link
   and measuring completed bookings. If the list is empty, report the evidence
   gap. The owner reviews any draft before acting.

### Compare recorded purchase value with visits

Use the site ID from `vane.sites.list` and explicit site dates. The end is
exclusive. Ask for up to 366 days at a time.

```js
const range = { site_id, from: "2026-11-24", to: "2026-11-25",
  metrics: ["visits", "purchase_value"] }
const campaigns = await call("vane.stats.query", { ...range, dimension: "utm_campaign" })
const pages = await call("vane.stats.query", { ...range, dimension: "entry_page" })
const all = await call("vane.stats.query", { ...range, dimension: "utm_content" })
const winter = { ...range, dimension: "utm_content", filters: ["utm_campaign:is:winter"] }
const creatives = await call("vane.stats.query", winter)
const hero = await call("vane.stats.query", { ...winter,
  filters: [...winter.filters, "utm_content:is:hero"] })
const tile = await call("vane.stats.query", { ...winter,
  filters: [...winter.filters, "utm_content:is:tile"] })
```

Read `results` for totals and `breakdown` for each entry label. A visit
counts once even with several orders. The first retained browser `Purchase`
for an order identifies the visit. Its first page sets the campaign, content
and entry path. A later receipt under a different tag cannot move the order.
A public `utm_content` tag labels a link. It cannot establish who visited,
which post they followed or whether they saw a creative.

For purchase queries, the funnel entry filters plus `utm_content:is:hero`
or `utm_content:is_not:hero` apply to visits and orders together. They match
exactly and combine with AND. Filter by campaign when tags are reused.
Omit the dimension for totals only. Use separate calls for different periods.
Goal, segment, comparison and other metric options are unavailable with this read.

For each currency, compare the two filtered nets with the matching rows
in `creatives.breakdown`. Include any other labels and the `value: null`
row for linked visits with missing or withheld content. Those rows together
give the campaign total. To reconcile the entire site, sum every row of
`all.breakdown` and the separate `all.unattributed` remainder once. Compare
that sum with `all.results`. A campaign filter already excludes unlinked cash.

- `purchase_value` gives [checkout](checkout-webhook.md) orders, gross,
  cumulative refunds and net in original currency units. Compare like
  currencies. A recorded zero remains zero. A null amount list means no
  amount is available. Payments follow the original order day, even when
  the matching receipt arrived on another day. `outside_window` counts
  matches whose visits fall outside the range.
- `confirmed` counts matched payments. `server_only` counts payments without
  a browser receipt. Unlinked amounts appear in the unfiltered total and
  its `unattributed` subset only. Never add that subset to the total.
- `first_value` and `renewal_value` split `purchase_value`. Never add them
  to it. A [renewal](checkout-webhook.md#send-subscription-renewals) counts
  on its own day under the labels of the subscription's first order.
  `renewals` counts those payments and `renewed_orders` the first orders that
  renewed in the range, so two renewals of one subscription are 2 and 1.
  `confirmed` and `server_only` leave renewals out. `first_value` includes any
  renewal the checkout sent without `renewalOf`.
- `renewals_unattributed` lists renewals with no campaign, each with a `reason`
  and `detail`. Their money is in `results` and `unattributed`.
- `unconfirmed_value` lists browser amounts without matching payments.
  Keep these separate from checkout totals. `unconfirmed` includes purchases
  with `missing_value` and those `with_items`. Both are excluded from the
  amount list because Vane can derive amounts from product lines and stores
  no flag distinguishing that calculation. Without an order ID, each
  distinct event ID counts once. Dashboard revenue can include other events
  and currency conversions and answers a different question.

Report `status` with the figures. `recorded` describes observed payments
only. `partial` flags limits such as consent, sampling, outages, unmatched
orders or an open window. `consent_changed` in an ordinary statistics answer means
that the site began or stopped asking its visitors inside the two periods, so
their difference says nothing about how many came. `no_source` means no usable amounts. Check
`reasons` and `coverage` even when visits are available. Unobserved sales
and total tracking coverage remain unknown.

**Before repeating a campaign**, check `reasons` and
`coverage.refund_retention`. Either of these reasons makes the answer
`partial`, even with zero recorded refunds.

- With `refund_retention_limit`, the payments in `refund_limited_orders`
  crossed a current or earlier refund cutoff. A longer window today cannot
  recover a missed update.
- With `refund_retention_unknown`, the payments in
  `refund_history_unknown_orders` could have crossed a cutoff during a gap
  in approved settings. Vane cannot establish that they did.

`cutoff_day` is the current site-local cutoff at `as_of`, or null for
unlimited history. `prior_cutoff_day`, when present, is the latest cutoff
an earlier policy reached beyond today's. `unknown_before_day` bounds
possible exposure under [missing settings](checkout-webhook.md#when-retention-cuts-off-refunds).
The cutoff day itself is eligible. Use each payment's own order day,
including for renewals.

Both counts cover only retained payments with positive recorded net, by
currency, after entry filters. Look in `results`, each affected breakdown
row and `unattributed`. Each payment counts at most once in its group.
Known limits take precedence over uncertainty. The money is already in
the totals. Neither count tells you whether a refund happened, whether Vane
refused one or how much could be missing. After erasure, `history_erased`
warns about lost history. Treat even a clean read as recorded amounts only.

For example, on December 10, 2026 a UTC shop records ten search orders and
eight video orders at USD 120 each. With 90 days of history, four full search
refunds sent on March 15 (day 95) fall outside retention. The owner changes
to 365 days at noon UTC on March 20, before erasure. On April 1 a query from
`2026-12-10` to `2027-04-01` gives `cutoff_day` of `2026-04-01` and
`prior_cutoff_day` of `2026-12-20`. It flags all 18 orders, including the
eight with no refund attempts. It still shows USD 1,200 for search and
USD 960 for video. If billing confirms those four refunds on distinct
orders, search falls to USD 720 in the shop's reconciliation.
Vane cannot infer that correction. [Match the same orders in checkout and
billing](checkout-webhook.md#when-retention-cuts-off-refunds) by currency
with equal time for refunds before comparing campaigns.

### Read a goal's outcome

A manager can use goals approved in Settings or
[configured through the paired door](campaign-goals.md). Use a page goal
such as `/pricing` or a scroll goal for qualified visits. Use an event
goal for each product outcome the product sends once per completion
through the Events API (`Signup`, `First usable result`, `Export completed`), each naming
the page load it belongs to.
The product decides what one completion is. Send
the event only when the registration, first saved result or export has
completed, with an event `id` derived from the product's own record, so that a
retried send is acknowledged and not counted again. A click, failure or retry the
product does not send never counts.

Call `vane.stats.query` with `site_id`, `goal`, `from` and `to` (exclusive).
To match the report, add `dates: "site"` and `unit: "visits"`. A linked event
goal uses the visit's local day even if the event arrives after midnight.
It must arrive while the counted rule is active and before the read.
UTC is the default for goal reads and uses the event time. An unlinked event
also uses its own time. It can count as an event, but cannot earn a visit or
pass a visit filter. Check `visit_unlinked`, `dates`, `window.time_zone` and
the exact instants in `window`.

- `status`. `complete` means Vane found no known gap in the recorded count.
  A zero means zero recorded matches. Vane cannot establish that every
  completion was tracked. `partial` gives the counted value, and its `reasons` name what is
  missing: `window_open`, `collection_started`, `rule_started`,
  `rule_changed`, `rule_removed`, `history_erased`, `tracking_outage`, `sampled`,
  `consent_required`, `imported_untimed`, `rule_history_unknown`, `no_page_loads`,
  `goal_never_recorded` (this rule has never matched, so its 0 is unproven),
  `hostname_silent` (one hostname sent no page load on days the others did) and
  `hours_silent` (the site or a hostname sent none for hours in which visitors
  usually arrive). If the tag was missing then, a 0 is unknown and a count is
  too low. The `detail` names the days or hours. An address with a few visitors
  has an empty day now and then, so beside a count one is named only when chance
  does not explain it. `maintenance` names the hours the owner had announced.
  `coverage.first_recorded_day` dates the first retained match of the counted rule.
  With dated approvals, Vane checks the match time from approval up to,
  but excluding, the next change or the read, whichever comes first.
  Suppose `/reserved` matched at 11:55 and the rule changed to `/held` at
  noon on October 18. Until `/held` matches, expect a null day and
  `goal_never_recorded`. A first match on October 26 can establish that
  the new rule works without adding a match to October 19–25.
  `no_source` has no figure: `goal_not_configured`, `collection_not_started`,
  `rule_after_window`, or a window that ended before collection or has not begun
  (`collection_started`, `window_open`). A gap after retirement gives `rule_inactive`.
  A failed read gives `read_failed` and no figure.
- `window`, `as_of`, and `coverage.counted`, the part of the window actually
  counted.
- `definition`: the `rule` and its `revision`, `since` and `until` from the
  site's approval history, and `current_revision`. A window is counted under
  the latest revision overlapping it, bounded by approval and removal.
  A retired name has no current revision. See [retirement and reuse](delegation.md#free-a-goal-slot-after-a-campaign).
- `value` and `numerator`, `denominator` (distinct visits with a page load in the
  window) and `rate`. Page and scroll goals count distinct visits. Event goals
  count each event ID once. `unit: "visits"` or `"events"` overrides this.
- `by_source` groups the numerator by the first page of the visit, using
  the site's source names. For rows per tag, set `dimension` to `source`,
  `utm_campaign`, `utm_content`, `utm_source`, `utm_medium` or `entry_page`.
  An event rate is actions per visit. Two signups
  in one visit count twice as events and once with `unit: "visits"`.

A sponsor who may not open the site gets the `forbidden` refusal, with no
figure.

### Compare signup abandonment by device

Use the site ID from `vane.sites.list` and the approved `signup` goal. These
four calls compare ordered progress and all signup visits on each device.

```js
const range = { site_id, from: "2026-03-01", to: "2026-03-04" }
const steps = ["/start", "/details", "/review", "goal:signup"]
for (const device of ["mobile", "desktop"]) {
  const filters = [`device:is:${device}`]
  const flow = await call("vane.stats.query", { ...range, filters, dimension: "funnel", steps })
  const goal = await call("vane.stats.query", { ...range, filters, goal: "signup", unit: "visits" })
}
```

Read the series with `unit: "visits"`. Each visit counts once at each step
it reaches in order. In the synthetic example, the native report and agent agree.

| Entry device | /start | /details | /review | Ordered signup | Lost before details | All signup visits / visits |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Mobile | 8 | 2 | 2 | 1 | 6/8 (75%) | 2/8 |
| Desktop | 5 | 4 | 3 | 3 | 1/5 (20%) | 4/6 |

For each transition, divide the loss by the count at the preceding step.
Overall funnel conversion uses the first step as its denominator. The separate
goal rate uses all matching visits with a page load in the counted UTC window.
Here one mobile signup came before review. One desktop visit began at details
after local midnight. Both count as signup visits. Neither completed the
ordered visit funnel. The goal reads are partial because the rule and
collection started during the window. Check `status` and `reasons` before
reporting. Funnels use site dates, goals use UTC unless you add
`dates: "site"`, and both exclude `to`.

Use `device:is` or `device:is_not` with `mobile`, `desktop` or `tablet`.
The first page of the visit sets its device, even if step one comes later.
For `consented_visitors`, the visit containing step one qualifies the sequence.
A linked return can finish it on another device. Excluded requests have only
site-wide reason counts. Imported activity with unknown coverage cannot be
assigned to a visit. Neither can establish device-specific abandonment.

### Compare landing pages for one campaign and device

Start with `entry_page` to find the paths where visits began. Then hold the
campaign, device and checkout steps fixed. This example uses a UTC site with
a `signup` page goal at `/thanks` and the site ID from `vane.sites.list`.

```js
const query = args => call("vane.stats.query", {
  site_id, from: "2026-03-02", to: "2026-03-04", ...args
})
const audience = ["utm_campaign:is:winter", "device:is:mobile"]
const entries = await query({ dimension: "entry_page", metrics: ["visits"], filters: audience })
const steps = ["/checkout", "/review", "goal:signup"]
for (const path of ["/guide", "/offer"]) {
  const filters = [...audience, `entry:is:${path}`]
  const flow = await query({ dimension: "funnel", steps, filters })
  const goal = await query({ goal: "signup", unit: "visits", filters })
}
```

In the synthetic flow the native report and agent agree on visit counts.
Both goal reads have `status: "complete"`.

| First page | Checkout | Review | Ordered signup | Lost before review | All signup visits / visits |
| --- | ---: | ---: | ---: | ---: | ---: |
| `/guide` | 3 | 1 | 1 | 2/3 (67%) | 1/3 |
| `/offer` | 2 | 2 | 2 | 0/2 (0%) | 3/3 |

One `/guide` visit passed through `/offer` and repeated checkout and signup.
It counts once under `/guide`. One `/offer` visit signed up without checkout.
A consented visitor started checkout from `/guide` and finished on a direct
return. The `consented_visitors` series for `/guide` is 1 → 1 → 1. The signup
belongs to the return visit for goal counts.

Use `entry:is` or `entry:is_not` with an exact public path as stored after
redaction and rewrites, such as `/orders/:id`. Use up to 200 characters with
ASCII letters, digits, slashes, dots, hyphens, underscores and colons.
Omit hosts, queries, fragments, wildcards and personal details. Funnel filters
match the first page of the visit containing step one. Goal filters match the
first page of each visit for both the numerator and denominator. Goal reads
also take `page:is` or `page:is_not`, which looks at every page of the visit.
Funnels use site dates and goals use UTC dates, both excluding `to`. Add
`dates: "site"` to a goal read to set it beside a funnel for the same days.

### Follow a campaign through a return visit

Use the same scoped `vane.stats.query` tool. All end dates are exclusive.
Replace the example dates and labels with public campaign labels for this site.
Never put customer details, credentials or tracking IDs in the arguments.

```js
const q = args => call("vane.stats.query", {
  site_id, from: "2026-12-12", to: "2026-12-14", ...args
})
const filters = ["source:is:newsletter", "utm_campaign:is:winter"]
await q({ dimension: "source", filters })
await q({ goal: "signup", filters })
await q({ goal: "signup", dimension: "utm_campaign" })
await q({ goal: "signup", filters: ["source:is:direct"], unit: "visits" })
await q({ dimension: "funnel", filters,
  steps: ["/offer", "/pricing", "/start", "goal:signup"] })
await q({ goal: "signup", dimension: "consentedAttribution",
  from: "2026-12-13", attribution_window: "retained" })
```

**Which visits converted?** Goal filters apply to both the numerator and
denominator. Goal breakdowns support `entry_page`, `source`, `utm_campaign`,
`utm_source` and `utm_medium`. Filter by `source`, a UTM field, `device`, `entry`
or `page`. Combine exact `is` and `is_not` filters with AND. A breakdown includes zero-conversion groups and uses null
for an absent tag. Direct traffic can include an untagged return. A direct
completion can therefore coexist with zero completions on winter visits.

**Which steps happened in order?** Funnels use site dates like ordinary
statistics. Supply two to eight steps to read both visits and explicitly
consented visitors, or omit steps to read the saved funnels. Filters select the
visit containing the first step. Subsequent steps can happen on a direct return
in the consented series. Each series counts an entrant once per step. The
visit timeout in force on each local day and local midnight end ordinary
visits. Moving the start date past the arrival removes the earlier steps.
Funnel counts reflect recorded steps and the goal rules at collection.
Use the separate UTC goal read for rule revision and coverage.

**Which earlier sources get credit?** The attribution read selects the same
UTC goal window and converting visits as the goal query. It looks back through
retained, explicitly linked pages of this site up to each converting visit's
entry, including earlier dates. Its only supported window is `retained`.
The current grant lifetime limits linkage. The available history may be shorter.
Deletion, expiry and withdrawal can cut the available history short.
Each eligible visit earns one credit per model, even with several events.
First touch uses the earliest page. Last non-direct uses the latest non-direct
page or direct if absent. These rows show the recorded source and tags.
Do not sum the models. Check `enabled` and `unattributed_visits` before
reporting them. A cookie-free completion still counts on its own visit.
These aggregates establish neither personal identity nor causal lift.

### Read visits as company numbers

The company's number tools and the owner's Today view can show visits
without a separate Vane call. With `MAIL_PROVIDER=rer`, Vane reports each
site's nonempty hours to Run Edit Run Business over the existing managed
relay. Each visit counts once, in the hour of its first page load. Vane waits
five minutes after the hour ends.

A new report contains only `type` (`site.qualified_visit`), `count`,
`idempotency_key` (`visits-<site>-<YYYYMMDDHH>`) and `source_day` (`YYYY-MM-DD`).
The key and day both use the UTC visit hour, even when the site uses another
time zone. For sources, pages and goals, read Vane itself.

Business counts a delayed report on its source day and keeps the actual
receipt time. For example, two visits in the 22:00 UTC hour and one in
the 23:00 hour count as three on that day. A visit at 00:00 UTC counts on
the next day, even if all three reports arrive together. Vane never replays
reported hours to add dates. Undated reports already queued keep their
original bodies and receipt-day accounting.

A pause, rate limit or lost acknowledgement leaves the saved key and body
intact for retry. Business returns 201 on first receipt and 200 for an exact
duplicate. Changing a report under a used key causes a conflict.

**Before downgrading**, keep the date-aware relay available and let scheduled
delivery drain pending dated reports. Stop scheduled runs and check the
remaining count in the installation's database.

```sql
SELECT COUNT(*) FROM vane_number_events
WHERE state = 'pending' AND json_type(body, '$.source_day') IS NOT NULL;
```

If the count is nonzero, hold scheduled delivery through the downgrade until
the same installation can send to a relay that accepts dates. Preserve the
database, including `vane_number_events` and the `vane_number_hours` cursors.
Never strip dates, reserialize bodies, replace keys or reset cursors.

### Carry a visit's source to the join

Vane cannot tie a visit to a later payment: it holds no identifiers and a visit
ends at midnight. To learn which source led to a paid join, mark the site's join
links (a checkout, a billing seed's payment link, the product's signup page) with
`data-vane-join`:

```html
<a data-vane-join href="https://billing.example/pay-links/team">Start your team</a>
```

After Vane counts a page load, the script writes the visit's source onto those
links as `utm_source`, `utm_medium` and `utm_campaign`: the values of the visit's
first page load, with the source named as the `source` breakdown names it
(`direct` when there was none). Every visitor from that source gets the same label, so the link carries no
identifier. A link that already names its own `utm_source` keeps it. Nothing is
written when Vane did not count the visit (no consent, Do Not Track, Global
Privacy Control, sampled out, excluded), and a consent withdrawal on the page
restores the original links. A visit on another day writes that day's source.

The signup or billing seed reads the `utm_*` values back at signup and counts
joins and first paid starts by that label (Nectar: `nectar.billing.summary`
with `paid_starts` or `paid_conversion`, `bySource`). Read visits by source here
with `vane.stats.query` (`dimension: "source"`) over the same dates to put
the two side by side.

When the installation is set up through Run Edit Run's Business, the Business
signs its policy and team with the installation's owner-claim key ring; team
members bind to existing Vane people and the Business can stop or pause every
agent at once. Without a Business, the owner sets the policy on `/agents`.
