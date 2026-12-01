# Local agent work

The owner can request reviewable local work through the authenticated Vane HTTP API. These routes require the current native owner session and same-origin POST requests. They add no outbound grant and make no provider claim. The existing instrumentation GitHub connection remains limited to its approved exact script diff.

- `POST /api/vane/agent/draft` accepts `siteId`, evidence dates `from` and `to`, `title`, `effect`, `guardrail`, `measurement` and `target`. Each text field is plain text of at most 280 characters. Destinations are github, pane, webflow, mango and ads; all are draft-only. The draft records the expected effect, guardrail and measurement plan.
- `POST /api/vane/agent/ship` refuses every draft destination. A person's approval does not invent a grant. Pane edits, general copy PRs, redirects, campaign writes and budget writes remain unavailable.
- `GET /api/vane/agent/work?siteId=...&id=...` reads saved local work. Omit `id` for the newest 100 records. Links stay within the installation and require the owner session.
- `POST /api/vane/agent/brief` accepts `siteId` and optional end-exclusive `to`. It analyzes seven ended local days of native observations, excluding imported history. The existing cron also produces the latest ended Monday-to-Monday week in each site time zone. Repeated production reuses the saved week. Settings shows the supported figures, source links, local drafts and dismiss controls. It returns up to five supported opportunities, with figures, report links and linked change drafts. With fewer than three supported opportunities it reports the evidence shortfall explicitly. Entry and exit opportunities require at least five entries and exits at least half the entries; a general campaign review requires at least five visits and conversion above the site's native visit rate; loading opportunities require five measured loads, p75 LCP above 2,500 ms and conversion below the visit-weighted conversion rate of other pages with five visits, five measured loads and p75 LCP at or below 2,500 ms; a funnel opportunity requires five entrants and fewer than half reaching the next step. These are review heuristics, not proof of causal lift. Search opportunities require finalized Search Console figures with at least 100 impressions and average position from 4 to 20 inclusive. One candidate per supported type is preferred before filling the five places.
- `POST /api/vane/agent/dismiss` accepts `siteId` and `type`: entry-exit, campaign, slow-page, funnel or search. The type is omitted from later briefs and from re-requesting the same brief. Saved brief reads and Settings also hide the dismissed type immediately and recalculate the evidence shortfall from the remaining opportunities. The stored historical evidence and linked drafts are preserved.
- `POST /api/vane/agent/measure` accepts `siteId`, `fixId`, `from`, `to`, `comparedFrom`, `comparedTo`, and optional `experiment` and `variant`. The owner can also choose **Compare conversion rates** in Settings under a verified fix. Enter two ended, non-overlapping windows of equal length (up to 31 whole local days) that start on the same weekday. For a before-and-after comparison, end the baseline by the fix's approval and start the second window after verification. The comparison uses native visitors who reached any tracked goal, reports the change in percentage points with a 95% Newcombe score interval, shows bounce rate in both periods and requires 20 visitors per window for a verdict. An explicit experiment and variant use the ordinary experiment report's control, interval and sample checks. An observed consent rate change, missing or capped coverage counts, settings or definition changes across the comparison, or deleted history can make the verdict inconclusive even when the observed lift and interval are positive. A visit definition changed between the two windows also makes the bounce rates incomparable. On unsampled sites that require consent everywhere and have a historically enabled declined counter, the consent rate is accepted native page loads divided by accepted plus counted declined loads. Blockers are outside that denominator.
- `POST /api/vane/agent/pursue` accepts `siteId`, `itemId` and the same evidence windows as the movement investigation. It investigates first, saves the hypotheses and unknowns, and comments an evidence link on the unresolved follow-up. It sends no new message and never automatically closes the item. Existing owner-configured follow-up reminders continue normally. A person resolves through the existing follow-up form. Developer contact, verified recovery and automatic closure with intact coverage remain unbuilt.

For a named campaign entering through the Email channel, the brief compares its converting visits per visit with the whole site's native visit rate for the same week. A qualifying email campaign can produce a resend draft with any positive visit count. Settings shows the figures, the next Thursday at 9:00 a.m. in the site's time zone and instructions to select recipients with no recorded open in the owner's email tool. The owner's subscribed weekly report links to that saved brief in Settings. Vane prepares the draft locally and the owner handles any send in their email tool.

Saved drafts contain owner-authored text; avoid entering personal details. Briefs, measurements and pursuits contain derived aggregate evidence and existing record references. These records do not create per-visitor histories. Whole-installation archives include them. History erasure removes them; retention removes work whose evidence begins before the retained window. Dismissals persist as owner preferences until site deletion. Per-site transfers exclude this work. Derived writes check the original settings version and deletion journal before committing, so an in-flight result cannot recreate erased evidence.

AGENT-003 through AGENT-005 remain partial. AGENT-006 was judged done for owner-only local drafts. Future shipping requires active owner authority, explicit grant scope, revocation, approved material copy and spend, custody and evidence controls.

## Company agents

A company's own agent connects to Vane through one door at `/mcp` (MCP
2026-07-28, 2025-11-25 and 2025-06-18). It acts for one person in Vane, its
sponsor, and sees only the sites that person may open (`TEAM-001`). People
manage it on the **Agents** page at `/agents`: company policy, Pause, the audit
of every call and revoking an agent.

| Tool | What it does | Class | Clauses |
| --- | --- | --- | --- |
| `vane.sites.list` | The sites the sponsor may open: id, name, origin, time zone and whether the first event has arrived | standard | TEAM-001, API-004 |
| `vane.stats.query` | Totals and an optional breakdown for one site and range, exactly as the dashboard and the Stats API answer | standard | API-001, API-004 |

Both tools only read. A deactivated sponsor is refused. When the installation
requires single sign-on, no agent is admitted (an agent has no identity-provider
sign-in); when it requires a second step, the sponsor must have enrolled one.
Page paths, referrers and event names come back as untrusted data. Plain-English
questions (`AGENT-007`) stay on the dashboard and the key-authenticated
`/api/v1/mcp`, because the door's audit would keep the question text that Vane
promises not to store.

When the installation is set up through Run Edit Run's Business, the Business
signs its policy and team with the installation's owner-claim key ring; team
members bind to existing Vane people and the Business can stop or pause every
agent at once. Without a Business, the owner sets the policy on `/agents`.
