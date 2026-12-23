# Measure a website change

Find the page that loses most, have it changed where the site is published,
and say later whether that helped, made no detectable difference or cannot be
judged yet. Vane needs only `vane:read` for this, plus `vane:goals` to set the
goal. It works with any publishing tool. The agent carries what is needed
between the two. Here `call` returns a successful result's structured content.

## Connect what visitors do to what the business receives

Set one goal as in [From a new site to a first decision](agents.md#from-a-new-site-to-a-first-decision).
Then find out what it counts. A page only a completed inquiry reaches counts
completed inquiries. An event sent as a visitor presses the button counts
**attempts**, including any the site then refuses. Compare the goal once with
the number the website itself accepted for the same UTC dates. If they
differ, keep both and call the first attempts.

## Find the page that loses most

```js
const { breakdown } = await call("vane.stats.query", { site_id, goal: "inquiry",
  unit: "visits", dimension: "entry_page", from: "2026-03-02", to: "2026-03-09" })
```

Each row gives the visits that began on a page (`denominator`) and those that
reached the goal (`numerator`). The page with the most visits that did not is
where a change can matter most. Then use a [funnel](signup-funnels.md) from
that page to see the step where they leave. In the ordinary `entry_page`
breakdown, `conversions` counts every goal together.

## Take the exact time it went live

Use the instant recorded by the publishing system for that exact version.
The time of a request, a save or an approval still pending is not the time it
went live. Keep the instant with its offset. The site-local day can differ
from the UTC day. To [mark the chart](launch-notes.md), use the local day.

## Compare around that instant

```js
const outcome = await call("vane.stats.query", { site_id, goal: "inquiry",
  compare: "change", changed_at: "2026-03-12T05:10:00Z",
  filters: ["page:is:/services"] })
const { verdict, reasons, change, previous } = outcome.comparison
```

`page:is` keeps the visits that loaded the changed page, wherever they began, so
readers who never saw it cannot move the rate. Omit it for a site-wide change.

Vane compares the last whole UTC week before the change with the first whole
week after it: March 5 to 12 against March 13 to 20, both ends excluded. It
leaves out March 12, which saw both versions. `change.judgeable_from` is
when the second window ends. Until then the verdict is `inconclusive` with
`window_open`. Omit `from` and `to`. For a quiet page, set `weeks` from 2 to 8.
Add `dates: "site"` for weeks of the site's local days.

| Verdict | Say |
| --- | --- |
| `higher` or `lower` | The rate rose or fell by more than chance explains. Something else that week may be the cause. |
| `no_detectable_difference` | No effect was found. Quote `interval_95`. A wide one could still hide a real gain, so measure more weeks before calling the change useless. |
| `inconclusive` | It cannot be judged yet. Quote `reasons`. |

If collection or the goal began after the first day of the baseline, the verdict
is withheld as `weekdays_differ`, because that week lacks some weekdays. Compare
later weeks. Read `cautions` too, then call `vane.tracking.diagnose` before
quoting a verdict. A page that lost its tag during either window left visits out
of it, so say so or compare later weeks.

If the goal counts attempts, repeat the read for the whole site with what the
website accepted in each window:

```js
const { comparison } = await call("vane.stats.query", { site_id, goal: "inquiry",
  compare: "change", changed_at: "2026-03-12T05:10:00Z",
  received: { measured: 42, compared: 21 } })
```

`comparison.received` has its own verdict per recorded visit. Vane cannot
check those counts, and says so. Send them without filters and only when the
other system reports complete coverage. That verdict is withheld when Vane
counted visits, or had this goal, for only part of a window, and when the site
samples visits or needs consent, because Vane then counts only some of the
visits behind those outcomes. The two counts and their `difference` remain.
Never send 0 for a count you do not have.

## When the site is built in Pane

[Pane](https://run-pane.com) needs no direct connection. As read in Pane
0.1.28:

- **Tag.** The owner or an admin enters Vane's HTTPS address and the ID from
  `vane.sites.list` under **Site name and description**, then publishes. Do
  not paste the tag. An agent whose Pane lists `pane.site.prepare_measurement`
  can draft the same connection itself. Register the site in Vane with Pane's
  public origin and choose its consent setting first: until then Vane counts
  nothing. Its pages arrive as `/site` and `/site/contact`.
- **Goal.** Read the goal's exact name with `pane.mjs analytics --view goals`
  and save it here as `{ kind: "event", event: "Inquiry", revenue: false }`,
  same spelling and case. Pane sends a form goal once the message is stored,
  not when the form is submitted.
- **Accepted inquiries.** Run `pane.mjs outcomes --from 2026-03-13 --to 2026-03-19`
  and read `totals.inquiries` when `coverage.status` is `recorded`. Pane
  includes the last day and Vane excludes it, so end one day earlier. Inquiries
  are credited to the page with the form unless the link carried a campaign.
- **Live time.** After publishing, `pane.mjs verify` confirms the revision.
  `pane.mjs status` gives its instant in `history` as `lastLive`. A `pending`
  request is not live.

## Undo

These reads change nothing. If a change made things worse, restore the earlier
version in the publishing tool under its own approval, then compare around
that new instant.
