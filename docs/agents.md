# Local agent work

The owner can request reviewable local work through the authenticated Vane HTTP API. These routes require the current native owner session and same-origin POST requests. They add no outbound grant and make no provider claim. The existing instrumentation GitHub connection remains limited to its approved exact script diff.

- `POST /api/vane/agent/draft` accepts `siteId`, evidence dates `from` and `to`, `title`, `effect`, `guardrail`, `measurement` and `target`. Each text field is plain text of at most 280 characters. Destinations are github, pane, webflow, mango and ads; all are draft-only. The draft records the expected effect, guardrail and measurement plan.
- `POST /api/vane/agent/ship` refuses every draft destination. A person's approval does not invent a grant. Pane edits, general copy PRs, redirects, campaign writes and budget writes remain unavailable.
- `GET /api/vane/agent/work?siteId=...&id=...` reads saved local work. Omit `id` for the newest 100 records. Links stay within the installation and require the owner session.
- `POST /api/vane/agent/brief` accepts `siteId` and optional end-exclusive `to`. It analyzes seven ended local days of native observations, excluding imported history. The existing cron also produces the latest ended Monday-to-Monday week in each site time zone. Repeated production reuses the saved week. Settings shows the supported figures, source links, local drafts and dismiss controls. It returns up to five supported opportunities, with figures, report links and linked change drafts. With fewer than three supported opportunities it reports the evidence shortfall explicitly. Entry and exit opportunities require at least five entries and exits at least half the entries; a campaign requires at least five visits and conversion above the site's native visit rate; loading opportunities require five measured loads, p75 LCP above 2,500 ms and conversion below the visit-weighted conversion rate of other pages with five visits, five measured loads and p75 LCP at or below 2,500 ms; a funnel opportunity requires five entrants and fewer than half reaching the next step. These are review heuristics, not proof of causal lift. Search opportunities require finalized Search Console figures with at least 100 impressions and average position from 4 to 20 inclusive. One candidate per supported type is preferred before filling the five places.
- `POST /api/vane/agent/dismiss` accepts `siteId` and `type`: entry-exit, campaign, slow-page, funnel or search. The type is omitted from later briefs and from re-requesting the same brief. Saved brief reads and Settings also hide the dismissed type immediately and recalculate the evidence shortfall from the remaining opportunities. The stored historical evidence and linked drafts are preserved.
- `POST /api/vane/agent/measure` accepts `siteId`, `fixId`, `from`, `to`, `comparedFrom`, `comparedTo`, and optional `experiment` and `variant`. It requires a verified instrumentation fix deployed before the measured window. A local draft cannot stand for a shipped change. Ended windows must be non-overlapping, equal in length, match weekdays and span at most 31 days. Experiment intervals and minimum samples come from the ordinary experiment report. Observed coverage or definition changes withhold a positive verdict. Before-and-after work remains inconclusive; complete historical coverage, approved revert and positive-result acceptance proof remain unbuilt.
- `POST /api/vane/agent/pursue` accepts `siteId`, `itemId` and the same evidence windows as the movement investigation. It saves hypotheses and unknowns and adds an evidence link to the unresolved follow-up for a person to review. Use the follow-up form to record a confirmed outcome, including an expected traffic dip.

### Automatic tracking follow-up

In a site's **Settings**, add a **Tracking health: the site stops sending page loads** alert. Under **Alert follow-up**, choose the teammate responsible for that site's tracking and save the policy. A site analyst, admin or owner can take the assignment. The policy starts off. A sent silent-site alert runs the movement investigation, records native page loads on the alert's baseline days and attaches deploy or release annotations from the last accepted load through the outage day. The annotations establish timing. The assigned teammate gets one follow-up notification through Vane's configured email and browser alert channels. The same policy sends one reminder when an item stays unacknowledged past its business-hours deadline.

After restoring tracking, use the site's **Instrumentation** panel to verify the reviewed repair against the deployed pages and new accepted payloads. Scheduled follow-up checks for a full judged day after that deployment with accepted native loads on every recurring baseline path and no collection errors. Vane compares approved collection settings across the baseline and recovery. Sampled traffic, changed settings beyond the reviewed repair, a later deploy, or incomplete consent or page coverage leave the item open. On sites requiring consent, Vane needs comparable unsampled declined-counter history and a recovery rate at least as high as the outage's pre-outage baseline rate. When the checks pass, Vane records the verification and coverage figures and resolves the item as **Tracking fault fixed**. Owners can review the evidence from the item. A person can resolve the item directly when the available evidence needs judgment.

The scheduled test in `tests/tracking-pursuit.test.mjs` exercises a synthetic deploy and repair through the Worker and captures both follow-up messages in the test outbox. It covers site access, incomplete page coverage, a decline in consent, and an installation archive round trip. Automatic pursuit covers silent-site alerts. Owners can request an investigation for other alert types.

Saved drafts contain owner-authored text; avoid entering personal details. Briefs, measurements and pursuits contain derived aggregate evidence and existing record references. These records do not create per-visitor histories. Whole-installation archives include them. History erasure removes them; retention removes work whose evidence begins before the retained window. Dismissals persist as owner preferences until site deletion. Per-site transfers exclude this work. Derived writes check the original settings version and deletion journal before committing, so an in-flight result cannot recreate erased evidence.

AGENT-003 through AGENT-006 remain partial. Their original acceptance requirements still apply. The weekly scheduler creates local drafts only; its DONE ruling remains with ct under the 23 October riders. Future shipping must carry active owner authority, explicit grant scope, revocation, approved material copy and spend, custody and evidence controls before becoming available.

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
