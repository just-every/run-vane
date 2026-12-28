# Investigate why numbers moved

Already have aggregate goal counts? [Compare conversion rates offline](#compare-conversion-rates-offline)
to separate changes within groups from changes in the mix of visits.
For a shop deciding which campaign to keep, [compare the same visits for two goals](#compare-campaigns-for-a-paid-start).

Open **Coverage** in a site's report and use **Investigate why numbers moved**. Only the owner can run or read an investigation. Choose two non-overlapping windows of equal length, from 1 to 31 ended local days. Today is incomplete and is refused. Investigations use stored native observations, finalized search data and explicitly connected daily sender aggregates, and make no model or provider request. Imported history is excluded from native-arrival hypotheses because its collection and consent coverage are unknown; ordinary reports still show that source-labelled history. Evidence links and the returned report use the existing imported-history-off choice. No figure, annotation or visitor field leaves this installation.

The result separates tracking coverage, channel mix, page behavior and external events. Every supported hypothesis names its evidence, the current and compared numerator and denominator, qualitative confidence, limitations and the observation that would weaken or disprove it. Unknown prior figures display as **unknown**, never zero. All dated annotations in the investigated window are included. US observed federal holidays are calendar context; they do not establish seasonality for this site's audience.

Ranking is deterministic evidence ordering, not a causal model or a probability. Direct in-window instrumentation observations score 100, corroborating reported checkout-error/completion-rate changes 98, consent/refusal coverage changes 95, finalized query ranking/click changes 85, native loss with steady reported order rates 80, launch posts with matching traffic increases 65, tracked funnel completion changes 60, reported availability failures 50, source and named-campaign contributions 35, slow measured LCP 20 and dated incident/campaign overlap 10. A score is not shown as a confidence percentage. Evidence can support several competing hypotheses. Correlation never proves causality.

A Google query candidate requires finalized dates in both windows, fewer clicks and an impression-weighted position more than two places worse. Google uses Pacific dates and source-limited query rows; native reports use the site's zone. Funnel candidates compare reached-final / entered visits and need a drop greater than 15 percentage points. Slow LCP is a current p75 above 2500 ms over measured page loads, with its prior value explicitly unknown. A collection-refusal candidate needs at least 10 refusals and more than twice the comparison count; these are server refusals, not browser execution errors. A consent candidate requires unsampled required-consent collection and the enabled declined counter, with accepted / (accepted + declined) less than half the compared share. A consent comparison also requires preserved, approved configuration already active at the earlier window’s start and retaining that regime through both windows; current settings do not prove historical settings. Denominator units are shown as context alongside each value, so an average position is never displayed as a fraction of impressions.

## Compare campaigns for a paid start

First agree what records a start. In this fictional shop `signup` matches
`/signup` and `paid` matches `/paid`. A page load alone cannot confirm a
payment. With [read access](agents.md#from-a-new-site-to-a-first-decision),
check the site ID and read two ended weeks on the site's clock (UTC here).

```js
const query = { site_id, dates: "site", from: "2026-10-12", to: "2026-10-19",
  compare: "previous", dimension: "utm_campaign", unit: "visits" }
const signup = await call("vane.stats.query", { ...query, goal: "signup" })
const paid = await call("vane.stats.query", { ...query, goal: "paid" })
```

Keep each answer in its own one-element JSON array. Run the [offline
comparison](#compare-conversion-rates-offline) on each. Preserve the original
and record why you changed the goal. An exact `goal:is:paid` filter keeps
only visits with a match. It loses the other visits needed for the rate.
To check just Birch, repeat the paid read with `filters: ["utm_campaign:is:birch"]`.

| Entry campaign | Signup, Oct 5–11 → Oct 12–18 | Paid, same weeks |
| --- | --- | --- |
| amber | 3/4 → 4/5 | 1/4 → 0/5 |
| birch | 1/3 → 1/4 | 2/3 → 3/4 |
| No campaign tag | 0/1 → 0/2 | 1/1 → 1/2 |
| All visits | 4/8 → 5/11 | 4/8 → 4/11 |

Amber led on signup. Birch led on recorded paid starts in both weeks.
Keep Birch under observation for that goal. There is too little evidence
to drop Amber or commit spend. Vane's `too_few_visits` reason applies to
the two weeks. There is no head-to-head test of the campaigns. The figures
cannot establish causal lift, revenue or a count of distinct people.

In **Report → More options → Conversion goal**, choose `paid` and update
the report. Open **Sources → Campaign comparison** and download the CSV.
Each visit counts under its first page. Later tags do not move it and
repeat matches count once. **Campaigns** counts page loads by their own
tags. Two later tags give Amber and Birch six and five page loads in week
two, even though only five and four visits started with their tags.
**UTM campaigns** lists named entries in the selected period and its
`previous` column counts visitors. Use **Campaign comparison** for both
visit bases, including campaigns seen in only one week and the blank
campaign (`value: null`). A removed or missing tag gives no campaign credit.
The stored value `none` also falls in that group.

Check the site, goal, revisions, time zone, effective filters and both
exclusive ends in the file. [Check the visit evidence](#check-the-comparison-dates)
in both periods. Sum the rows once and compare with the repeated
`totalConversions`, `totalVisits` and their `previous` counterparts and with
the agent's numerator and denominator. The CSV gives rates in percent.
Zero in five is 0%. Zero visits gives a blank rate. An inactive goal leaves
conversions blank too. Check both outcomes' status, reasons, rules and
counted dates before deciding. A report counts matches as recorded. An
agent goal read uses the last overlapping revision in each window. If the
rule changed, choose whole periods under one revision.

Before choosing which promotion to repeat, [check each exact campaign](#check-each-exact-campaign)
and [reconcile recorded money](checkout-webhook.md#when-retention-cuts-off-refunds).

For a local replay after building, run `node --test tests/campaign-comparison.test.mjs`
with Chromium installed. To check reversal, set `VANE_64_DIST` to a separate
copy of the built `dist` from `0be6896cc3f9a1a6f68cb50c0697036cc5ba414b`.
The test switches builds on the same disposable store and checks the
hand-counted visits again after restart and reversal.

### Check each exact campaign

Match the site, time zone, goal revision, filters and both exclusive end dates.
Use `dates: "site"`, `unit: "visits"` and `dimension: "utm_campaign"` on the
agent's goal read. Compare each row with **Sources → Campaign comparison**.
Keep case, punctuation and the untagged row. Equal totals can hide opposite
answers.

In a fictional New York shop, a visitor opens a page at 23:58 on October 25
and reserves at 00:02 on October 26. The event names that same page. It
counts in the visit on October 25. The same sequence a week earlier belongs
to October 18, outside the week starting October 19. For October 19–25, 2026,
the shop records `tin` 1/2 and `Tin` 0/1. The total of 1/3 alone cannot tell
you which campaign earned the reservation. A late event can change a closed
week. Read both sides again at the same time.

**Join the two downloads by `campaignIdentity`.** Match the same site, dates,
goal revision, segment and effective filters first. Read the last column as
case-sensitive text in both **Campaign comparison** and **UTM campaigns**.
It matches the full heading of each named row even when the ranking changes.
Keep the original columns in place. The spreadsheet protection can make
`campaign` and `label` look identical for different tags.

| Original tag in the link | Old column in either file | Heading and `campaignIdentity` |
| --- | --- | --- |
| `+Tin` | `'+Tin` | `[Plus] +Tin` |
| `'+Tin` | `'+Tin` | `[Apostrophe] '+Tin` |

Names starting with a letter or number keep their text. Other leading
symbols get `[Tag]`, including a literal opening bracket. The comparison
leaves the identity blank for untagged visits. Keep that row and campaigns
seen only in the earlier period even though **UTM campaigns** omits them.
Its `previous` counts visitors. Use `previousVisits` in the comparison for visits.

Follow each name's link. Check the JSON in `filters` for `utm_campaign:is:+Tin`
or `utm_campaign:is:'+Tin`. Use the original tag for the agent's filter and
breakdown. The bracketed prefix belongs only to the heading and the file.
Never join by position or remove an apostrophe to guess a tag. Download
old files again from the same report. If the mapping or the retained dates
are uncertain, leave the ranking open. A tag alone cannot prove which
creative a visitor saw.

For a running comparison, check `previousThrough` in the file. At local noon
a visit that first reaches the goal page at 12:05 on the matching day
cannot yet pass a positive goal or page filter. At 12:05 it can. An exclusion
works the other way round. Use ended weeks to decide, especially for custom
event or property filters. For a rate, select the goal and leave the
nonconverting visits in the denominator. Check `entry_page` for paths that
only had visits in the earlier period. Sum visits, keeping a zero on the
other side and leaving the rate blank where there were no visits.

**Leave an open day out of a ranking.** On sites ahead of UTC, a goal read
with `window_open` can miss today's visits while UTC is still on yesterday's
date. In Auckland at 12:01 on March 4, 2026, the agent read 0/0 for a
checkout page that the report showed as 1/1. At 13:01 both showed 1/1.
Use the same ended days, then check each row again. A checkout page goal
does not establish that the order was paid.

Open the linked coverage notes even if a growth suggestion or CSV looks
unchanged. A corrected outage can leave both unchanged. In one example,
two missing confirmation loads turn 4/5 into 2/5, behind 3/6. Check the
receiving system and withhold the comparison if tracking is uncertain.
These small counts alone cannot justify a change in spend.

### Check the comparison dates

Acorn Books is a second fictional shop. It set up `signup` before September
21 but recorded its first page load on October 2. Check the visits first.
Use the shop's own site ID and the same UTC site dates on all three reads.
Here `getStats` returns the successful JSON response from the installation
using a site-scoped Stats key. Keep that key separate from the agent's access.

```js
const visits = { site_id, dimension: "utm_campaign", metrics: ["visits"],
  from: "2026-10-12", to: "2026-10-19", imported: "off", compare: "custom" }
const first = { ...visits, compare_from: "2026-09-21", compare_to: "2026-09-28" }
const corrected = { ...visits, compare_from: "2026-10-05", compare_to: "2026-10-12" }
for (const args of [first, corrected]) {
  const path = "/api/v1/stats?" + new URLSearchParams({ ...args, metrics: "visits" })
  const api = await getStats(path)
  const agent = await call("vane.stats.query", args)
  for (const result of [api, agent]) {
    if (result.visit_evidence !== "observed" || !result.compare?.requested ||
        result.compare.visit_evidence !== "observed") continue
    const counts = result.breakdown.map(row => row.previousMetrics.visits)
    counts.push(result.compare.untagged.visits)
    if (!counts.every(Number.isSafeInteger) ||
        counts.reduce((sum, n) => sum + n, 0) !== result.previous.visits)
      throw Error("Check the earlier visits")
  }
}
```

In **Campaign comparison**, select `signup` and use those comparison dates.
Download a new CSV after correcting them. Both campaign CSVs include
`visitEvidence` and `previousVisitEvidence` for the two windows. Check them
like [the Stats evidence fields](agents.md#check-an-earlier-campaign-window).

| Compared week | Compared evidence | Earlier visits / untagged on Stats API | Same counts on agent |
| --- | --- | --- | --- |
| Sep 21–27 | `no_visits` | 0 / 0 | null / null (`no_source`) |
| Oct 5–11 | `observed` | 3 / 0 | 3 / 0 |

September gives no baseline. The report shows dashes and withholds change.
October 5–11 had one visit each for `fir`, `pine` and `ash`. All three were tagged.
Only `fir` reached signup, twice in one visit. October 12–18 had two `fir` visits,
one `mist` and one untagged. The `mist` and untagged visits reached signup.
Keep `pine` and `ash` in the earlier sum. For `fir`, 0 signups in 2 visits
gives an observed rate of 0%. There are too few visits to choose a winner.

On v0.1.65 the API and CSV have the same numbers without the evidence fields.
After a rollback or when reading old exports, withhold comparisons based on
ambiguous zeros. Rerun both windows after returning to the updated build.
To replay on one disposable store, set `VANE_65_DIST` to a separate copy of
the built `dist` from `f9acbd787e5329da140044d525e0412bf80c63ea` and run
`node --test --test-name-pattern="unobserved week" tests/campaign-comparison.test.mjs`
on the built candidate.

## Compare conversion rates offline

Did signup improve for the same sources, or did a different share of visits
come from each source? Divide visits that reached the goal by all visits in
that group. Count each visit once even if it converted twice. A person can
make several visits. The dashboard's visitor rate, pageview movers and counts
of goal events answer different questions.

From the checkout root with Node 22.20.0, run the
[invented two-site example](../tests/fixtures/conversion-mix.json). The analysis reads
JSON on standard input and writes text to standard output. It needs no server.

```sh
node src/vane/movement/mix.ts < tests/fixtures/conversion-mix.json
```

For the two weeks starting September 7 and 14, 2026, Meadow's Direct rate rose
from 8/10 to 2/2 and Referral rose from 1/5 to 6/20. Yet Direct fell from
two thirds of visits to 2/22. The shift toward the lower-rate group outweighed
both improvements. Vale gained a new source, Display, with one signup in two
visits. Its old rate is unknown.

| Scope | Converting visits / visits | Change (pp) | Within | Mix | New/lost | Rounding |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Meadow | 9/15 → 8/22 | −23.64 | +13.79 | −37.42 | 0.00 | −0.01 |
| Vale | 3/10 → 6/14 | +12.86 | +10.83 | −5.12 | +7.14 | +0.01 |
| All sites | 12/25 → 14/36 | −9.11 | +12.61 | −24.50 | +2.78 | 0.00 |

### Check the arithmetic

All changes run from the compared window to the current one. The rate change
is in **percentage points** (pp). Relative change divides that difference by
the old rate and needs a positive old rate. For each group with visits in
both windows, calculate its share of all visits in that window.

- **Within** multiplies the change in the group's rate by its average visit
  share across the two windows. For Meadow Direct this gives
  `100 × (1 − 8/10) × (10/15 + 2/22) / 2 = +7.58 pp`.
- **Mix** multiplies the change in share by the group's average rate. For
  Meadow Direct this gives `100 × (2/22 − 10/15) × (8/10 + 1) / 2 = −51.82 pp`.
- **New/lost** keeps one-sided groups separate. Add their converting visits
  divided by all current visits for arrivals, subtract the corresponding
  compared share for departures. Display contributes `100 × 1/14` points at Vale
  and `100 × 1/36` across both sites. Check how many visits have a group
  in both windows. Even a new source with no conversions can change the
  other groups' shares and therefore the mix.
- For **net**, divide the group's converting visits by all visits in each
  window, then subtract the earlier fraction from the later one and multiply
  by 100. Meadow Direct's own rate rose by 20 points while its contribution
  to the site rate fell by 44.24 points. Groups are ordered by absolute net contribution.
  Exact fractions are rounded once per displayed figure to
  two decimals, halves away from zero. **Rounding** reconciles the displayed
  components to the displayed overall change. Rounded rows can also differ
  from their total.

**All sites** recomputes the rate from counts summed per site. Each site and
group pair stays distinct, even for identical labels. Mix therefore includes
shifts between sites. No one is linked across sites.

### Check the input before deciding

Use one local copy of a [goal comparison](agents.md#from-a-new-site-to-a-first-decision)
per site in a JSON array. The example shows the aggregate fields used from
the current outcome and `comparison.previous`. The saved `comparison.verdict`,
`comparison.reasons` and `comparison.cautions` are optional. Preserve them
when present. This calculation uses counts and never generates a statistical
verdict.

Check that the goal means the same thing across sites. Use one breakdown
where each visit belongs to just one group, such as `source`, `utm_campaign`
or `entry_page`. Use `definition.unit` of `visits`. Keep zero-conversion rows
and the `null` group for missing tags. The `by_source` list and historical
pageview citations lack the visit denominators needed here.

Use complete outcomes over two ended, non-overlapping windows of 1 to 31
whole days with equal length and matching weekdays. End dates are exclusive.
Keep the original filters, goal revision, timestamps and date basis.
`as_of` records when the counts were read. Use Vane's UTC timestamps
with milliseconds, as in the fixture. For
`dates: "site"` each site's local `from_day` and `to_day` must agree with
its window instants. Compare the same calendar dates across sites.

Check each breakdown against the site's separately recorded numerator and
denominator before treating an absent group as having no visits. If you only
have the rows, summing them cannot reveal an omitted group. Treat such a
reconstruction as provisional.

Zero conversions in five visits gives 0%. Zero visits gives no rate. A
missing denominator, partial read or conflicting totals withhold the
affected comparison and the combined one. Check the named site and window.
If no groups continue, the overall rates can still be compared but the split
is indeterminate.

### Reopen after a correction

Keep the original input, output and checkout revision together. Try a local
correction in a separate folder. Meadow Referral had **one** converting
visit in the second week. The revised site total is three.

```sh
work=$(mktemp -d "$HOME/vane-mix.XXXXXX")
git rev-parse HEAD > "$work/revision.txt"
echo 'Meadow Referral in week two was recounted as 1/20.' > "$work/correction.txt"
cp tests/fixtures/conversion-mix.json "$work/original.json"
node src/vane/movement/mix.ts < "$work/original.json" > "$work/original.txt"
node --input-type=module - "$work/original.json" > "$work/revised.json" <<'NODE'
import { readFileSync } from 'node:fs'
const sites = JSON.parse(readFileSync(process.argv[2], 'utf8'))
const meadow = sites.find(s => s.site_id === 'Meadow')
meadow.breakdown.find(r => r.value === 'Referral').numerator = 1
meadow.numerator = 3
meadow.as_of = '2026-09-23T15:00:00.000Z'
console.log(JSON.stringify(sites, null, 2))
NODE
node src/vane/movement/mix.ts < "$work/revised.json" | tee "$work/revised.txt"
node src/vane/movement/mix.ts < "$work/original.json" | cmp - "$work/original.txt"
echo "Keep both versions in $work"
```

Meadow now falls to 3/22. Its within-group contribution turns negative
(−1.74 pp). Vale stays unchanged. All sites fall to 9/36, down 23 points,
with **+3.17 pp within**, **−28.94 pp mix**, **+2.78 pp new/lost** and
**−0.01 pp rounding**. Give the next reader both versions and the reason for
the correction. Replace a corrected site in the new copy. Duplicate sites
are refused. A saved investigation remains historical. Editing counts locally
does not update a saved verdict or its interval.

This describes the recorded visits. It cannot prove a cause or establish a
performance improvement. Two out of two is especially uncertain. Keep any
inconclusive verdict. Check another comparable pair of weeks and the group
definitions before acting. A shift that vanishes there weakens the case for
a lasting pattern.

## Explain a launch spike

Under **Coverage → Annotations**, choose **Record a launch post**. Enter the site's local publication date, a title and a public HTTPS link. Match either the exact collected source (for example, `news.ycombinator.com` or a source tag) or the exact `utm_campaign` value. Use the collected value before source grouping. Vane drops link query parameters and fragments, keeping the numeric item ID for Hacker News posts.

Investigate a window of ended days containing that date. Vane compares native page loads from launch day through the end of the window with the same number of days at the same offset in the baseline. When both matching traffic and total traffic rise, the report shows the matching counts, total counts and the matching increase as a share of the net increase. That share can exceed 100% if other traffic fell. Multiple posts may count some of the same page loads. Confidence is low because the data covers whole days and other links can share the same source or tag. A rise in unrelated traffic alone leaves the post listed with its counts and without a supported hypothesis. If you add or delete a launch post in the window, run the investigation again to refresh the report.

## Optional incoming aggregate evidence

In Settings, explicitly approve **Incoming aggregate evidence**. The credential is generated once, shown only in that response and stored only as SHA-256. It grants only receipt of this site's anonymous daily aggregates, never native sign-in, Stats API, annotations or changes to any site. Rotate it to revoke the old credential immediately; revoke it to stop receipt. No credential is in an archive or site transfer.

Your sender posts JSON to `POST /api/vane/agent-evidence`, using this credential as a Bearer token. This is an inbound-only flow: Vane never calls the sender or fetches an evidence URL. The fixed fields are:

| Field | Meaning |
| --- | --- |
| `siteId`, `day` | This site and its ended/local date (ISO date; today may be updated, future dates refused) |
| `metric` | `orders`, `checkout-errors` or `uptime-failures` |
| `numerator` | Completed orders, failed checkout requests or failed availability checks |
| `denominator` | Checkout attempts, total checkout requests or completed availability checks |
| `revision` | Positive integer increasing when correcting that metric/date |
| `url` | Optional https evidence link; credentials refused, query/fragment removed and personal path segments redacted |

Counts are whole numbers from 0 through 1,000,000,000 with numerator no larger than denominator. No order, customer, event or visitor ID is accepted. Each metric/day has one current revision: equal repeats do not add counts, conflicting equal revisions are refused and older revisions never replace newer ones. At most 60 changed aggregates are accepted per site/hour. Erased dates and dates outside the site's retention cannot be reintroduced.

The credential authenticates **your sender**, not the provider or truth of its figures. Vane labels these as sender-reported aggregates, not independently verified Stripe, Shopify, CRM, Spool or Uptime evidence. Each compared metric needs every daily aggregate in both windows; missing dates remain unknown rather than zero. An order-completion rate and a checkout-error rate moving in opposite directions corroborate a checkout-failure hypothesis, with those provenance limits stated.

The owner-only native doors are `POST /api/vane/movement` with `siteId`, `from`, `to`, `comparedFrom`, `comparedTo`; `GET /api/vane/movement?siteId=…` for ten recent investigations; `POST /api/vane/movement-evidence/settings` with `siteId`, `enabled` and explicit `confirm: "on"` to enable; and `GET /api/vane/movement-evidence?siteId=…&from=…&to=…` to inspect aggregate source receipts. Native POSTs require a same-origin owner session. These are separate from the inbound sender door.

Investigations and evidence travel in whole-installation archives; credentials and pending authority do not travel in per-site transfers. History erasure removes derived reports and source rows, and retention removes reports overlapping erased current or compared dates. Audit rows keep action/actor/time and record references only.

AGENT-002 remains PARTIAL until real sender integrations exist. The owner-only local investigation and incoming aggregate authority were ct approved as adopted with riders, 22 Oct. CONV-008 independently verified outcome reconciliation, ADS-001 ad-spend reads, numeric Mango sends, measured blockers/browser errors, unpreserved historical consent settings and established seasonality remain unproved. Missing coverage is never ranked as a cause, and these reports never authorize an outbound or destructive action.
