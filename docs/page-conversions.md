# Which visits converted on this page?

Open the individual site's report. Choose **More options → Conversion goal**,
then **Update report**. A page's conversion rate is **Conversions** divided
by **Visits** on that row. A visit that reaches the
goal twice counts once. One visit can appear on several rows, so adding
rows can overcount. A conversion can occur elsewhere in the visit, even
on another allowed host. The table does not establish cause or order.

- Click an **Entry pages** label for visits that started there. A
  **Top pages** or **Exit pages** label selects visits that included the page
  anywhere. The exit table itself counts only last loads.
- To keep just the converting visits, add **Goal is purchase** in
  **Filters** (substitute the selected goal). **Journeys** shows aggregate
  steps around the first matching load. Choosing a Journey alone leaves
  the dashboard and its CSV audience unchanged. No visitor list is exposed.
- The row matches the exact stored spelling, after collection redaction
  and rewrites. A qualified label requires the hostname and path on the
  same load. A bare path combines matching hosts. A report-wide hostname
  filter removes other hosts' loads before visits are measured.
- In a typed Page or Entry page **is** or **is not** filter, `*` matches
  within a segment and `**` crosses slashes. To quote a star, use
  `literal:/review*` or `literal:press.example.test/review*`. Existing
  unmarked bookmarks and saved patterns still use wildcards. Reopen the
  row and save under a fresh name if an old link was meant literally.
- Saving records the active filter conditions. The return to the report
  keeps its dates, comparison, goal and Journey. Reapplying a segment in
  another report uses that report's settings.

## Limits

Grouped page tables have no individual page links. A report accepts ten
conditions. A filter value must fit 200 characters, including the hostname
and the eight characters of `literal:` when needed. At the limit or with
an overlong value, use the top or entry **Journeys** link to inspect steps.
Vane does not truncate the value or drop the hostname to make a link fit.

For **Journey hostname**, copy the stored URL hostname, including brackets
on IPv6 and the ASCII spelling of internationalized names. Omit the scheme,
port and path. A wildcard or malformed hostname is refused. Only clearing
the field combines hosts for that path. The separate report **Hostname**
control still takes letters, digits, dots and hyphens, plus `*` under
**matches**, up to 253 characters. It cannot express bracketed IPv6 or
underscores. Use the page row to keep a visit across hosts.

Download **Top Pages**, **Entry Pages** or **Exit Pages** under **Notes and
coverage**. Keep the goal name, conditions and comparison dates with the
file. The goal affects the counts but its label is absent from the page
CSV and filename. `previous` is the compared visitor count. A blank rate
means no visits to divide by. The Goals table counts events across goals.
The whole-site ZIP does not honor the report's visit selection. There is
no Journey CSV or roll-up CSV here. Imported history has no visits and
drops out of visit filters.

## Reproduce locally

Use fictional traffic on a built Worker. Set UTC, leave paths unrestricted
and compare May 12, 2026 against May 11. Use the exclusive ends May 13 and
May 12 respectively. Start visits at 09:00 UTC, advance one minute per
load, use distinct readers for separate visits and read at 14:00 UTC.

On `a72069a`, register `https://press.example.test` and
`https://[2001:db8::42]` together. Set `purchase=/paid` and `sample=/try`.
Enter at `/review*` on the press host on May 11. On May 12 use
`/review-print → /paid` on press and `/post` on IPv6 followed by `/try`
on press in a separate visit. Select purchase. Click the earlier-only
`/review*` entry label and download Entry Pages. The old link counted one
visit and one purchase at 100% despite zero current entries. The IPv6
`/post` Journey returned 400. Both failures survived restart. The corrected
link gives zero visits, zero conversions, a blank rate and one earlier
visitor. The IPv6 Journey returns 200 with one visit. Restart and repeat.

The [browser replay](../tests/page-origin.test.mjs) also checks the single-host
case with a saved wildcard and the following independent counts.

| Traffic | Earlier | Current | Expected result |
| --- | --- | --- | --- |
| A | `/article → /joined` | `/index → /article → /end` | Article entries 1 → 0, through visits 1 → 1, qualified Journey 200. Earlier-only exit retained. |
| B | None | `/article → /joined` | Article entries 0 → 1, one converting visit at 100%. |

For a second literal, let **P** be `[2001:db8::42]/guide+print/**` and
**D** be `print_desk.paper.test`. Use the same two goals. The May 11
visit went from P to D/paid. For May 12 select the saved launch campaign,
add source `search.example` and choose purchase. Five visits remain.

| Visit | Loads | Counts for P |
| --- | --- | --- |
| 1 | P → D/paid → D/paid | Entry and through, one conversion |
| 2 | D/start → P → IPv6/try | Through only, sample only |
| 3 | P → P → D/end | Entry and through, no conversion |
| 4 | IPv6/guide+print/red/issue → D/paid | Only the typed wildcard includes this path |
| 5 | IPv6/index → `D/guide+print/**` → D/paid | Same path on a different host |

Two more visits through P and D/paid have a different campaign or source.
One also loads starred labels of 192 and 193 characters to check the link
limit. P has five through visits before those exclusions. With both
conditions, Journeys shows three through visits and two entries. The page
tables and CSVs show four loads and one conversion in those three visits
(33.3%) and one conversion in the two entries (50%). Adding **Goal is
purchase** to the entry selection leaves one visit at 100%.

## Rehearse the way back

Use Node 22.20.0, the pinned package manager and Playwright Chromium.
If PID 1 leaves orphaned processes, run builds and tests under a child
subreaper. From a clean candidate checkout, use a separate detached
worktree for 0.1.63.

```sh
export VANE_63_ROOT="$HOME/vane-63"
export npm_config_ignore_scripts=false
git worktree add --detach "$VANE_63_ROOT" df568ff952bafc54a66a1bd63d1113d5141c9e46
(cd "$VANE_63_ROOT" && corepack pnpm@10.12.4 install --frozen-lockfile && corepack pnpm@10.12.4 run build)
corepack pnpm@10.12.4 install --frozen-lockfile
corepack pnpm@10.12.4 run build
node --test tests/page-origin.test.mjs
```

The test starts on 0.1.63, changes builds on one disposable D1 store,
restarts, returns to 0.1.63 and then reopens the candidate. Each switch
loads that build's server and client together and compares the served
overview and surfaces stylesheets byte for byte with its own assets.

| Saved choice | Candidate | 0.1.63 | Candidate again |
| --- | ---: | ---: | ---: |
| Existing bare `page:is:/article` | 2 | 2 | 2 |
| Existing `entry:is:/review*` pattern | 1 | 1 | 1 |
| New bare `entry:is:literal:/review*` on May 11 | 1 | 0 | 1 |
| New qualified East item with campaign and source | 3 | 0 | 3 |
| New literal IPv6 guide with campaign and source | 3 | 0 | 3 |

**A 200 response on 0.1.63 can silently show zero.** It compares the
qualified or prefixed value against the bare path. Negative filters can
instead include too many visits. The unfiltered Ink site still has five
visitors, six visits, thirteen loads and three goal events on both builds.

Keep a tested pre-change backup and both complete builds. Before reverting,
pause dependent alerts, scheduled reports, shares and exports. Use the
earlier build only for known compatible reads. Leave newer segments intact
and avoid replacing a qualified condition with separate host and page
filters, which can match different loads. Return the matching candidate
server and assets together, reopen the saved selections and verify the
counts before resuming. This rehearsal covers local build reversal on
fictional data. It does not test a hosted cutover or a backup restore.
