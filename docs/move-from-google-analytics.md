# Move from Google Analytics 4

This guide is for an agent moving a company from Google Analytics 4 (GA4), often installed with Google Tag Manager, and for the owner it works for. History comes across as files, key events become goals, and both products run side by side until the owner is satisfied.

Imported figures stay marked as Google Analytics. They never become Vane visits, and Vane never adds them to its own totals.

## Before you start

Connect with `vane:read vane:history vane:goals vane:annotations` and an owner as sponsor. Only an owner can move history. An agent needs a connection through the company's Business for this: an [owner's own key](agents.md#let-your-own-agent-in) sets goals and chart notes and reads statistics, and it does not import history. Without a Business the owner connects Google Analytics read-only on the site's **History** page and imports from there. Check the site's name, origin and time zone in `vane.sites.list`.

Ask the owner once for all of this:

- What people read in Google Analytics, who outside the company opens it, what it emails by itself, and which tests are running today.
- The property ID, reporting time zone and currency from **Admin → Property details**. A CSV names none of them.
- The files below, and the Tag Manager container from **Admin → Export Container**.
- The currency the shop charges in. A new site reports money in US dollars, and amounts in a currency without an exchange rate stay out of every total. The owner sets **Currency** under **Settings → More settings** before the import. It may differ from the property's currency: imported money keeps Google's.
- How long Vane may keep the history. A new site keeps 90 days. Vane erases nothing by itself, but when the owner chooses **Apply retention**, older imported days go too, so choose a longer period in **Settings** before the import. Every preview says how many rows the current choice would erase. Rows that retention has erased cannot be imported again.

## Export from Google Analytics

Viewer access is enough. Google's pages were read on 2026-12-22. The move was rehearsed with invented companies and files made to those pages, never with a real Google Analytics account. Google publishes no layout for comment lines, totals rows or translated headings in a CSV, so those were assumed. Compare the counts of your first file with Google Analytics before you import the rest, and again before you switch anything off.

| What you need | Where to get it | Limits |
| --- | --- | --- |
| Years of daily totals, channels, campaigns or key events | Google's [Reports Builder add-on for Sheets](https://developers.google.com/analytics/devguides/reporting/data/v1/sheets-addon/usage), with `date` among the dimensions, then download the sheet as CSV | 9 dimensions and 10 metrics per report |
| Recent days without the add-on | [Explore](https://support.google.com/analytics/answer/7579450), with **Date** as the first row dimension, then export CSV | 2 months, or 14 if the property was [set to keep them](https://support.google.com/analytics/answer/7667196) |
| Whole-period totals | [Download on a standard report](https://support.google.com/analytics/answer/9317657) | The tables have no days, so Vane refuses them. Keep the file to check counts |

Make one file per question. These cover most companies:

| File | Dimensions | Metrics |
| --- | --- | --- |
| Daily totals | `date` | `sessions`, `totalUsers`, `activeUsers`, `screenPageViews`, `keyEvents`, `totalRevenue` |
| Channels | `date`, `sessionPrimaryChannelGroup` | `sessions`, `totalUsers`, `keyEvents` |
| Campaigns | `date`, `sessionCampaignName`, `sessionSourceMedium` | `sessions`, `keyEvents` |
| Key events | `date`, `eventName` | `eventCount`, `keyEvents`, and `totalRevenue` where an event has money |

End the last day two days ago, and put the last seven days in a file of their own. Google can still revise them, and a later file with other figures for a held day is refused until you undo the import that holds it. With the newest week apart, that undo takes back one small file. Export that week again a week later and compare.

Signed-in owners can also read a property directly under **History → Connect GA4 read-only**. See [Back up and restore](history.md#connect-google-analytics-4).

## Bring the history in

1. Call `vane.history.preview` with the file's text as `document` and `ga4` holding `property`, `time_zone` and `currency`. Nothing is saved. Files of about 1,000 rows work best: three years of daily totals, or a quarter of a breakdown. Split a longer export by date first. See [When a file is too large](#when-a-file-is-too-large). For a later top-up send only the new days: rows the site already holds are checked one by one, and `held_rows` says which days to send.
2. Compare `reports[].totals` with the same dates in Google Analytics. Read `left_out`: duplicate rows, totals rows, repeated columns and labels that looked personal. If it has `retention`, tell the owner how many rows would be erased and let them choose before you apply. Users of several channels or days are added up in these totals, so they come out higher than Google's own total.
3. If headings are in another language, send `ga4.columns`, such as `{"Sessões": "sessions"}`. Use `"skip"` for a column you do not need. If that leaves several rows with the same date and labels, the file is refused: export it again without that column.
4. Call `vane.history.apply` with the same arguments and the `fingerprint`. Use the first day Vane counts as `cutover` for every file. If company policy holds the start for a person, wait for the decision. Vane drops the file and the call's details once the call has run, is refused or expires.
5. Repeat `vane.history.apply` until it answers `complete: true`. Each time send only `site_id`, `job_id` and `fingerprint`, with a new `idempotency_key`. One call saves up to about 1,000 rows and can take 20 seconds. A longer file saves fewer rows a call: about 600 at 5,000 rows. `apply_calls` in the preview says how many calls to expect.
6. Read the figures back with `vane.history.read` and compare them once more.

Finish every import before you save goals. A settings change stops an unfinished import, and you then have to preview the file again. Nothing already saved is lost or counted twice. If the change makes Vane keep a label it withheld before, or the other way round, the file is refused with `import_labels_changed` until you undo the earlier import.

Sending the same file again adds nothing. `vane.history.undo` removes one import, finished or not, and keeps its journal. The same file can then come back. Undo can take several calls too, so call again while `complete` is false. If two files held the same days, undoing one takes those days from both. The other import then shows `rows_no_longer_held`: preview and apply its file again.

If a call's answer is lost, send the same call with the same `idempotency_key`. You can also read the job's `rows_done` with `vane.history.read` and go on from there. Neither adds a row twice.

Days with no row are unknown. Google leaves out combinations that did not happen, so a key-event file has no row for a day without one. `status`, `days_held` and `measures_missing_on_some_days` say what is missing.

### When a file is too large

These answers all mean that nothing was saved:

| Answer | What was too large |
| --- | --- |
| `import_file_too_large` | More rows than one import can hold: at most about 9,000, and fewer when labels are long |
| `invalid_arguments` for `document` | More than 3,000,000 characters |
| `body_too_large` | A request of more than 8 MB |
| `held_call_too_large` | A start of more than 1.8 MB that a person must approve. Nobody was asked |

Split the file by date into parts of about 1,000 rows and repeat the heading line in each. Keep the same `ga4` details and `cutover`. Preview one part, apply it until `complete` is true, then go on with the next. If company policy holds imports, each part asks for its own approval.

## Carry key events over as goals

In the container export, each `gaawe` tag is a GA4 event and its trigger says when it fires. Skip paused tags: their history stays readable and nothing new arrives.

1. A person who may publish the container adds one Vane event tag beside each Google event tag, with the same trigger and event name. See [Install with Google Tag Manager](google-tag-manager.md#run-beside-google-analytics). Purchases need the two revenue fields.
2. Save each goal with `vane.goals.save` under the same name. Use `revenue: true` and the currency where money is involved.
3. Vane counts a goal from the moment it is saved. Earlier key events stay in the imported history.
4. To answer what a campaign sold, call `vane.stats.query` with `dimension: "utm_campaign"` and read `revenue`. `purchase_value` reads payments your shop confirms and events named `Purchase` exactly, so an event kept as `purchase` is not in it. For the money of a whole period use `dimension: "source"` and add up `revenue`: each visit stands in one source row. Sales in a currency without an exchange rate are in no row. `coverage.revenue_left_out` lists them, each currency by itself. A goal counts only the sales in its own currency.

A price test keeps running where it started. Leave its tags and its reading in the old product until it ends, and note its dates with `vane.annotations.save`. Moving a test halfway would split its counts.

## Read the first weeks fairly

These differences make the first month look like a rise or a fall that never happened:

| Google Analytics | Vane | What you will see |
| --- | --- | --- |
| A [session](https://support.google.com/analytics/answer/9191807) ends after 30 minutes without activity and runs on [past midnight](https://support.google.com/analytics/answer/11986666) | A visit ends after the site's inactivity limit and at local midnight | Slightly more visits than sessions |
| [Total users](https://support.google.com/analytics/answer/12253918) share an ID across days | Without consent, visitors are counted per day | Do not compare a month of users with a month of visitors |
| Days follow the [property's time zone](https://support.google.com/analytics/answer/9304153) | Days follow the site's time zone | Evening or night traffic moves to another day |
| A tag held back by the consent banner misses people who decline | A site set to **Consent not required** counts their page loads without cookies. Vane event tags in Tag Manager still wait for consent | More visits in Vane, often the largest difference, with key events closer together |
| Purchases with a repeated transaction ID [count once](https://support.google.com/analytics/answer/12313109) | Every event sent counts | More purchases in Vane if a thank-you page sends again on reload |

While both run, import Google's daily totals and key events for the shared days, without `cutover`. Then call `vane.history.read` with `side_by_side: true` and up to 31 days. It gives each day, the totals, the causes Vane can measure and the part it cannot explain. On shared days reports show Vane alone.

`revenue` has the money of both, one row per currency. It needs `totalRevenue` or `purchaseRevenue` in the daily totals, and in the key events file for the money of each event. Google turns every amount into the property's currency and takes refunds off. In Vane a sale that a page sent stays in `revenue` when the customer returns it. Only payments your shop confirms carry refunds. Vane shows amounts as the site sent them and never converts them here, so a shop that charges in several currencies has rows that Google adds up into one. `null` means that this side holds no amount in that currency. It is not zero.

If Google Analytics and Plausible both ran on these days, bring one, then preview and apply the files of the other with `prefer_new: true`. Without it, days the first one holds are left out, and a file of only such days is refused. The comparison is then with Google, and `other_product` has the money of Plausible beside Vane's. Nothing adds the two up. On days Vane did not count, reports show the one you brought last.

If a tag was missing for a time, ask the owner to record it under **Settings → Tracking outages**. What Vane missed then is unknown, so the comparison names those days under `tracking_outage` and leaves them out of its totals. Read them in Google Analytics. If somebody learns later when it really began, the owner corrects the entry there and can write a note for the team, such as who found it. Reports and shared links show the times and never the note.

Ask the owner to set a warning for tags that stop arriving, under **Settings → Traffic alerts**: **Pageviews in the last 60 minutes**, **Below**, a fixed threshold of 1, a cool-down of 1 hour, and quiet hours over every hour that is sometimes empty. It works from the first day. It writes once when the hour turns empty, not again while it stays empty. If the visits stop during the quiet hours, it writes an hour after they end. A small site gets false alarms: with about 30 visits a day, a rehearsal had three in a week, each with a reminder two hours later. Such a site does better with the daily report, which shows an empty day the next morning. The same warning also names a hostname that went silent beside a busy one, such as the shop beside the blog.

A tag that was lost for a morning leaves a day that only looks quiet. The report mail, the dashboard and `vane.tracking.diagnose` name such hours: "No page load arrived from shop.example.com on 2026-03-18 from 08:00 to 12:30, when about 12 visitors usually arrive." They mark every change from or to such a day. Vane cannot tell a lost tag from a very quiet morning, so open the page and look. If the tag was missing, record the time under **Tracking outages**. This is what the notes can and cannot see:

- They compare with the same hours on earlier days of the same kind. That takes five earlier working days or four earlier weekend days, so nothing is named in the first week. The first day Vane counted can be only part of a day, and reports say so.
- In trials with invented visitors, an address with about 40 visitors a day had a loss of five hours named nearly every time, and one of three hours in most cases. With 15 visitors a day, the report of that day found a loss of five and a half hours about three times in four. Shorter losses and quieter addresses go unnamed, so a report without such a note does not prove that every tag worked. This was never tried with a real Google Analytics account. A single quiet page is named after two silent days, if it usually sends five page loads a day or more.
- When one visitor made a large part of a day's page loads, the report says so: a test, a monitoring tool or an office behind one address. It does not say who, and Vane cannot tell which. Do not call that day a good one before you know.

**Matching totals can hide a gap.** A visitor who lands on a page without the tag and goes on to the next one is counted there, without the campaign that brought them. A loss on one hostname can also be made up by a good day on another. So compare hostnames, campaigns and landing pages by day every week, not only the totals.

The **Tracking health** alerts are checked once a day. A finding that falls in quiet hours is sent once, when they end. The alerts for goals and errors need at least four earlier days of the same weekday, so they stay silent for the first four weeks.

For the same week last year, move both dates back 364 days so Monday meets Monday. `vane.stats.query` with `compare: "custom"` and those dates puts Google's totals under `imported_history`. The weekly email adds the same week last year by itself. `compare: "year"` uses the same calendar dates, so its weekdays differ. Vane's visits beside Google's sessions show the direction, never the size of a change, because the two count differently. While Google still runs, compare Google with Google: read both weeks with `vane.history.read`.

Campaign names stay as they were tagged. `summer_sale`, `Summer-Sale` and `summersale` are three rows in both products. Add them up when you answer a question, and agree on one spelling for new links.

## What only people can do

- **Owner:** grant the agent `vane:history`, choose retention, and approve what company policy holds. The agent asks for the permission itself, by requesting access with that scope. The owner then approves that request.
- **Whoever may publish the container:** add and publish the Vane tags.
- **Each reader:** subscribe their own address to the Monday report under the site's **Settings**. The owner can add outside addresses. A report names the site's pages, goals and revenue, unless the owner chooses **Figures → Visitors only** for that address.
- **Owner:** create a shared link for an agency under **Settings**. It shows money only when you choose the revenue report for it, so leave that report out for somebody who should not see the revenue. An agency that builds its own dashboards can use the [Looker Studio connector](https://github.com/just-every/run-vane#looker-studio) with a read-only key.
- **Google administrator:** delete the old report under [**Admin → Scheduled emails**](https://support.google.com/analytics/answer/13722168) once the new one has arrived, so nobody gets two.

## When you can switch Google Analytics off

Keep it for at least four full weeks beside Vane, and until all of these are true:

- Every live key event appears as a goal with a count you can explain.
- Any test measured in Google Analytics has ended and its result is written down.
- The agency reads its figures in Vane.
- Nobody uses GA4 key events for bidding or audiences in Google Ads. Vane does not send conversions to Google Ads. Move those to Google Ads' own tag first, or keep GA4.
- You have opened **Admin → Product links** in Google Analytics and asked the owner of each link what stops with it: Google Ads, Merchant Center, Search Console, BigQuery, Display & Video 360. Ask the same about Looker Studio reports, sheets and scripts that read the property. No figure in Vane shows that one of them has stopped.
- The consent banner still does its other work without the Google tags. Other tags, such as Google Ads, may wait for the same answer.
- Refunds are compared with the shop's own order book, not with either product: Google takes off only the refunds it was sent, and Vane only those your checkout sends it.
- The last four weeks agree by hostname, campaign and day, and every day that does not has a reason written down.
- All the history you want is imported, including the last weeks. Detailed reports in Google end after 2 or 14 months, so save money by campaign and views by page before the switch, not after it.
- Nobody outside pays or bills on figures from Google Analytics. Ask in writing: the agency, advertising partners, buying groups.
- The privacy text without Google is ready. It goes online at the same moment as the change.

Then pause the Google tags in Tag Manager and leave the property in place. On a site without Tag Manager, keep a copy of the pages, then take the Google lines out of the site's files. A shop system can also report to Google by itself, refunds for example. Ask whoever keeps it to end that on the same day. Pausing is easy to reverse. Deleting a property is not.

## If you go back, or go elsewhere

While the Google tags still run, going back loses nothing in Google: pause the Vane tags, and the property has every day. Days after you paused the Google tags are only in Vane. Google Analytics has no import for past reports, so they cannot be put back there. Keep them as files.

You can also switch Google on again and keep Vane. Put the old tags, the old privacy text and what the shop system sent back at the same moment, and write down when Google was off, to the hour. In a report for those days, show Vane's figures in a table of their own and say why. Never add the two together. Ask the company's lawyer about visitors who agreed while the text named only Vane: their stored yes would start Google too.

An agent has no download tool. Ask the owner for these files:

| File | Where | What it holds |
| --- | --- | --- |
| **Whole site as a ZIP of CSVs** | At the foot of the site's **Report** | The whole time, or from the day you choose there. `read_first.txt` is in it when a figure may be too low. One row per day and value for visits, sources with UTM tags, pages, places, devices and events, in the layout of Plausible's export. `revenue_*.csv` has the amounts as sent, by day, event, page, campaign and currency. `ga4_*.csv` has the imported Google reports. |
| **Site archive** | The site's **History** | Everything as JSON, for another Vane installation |

The ZIP leaves out imported rows for days Vane also counted. The site archive keeps them. An agent can read them with `vane.history.read`, `by: "day"`. One answer holds at most 1,000 rows, so ask for a shorter period when `rows_left_out` is above zero.

Before anybody closes anything, add up each file and compare it with the report for the same dates. Goals are settings, so write their rules down from `vane.goals.list`. Then the owner stops the Monday reports, and whoever may publish the container removes the Vane tags.
