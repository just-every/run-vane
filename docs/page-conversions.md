# Check page conversions

Open one site's **Overview**. On a phone, use **Menu** to find **Overview**
and **Coverage**. Under **More options → Conversion goal**, choose a goal
such as `purchase`, then **Update report**.

The **Top pages** card shows **Visitors** beside a rate based on **Visits**.
Choose **View all pages**. In the full table under **Pages**, divide
**Conversions** by **Visits** on the same row to check the **Conversion rate**.

Each converting visit counts once per row. Suppose three visits included
the page. One reached `purchase` twice, one reached only `sample` and one
reached neither. The rate is **1 of 3 (33.3%)** for `purchase` or **2 of 3
(66.7%)** for **Any goal**. Changing the goal keeps all three visits in the
denominator.

The goal can occur before or after the page load, even on another allowed
host. One visit can appear on several rows. Adding rows can double count,
and the rate alone cannot tell you whether the page led to the conversion.

## Follow the page in Journeys

- The **Top pages** table counts every load, including reloads. Select a
  page label for visits that included it anywhere. The **Journeys** link
  opens **Through the page**.
- The **Entry pages** table counts the first load of each visit. Select a
  label for visits that started there. The **Journeys** link opens
  **Entering at the page**.
- The **Exit pages** table counts the last load of each visit. Selecting
  a label keeps visits that included the page anywhere, even if they ended
  elsewhere. Exit rows have no Journeys link.

Choose **Journeys** beside a top or entry row to see aggregate steps around
the first matching load. A reload counts as another step. Switch between
**Through the page** and **Entering at the page**, then choose **Show journeys**.
This changes only Journeys. The dashboard and CSV keep the same visits.
There is no visitor list.

To narrow the report and its downloads, select the **page label**.
To keep only visits that reached `purchase` within that selection, open
**Filter**, choose **Goal** and **is**, enter `purchase` and choose
**Add filter**. With `purchase` selected as the conversion goal, the example
now shows one visit at 100%. Record the original rate before adding the filter.

## Check the CSV

Open **Coverage**. Under **Notes and coverage → Download tables as CSV**,
choose **Top Pages**, **Entry Pages** or **Exit Pages**. Find the same
`path` and compare `visits`, `conversions` and `conversionRate`. The example
above gives `3`, `1` and `33.3` in **Top Pages** before the Goal filter.
The separate **Pages** file counts loads. The **Goal conversions** total,
the **Goals** table and the **Goal Breakdown** CSV count events across
goals, so two purchases in one visit count twice there.

**Keep the goal name separately.** The page CSV and its filename omit the
selected goal. Label downloads for `purchase` and `sample` separately and
keep the site, filters, segment and both date ranges with each. The dates
in the filename use an [exclusive end](getting-started.md#compare-calendar-dates).

In these three page CSVs, `previous` counts **visitors** in the comparison
period. A page that only appeared then can have zero current visits, a dash
for the rate on screen and a blank rate in the CSV. If conversions are also
blank, check whether the site measured goals that period. A blank is
different from a measured zero.

Journeys and roll-ups have no CSV here. The whole-site ZIP ignores the
report's visit filters. Imported history has no visits and drops out of
visit filters. If you return to 0.1.63, [check the download risks](#rehearse-the-way-back)
before sharing a rate.

## Match the path and host

Row links use the exact stored spelling after redaction and rewrites.
For **Page** or **Entry page** with **is** or **is not**, a bare path like
`/article` matches across hosts. A qualified value like `a.paper.test/article`
requires the host and path on the **same load** and keeps the other loads
in the visit. Separate Hostname and Page conditions can match different loads.

In a typed **Page** or **Entry page** comparison with **is** or **is not**,
`*` matches within one path segment and `**` can cross slashes. Row links
always treat stars literally.
Use `literal:/review*` to match the actual star or
`literal:press.example.test/review*` to require that host too. **Page is not**
excludes the whole visit if any load matches. **Entry page is not** checks
only the first load. Old unmarked bookmarks and saved patterns still use
wildcards. If you meant a literal, remove the old pattern and select the row.

For **Journey page**, enter the stored path itself, such as `/guide+print/**`.
Stars are literal here. If **Journey hostname** appears, enter just the
stored hostname, retaining IPv6 brackets as in `[2001:db8::42]` and using
ASCII for internationalized names. Omit the scheme, port and path. Vane
refuses host wildcards and malformed hosts. Clear the field to combine
matching hosts within the current report.

The separate **More options → Hostname** control removes excluded hosts'
loads **before** Vane measures visits. This can remove a purchase on
another host. The control accepts letters, digits, dots and hyphens, plus
`*` under **matches**, up to 253 characters in all. Use the page row for
bracketed IPv6 or underscores.

## Limits

Clear **Group pages** for individual links in the three tables. A report
accepts ten filters including saved conditions. Each value must fit 200
characters, including the hostname and the eight characters of `literal:`
when needed. At the filter limit or with an overlong value, use a top or
entry **Journeys** link to inspect steps. Vane never shortens the value or
drops the hostname to make a filter link fit.

Owners, administrators and analysts can **Save as segment**. Use a fresh
name to avoid replacing a team segment. Saving records the active filters.
The return to the report keeps its dates, comparison, goal and Journey.
Reusing the segment on that site uses the current report settings.
**Apply segment** keeps extra filters. Open the segment name to use just
its saved conditions.

## Reproduce locally

Use fictional traffic on a built Worker. Set UTC, leave paths unrestricted
and compare May 12, 2026 against May 11. Use the exclusive ends May 13 and
May 12 respectively. Start visits at 09:00 UTC, advance one minute per
load, use distinct readers for separate visits and read at 14:00 UTC.

### A star in an earlier entry

Register `https://press.example.test` and `https://[2001:db8::42]` together.
Set `purchase=/paid` and `sample=/try`. Enter at `/review*` on the press host
on May 11. On May 12 use `/review-print → /paid` on press and `/post` on
IPv6 followed by `/try` on press in a separate visit.

Select `purchase`. Click the earlier-only `press.example.test/review*`
entry label and download **Entry Pages**. Expect zero visits, zero
conversions, a blank rate and one earlier visitor. **Remove the entry
filter** before opening Journeys for `[2001:db8::42]/post`. Expect HTTP 200
with one visit. Restart and repeat.

On the earlier build `a72069a` the entry link also matched `/review-print`,
giving one visit and one purchase at 100%. The IPv6 Journey returned 400.
Both failures survived restart.

### The same path on two hosts

The [browser replay](../tests/page-origin.test.mjs) checks a single-host
`/review*` against a saved wildcard. On a separate site with `subscribe=/joined`,
`/article` matches two current visits. Each qualified **Top pages** row
matches just one.

| Host | Earlier | Current | Expected result |
| --- | --- | --- | --- |
| `a.paper.test` | `/article → /joined` | `/index → /article → /end` | Article entries 1 → 0, through visits 1 → 1, qualified Journey 200. Earlier-only exit retained. |
| `b.paper.test` | None | `/article → /joined` | Article entries 0 → 1, one converting visit at 100%. |

### A literal IPv6 page

Let **P** be `[2001:db8::42]/guide+print/**` and **D** be
`print_desk.paper.test`. Use `purchase=/paid` and `sample=/try`. The May 11
visit went from P to D/paid. For May 12 apply the saved **UTM campaign is
launch** segment, add **Source is search.example** and choose `purchase`.
Five visits remain.

| Visit | Loads | Counts for P |
| --- | --- | --- |
| 1 | P → D/paid → D/paid | Entry and through, one conversion |
| 2 | D/start → P → IPv6/try | Through only, sample only |
| 3 | P → P → D/end | Entry and through, no conversion |
| 4 | `[2001:db8::42]/guide+print/red/issue` → D/paid | Nested path, matches the wildcard |
| 5 | IPv6/index → `print_desk.paper.test/guide+print/**` → D/paid | Same literal path on a different host |

Two more visits through P and D/paid have a different campaign or source.
One also loads starred labels of 192 and 193 characters to check the link
limit. P has five through visits before those exclusions. With both
conditions, Journeys shows three through visits and two entries. The page
tables and CSVs show four loads and one conversion in those three visits
(33.3%) and one conversion in the two entries (50%). Adding **Goal is
purchase** to the entry selection leaves one visit at 100%.

Try each **Page is** value separately with just the campaign and source
conditions. The two four-visit results include different visits.

| Filter value | Visit numbers kept |
| --- | --- |
| `literal:[2001:db8::42]/guide+print/**` | 1, 2, 3 |
| `[2001:db8::42]/guide+print/**` | 1, 2, 3, 4 |
| `literal:/guide+print/**` | 1, 2, 3, 5 |

## Rehearse the way back

**A 200 response on 0.1.63 can silently show zero.** The older build
compares a saved qualified or `literal:` value against the bare path.
In the five-visit example, start each check with the campaign, source
and `purchase` selected.

- Reopening the saved exact page P gives zero visits on 0.1.63. Using
  **Page is not** with the same `literal:` value includes all five instead
  of just visits 4 and 5.
- Clicking P afresh on 0.1.63 drops the host and treats the stars as a
  wildcard, selecting all five. Its **Journeys** link returns HTTP 400.
  A bookmarked Journey can combine hosts and show four visits.
- The 0.1.63 **Top Pages** download link drops the selected goal. P shows
  `66.7` for **Any goal** even though the dashboard shows 33.3% for `purchase`.
  Adding a goal label to that file cannot correct the counts.

Keep a [tested pre-change backup](history.md#download-an-archive) and both
complete builds. Before reverting, pause dependent alerts, scheduled reports,
shares and exports. Use 0.1.63 only for known compatible reads. Leave newer
segments intact. Return the candidate server and its matching assets together,
reopen the saved selections and verify the counts before resuming.

### Check saved segments on the same store

Use Node 22.20.0, the pinned package manager and Playwright Chromium.
If PID 1 leaves orphaned processes, run builds and tests under a child
subreaper. From a clean candidate checkout, use a separate detached
worktree for 0.1.63. Choose an unused directory for `VANE_63_ROOT`.

```sh
(
  set -e
  export VANE_63_ROOT="$HOME/vane-63"
  export npm_config_ignore_scripts=false
  git worktree add --detach "$VANE_63_ROOT" \
    df568ff952bafc54a66a1bd63d1113d5141c9e46
  (
    cd "$VANE_63_ROOT"
    corepack pnpm@10.12.4 install --frozen-lockfile
    corepack pnpm@10.12.4 run build
  )
  corepack pnpm@10.12.4 install --frozen-lockfile
  corepack pnpm@10.12.4 run build
  node --test tests/page-origin.test.mjs
  git worktree remove "$VANE_63_ROOT"
)
```

The test starts on 0.1.63, changes builds on one disposable D1 store,
restarts, returns to 0.1.63 and then reopens the candidate. Each switch
loads that build's server and client together and compares the served
overview and surfaces stylesheets byte for byte with its own assets.
After the test passes, the commands remove the disposable 0.1.63 worktree.

| Saved choice | Candidate | 0.1.63 | Candidate again |
| --- | ---: | ---: | ---: |
| Existing bare `page:is:/article` | 2 | 2 | 2 |
| Existing `entry:is:/review*` pattern | 1 | 1 | 1 |
| New bare `entry:is:literal:/review*` on May 11 | 1 | 0 | 1 |
| New `page:is:east.ink.test/item` with campaign and source | 3 | 0 | 3 |
| New literal IPv6 guide with campaign and source | 3 | 0 | 3 |

As a cross-check, the unfiltered Ink site still has five
visitors, six visits, thirteen loads and three goal events on both builds.
This rehearsal covers local build reversal on fictional data. It does
not test a hosted cutover or a backup restore.
