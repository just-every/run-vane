# Move from Plausible

This guide is for an agent moving a company from Plausible, and for the owner it works for. History comes across as files, the same `plausible(...)` calls keep counting goals, and both products run side by side until the owner is satisfied.

Imported figures stay marked as Plausible. They never become Vane visits, and Vane never adds them to its own totals.

Plausible's [documentation](https://github.com/plausible/docs) and [export code](https://github.com/plausible/analytics/blob/master/lib/plausible/exports.ex) were read on 2026-12-23. The move was rehearsed with invented companies and files made to those formats, never with a real Plausible account. So compare the counts of your first file with Plausible before you import the rest, and again before you cancel anything.

## Before you start

Connect with `vane:read vane:history vane:goals vane:funnels vane:annotations` and an owner as sponsor. Only an owner can move history. An agent needs a connection through the company's Business for this: an [owner's own key](agents.md#let-your-own-agent-in) sets goals and chart notes and reads statistics, and it does not import history. Without a Business the owner unpacks the export ZIP and uploads its files one by one under **Import a document** on the site's **History** page. If `vane.sites.list` is empty, the owner adds the site first. For the usual Plausible site these settings match what it had:

| Setting | Choose |
| --- | --- |
| Website | The main address. Put every other hostname that carries the Plausible script, such as an app, under **Extra allowed origins** |
| Time zone and currency | The ones in Plausible's site settings, even if the company lives by another clock: two products compare by day only when their days begin together. Times in Vane's forms and mails are then in that zone. A new site starts with US dollars |
| Excluded IP addresses | Those under **Site settings → Shields** in Plausible, entered in Vane before the tag goes live. Ask first what people do there. Bookings that staff type into the website for a caller come from the office, so with its address left out they are in neither product |
| Retention | As long as the history should last. A new site keeps 90 days. Vane erases nothing by itself, but when the owner chooses **Apply retention**, older imported days go too |
| **Keep Plausible and Fathom tracking calls counting** | On |
| Automatic events | Outbound links, file downloads and 404 pages, if Plausible counted them |
| Consent | The company's legal choice. **Consent required** counts nothing until the page says that the visitor agreed. If it has to change while both count, approve it when the banner is live on every address. Reports then name the day, because fewer counted visitors after it need not be fewer visitors |

Ask the owner once for what Plausible has no file for:

- Funnels with their steps, notes on the chart and saved segments.
- Who gets the weekly or monthly email, and who opens a shared link or an embedded dashboard.
- Blocked addresses, countries, pages and hostnames.
- The script as it stands on the website, and whether a server or another tool uses Plausible's API.
- When the subscription renews.

## Get the history out of Plausible

| What | Where | What it holds |
| --- | --- | --- |
| The export | **Site settings → Imports & exports → Export data** | A ZIP with eleven `imported_*.csv` files, one row per day and label: visitors, sources with UTM tags, pages, entry pages, exit pages, custom events, custom properties, locations, devices, browsers and operating systems |
| Revenue, and goals by source or campaign | [Stats API v2](https://github.com/plausible/docs/blob/master/docs/stats-api.md) on the Business plan, with `time:day` first among the dimensions | Whatever you ask for. The export has neither |
| History that was imported into Plausible, such as old Google Analytics figures | Stats API v2 with `"include": {"imports": true}` and one dimension beside `time:day` | The export leaves this history out. Without the API, Plausible's dashboard export has a `visitors.csv` by day |

Keep the ZIP in a safe place of your own. It is also the way back to Plausible.

The other files of the dashboard export hold one total for the whole period. Vane's history tools refuse them, because days cannot be recovered from a total.

## Bring the history in

1. Call `vane.history.preview` with the text of one CSV as `document`, exactly as Plausible wrote it, and the first day Vane counts as `cutover`. Use the same `cutover` for every file. Send a Stats API answer whole, with its `query`. Nothing is saved.
2. Compare `reports[].totals` with Plausible for the same days. Visitors are added up by day, so the total is higher than Plausible's own figure for a longer period. Read `left_out`:
   - `unfinished_day`: today is still being counted, so its rows stay out. A later export brings them.
   - `last_day`: the last day in the file. If you import an export on a later day than it was made, Vane cannot tell that this day was half counted. Delete its rows first. A later export brings them. If Plausible has ended and there is no later one, keep the day and call it a minimum.
   - `withheld_labels`: labels that looked personal, such as an email address in a link or a long number in a path. Their counts stay.
   - `engagement_rows`: Plausible's internal record of time on page. Its reports never show it as an event.
3. Call `vane.history.apply` with the same arguments and the `fingerprint`. Repeat it with `job_id` and `fingerprint` until it answers `complete: true`.
4. Read the figures back with `vane.history.read`. The answer to a preview names each report, and two names differ from the file: `sources` is held as `Plausible.acquisition` and `custom_events` as `Plausible.events`. Look into `custom_props` for personal data, such as email addresses, before you bring it.

Files of about 1,000 rows work best. Split a longer file by date, keep a day whole and repeat the heading line. Three years of a small site can be 75,000 rows in all, so let a script send the parts. An agent that has to write each file out itself should bring these first: `visitors`, `custom_events`, `sources`, then `pages`.

Finish the imports before you save goals. A settings change stops an unfinished import, and you then preview the file again. Sending the same file again adds nothing, and `vane.history.undo` removes one import.

City names are GeoName IDs in the export, and countries are ISO codes. Vane keeps them as they are. To read city names, ask the Stats API for `visit:city_name`.

## Carry the goals over

Leave Plausible's script and every `plausible(...)` call where they are, and add Vane's tag to the same pages. `vane.tracking.diagnose` gives the exact tag. With **Keep Plausible and Fathom tracking calls counting** on, each call counts once in both products, whichever script loads first.

- Save a goal for each custom event with `vane.goals.save` under the event's exact name. Use `revenue: true` and the currency where money is involved. Vane counts a goal from the moment it is saved, so save them before the tag goes live.
- Pageview goals become goals on a path. Such a goal takes a short name, such as `visit-pricing`, and counts the path on every address. Write `book.example.com/thanks` for one address only.
- Outbound links, file downloads and 404 pages stand under **Automatic events** in the report. They are not goals, so a goal named `Outbound Link: Click` or `File Download` stays at zero.
- A page that calls `plausible('404')` itself is different. Save a goal for the event `404` and leave out `<meta name="vane-404">`, which would count the page a second time as an automatic event.
- Property names arrive in lower case, with `_` for spaces and other characters: `Team Size` becomes `team_size` and `billingCycle` becomes `billingcycle`. Imported history keeps Plausible's spelling. A value over 100 characters is left out and its event still counts.
- An event with an email address in a property is refused whole. Change the page that sends it. `vane.stats.query` counts refused events under `coverage.refused_events`, so look there when a goal is lower in Vane. That number does not name the goal: if one is at 0 every day, look for an email address in its properties.
- Rebuild funnels with `vane.funnels.save` and notes with `vane.annotations.save`. A Vane funnel works like Plausible's **Sequential** type: every step in order, within one visit, with other pages allowed in between. It has no **Flexible** or **Strict** type.

If the website and the app get the tag on different days, reports show Vane alone from the first day it counts anything. Those days miss the hostname that has no tag yet. Put both live on one day, or mark the days on the chart.

## Run both for four weeks

Once a week, export from Plausible again and send only the new days of `visitors` and `custom_events`, without `cutover`. Places, devices and the other files are then missing for those days. Bring them too for days on which Vane missed something, or tell the owner that only Plausible has them. Then call `vane.history.read` with `side_by_side: true` and up to 31 days. It gives each day, the totals, each goal in both products, outbound links, downloads and forms under `automatic_events` when the export has any, and the causes Vane can measure.

`revenue` has the money of both, per currency. The export has none, so send a Stats API answer for the same days with the dimensions `time:day` and `event:goal` and the metrics `events` and `total_revenue`. Its amounts then stand beside Vane's under `events`, by the goal's name. A total can match while each product missed another day, so read `vane_lower_on` under each goal: the days on which Vane counted fewer, with both numbers. It is missing when there is no such day, and also for a goal with `vane_counts_only`, which cannot be compared by day. That is where a loss of an hour or two on a quiet address shows first. Plausible has no revenue for the whole site, so `plausible_total` is `null`, which means unknown and not zero. Vane never converts amounts here or adds two currencies up. If Google Analytics ran on the same days too, preview and apply its files with `prefer_new: true`: [both services on the same days](move-from-google-analytics.md#read-the-first-weeks-fairly).

Page views should match within a few percent. A gap on one hostname usually means that its tag went missing. The cause `hostname_without_page_loads` names the hostname and its empty days. Use `vane.tracking.diagnose` and look at the page.

If a tag was missing for a time, ask the owner to record it under **Settings → Tracking outages**. What Vane missed then is unknown, so the comparison names those days under `tracking_outage` and leaves them out of its totals, for every address. Read them in Plausible. If one address of several lost its tag, write a note on the chart instead, and the days of the others stay in the comparison. If somebody learns later when it really began, the owner corrects the entry there and can write a note for the team, such as who found it. Reports and shared links show the times and never the note.

Ask the owner to set a warning for tags that stop arriving, under **Settings → Traffic alerts**: **Pageviews in the last 60 minutes**, **Below**, a fixed threshold of 1, a cool-down of 1 hour, and quiet hours over every hour that is sometimes empty. It works from the first day. It writes once when the hour turns empty, not again while it stays empty. If the visits stop during the quiet hours, it writes an hour after they end. A small site gets false alarms: with about 30 visits a day, a rehearsal had three in a week, each with a reminder two hours later. Such a site does better with the daily report, under **Settings → Email reports**, which shows an empty day the next morning, and with the alert **Tracking health: the site, or one of its addresses, stops sending page loads**. The same warning also names a hostname that went silent beside a busy one, such as the app beside the website.

A tag that was lost for a morning leaves a day that only looks quiet: 50 page views where 66 were made. The report mail, the dashboard and `vane.tracking.diagnose` name such hours: "No page load arrived from app.example.com on 2026-03-18 from 09:30 to 15:15, when about 7 visitors usually arrive." They mark every change from or to such a day. Vane cannot tell a lost tag from a very quiet morning, so open the page and look. If the tag was missing on the whole site, record the time under **Tracking outages**; for one address of several, write the note on the chart. When an address or a shop closes for good, ask the owner to take it out of **Extra allowed origins**, or its silence is told as a loss. If it moved into another address, what is done there is counted under the new one. Work on the server that is known beforehand belongs under **Settings → Traffic alerts → Add window**. Reports then call that silence maintenance. This is what the notes can and cannot see:

- They compare with the same hours on earlier days of the same kind. That takes five earlier working days or four earlier weekend days, so nothing is named in the first week. The first day Vane counted can be only part of a day, and reports say so.
- In trials with invented visitors, an address with about 40 visitors a day had a loss of five hours named nearly every time, and one of three hours in most cases. With 15 visitors a day, the report of that day found a loss of five and a half hours about three times in four. Shorter losses and quieter addresses go unnamed, so a report without such a note does not prove that every tag worked. This was never tried with a real Plausible account. So compare the hostnames with Plausible every week. A single quiet page is named after two silent days, if it usually sends five page loads a day or more.
- When one visitor made a large part of a day's page loads, the report says so: a test, a monitoring tool or an office behind one address. It does not say who, and Vane cannot tell which. Do not call that day a good one before you know.

**After every change to the website**, open one page on each address, agree if you are asked, and see that Vane counts it. In a rehearsal of six weeks every lost tag came with such a change.

**Matching totals can hide a gap.** A loss on one hostname can be made up by a good day on another, and a visitor who lands on a page without the tag is counted on the next one, without the source. So compare hostnames, sources and pages by day, not only the totals.

**When visitors are asked first**, Vane counts those who agree and nobody else. Its split by source, page or campaign is then a sample, and the orders of the others are in no row. Set the counted orders beside the company's own order or booking list every week and say how many have no source. A letter and an ad that look alike may be far apart, so change no budget and drop no routine for a difference that the missing orders could turn around. Once Plausible is gone, that list is also the only second source left.

The **Tracking health** alerts are checked once a day. A finding that falls in quiet hours is sent once, when they end. The alerts for goals and errors need at least four earlier days of the same weekday, so they stay silent for the first four weeks.

For a question about last year, use `vane.history.read` with the report, such as `Plausible.goal__utm_campaign` or `Plausible.pages`. `to` is the day after the last one you want. For the same week last year, move both dates back 364 days. Vane's visits beside Plausible's show the direction, never the size of a change. While Plausible still runs, compare Plausible with Plausible: read both weeks with `vane.history.read`. A report of goals has no row for a day without one, so `days_held` below the days asked for can simply mean days without a booking or signup.

For the money of a whole period in Vane, call `vane.stats.query` with `dimension: "source"` and add up `revenue`: each visit stands in one source row. Sales in a currency without an exchange rate are in no row. `coverage.revenue_left_out` lists them, each currency by itself. A goal counts only the sales in its own currency.

Campaign names stay as they were tagged. `launch_week` and `Launch-Week` are two rows in both products, and so are a goal's old and new names. Vane also keeps `Google`, the search, apart from `google`, the tag in your own links, where Plausible can show one row. Add the two up before you compare.

Plausible writes `/da/vilkår` where Vane keeps the address as the browser sends it, `/da/vilk%C3%A5r`. Count the two as one page across the change-over. A page goal takes no such letters, so write it as `/da/vilk*`.

## What only people can do

- **Owner:** add the site, grant the agent `vane:history`, choose consent and retention, and approve what company policy holds. The agent asks for the permission itself, by requesting access with that scope. The owner then approves that request.
- **Whoever can change the website:** add the tag to every hostname.
- **Each reader:** subscribe their own address to the weekly report under the site's **Settings**. The owner can add outside addresses, such as an investor's. Plausible's weekly mail names no revenue. Vane's does, unless the owner chooses **Figures → Visitors only** for that address: such a report names no goal and no revenue and counts no page. A shared link shows money only when you choose the revenue report for it, and conversions only when you choose the goals. Its page list still shows how often a thank-you page was opened, so leave the pages out too for a reader who must not work out how much you sell.
- **Owner:** replace each shared link with one from **Settings**, with a password if the old one had it, send it, and then remove the old email reports and links in Plausible, so nobody gets two. A Vane link opens on the last 7 days and lets the reader choose 28 days, 3 months or 12 months, with the figures you brought over. It shows totals and tables, no line chart. Look at it once as the reader will, before you take the old one away.

## When you can cancel Plausible

Look at the renewal date before you start, a yearly plan above all, so that it does not fall into these weeks. Keep Plausible for at least four full weeks beside Vane, on every hostname, and until all of these are true:

- Every goal appears in Vane with a count you can explain, revenue included.
- The history you want is imported, including the last weeks and what only the API gives.
- Readers have their new report and link.
- Nothing calls Plausible's API any more. Ask about each thing outside the website too: a server that sends events, a WordPress or shop plugin, a Looker Studio or Search Console connection, a status page that embeds the dashboard.
- Refunds and the money are compared, day by day, with the shop's own order book or the billing system, not with either product. Vane takes off only the refunds your checkout sends it, and an event sent from a page stays as it was.
- The last four weeks agree by hostname, goal and day, and every day that does not has a reason written down.
- You have saved a last export ZIP. Keep it private: custom properties can hold what visitors typed.
- You have screenshots of the funnels for the periods you care about. No export and no API answer has their figures.

On the last day, go in this order: export, ask the Stats API for the revenue and the goals by campaign of the last days, because the API closes with the plan, import both, compare, then choose **Cancel plan** under **Team → Subscription** in Plausible's settings. Remove Plausible's script in a release of its own afterwards. Keep the `window.plausible` line and the `plausible(...)` calls: Vane counts goals from them. The dashboard stays open until the paid period ends. After that Plausible [may delete the site](https://github.com/plausible/docs/blob/master/docs/cancel-subscription.md) and says so by email first.

## If you go back

If somebody wants to go back while Plausible still runs, nothing is missing there. For a new Plausible site, import two things under **Import from CSV**, at most five imports:

1. The saved ZIP, the last one and only that one, as it is. Each export begins at the first day again, so two of them hold the same days.
2. Vane's site ZIP that begins on the day after the last day of the saved one. In the report, choose that day beside **The same from day** and press **Download ZIP from this day**. Anyone who may open the site in Vane can, and the ZIP holds the revenue. An agent has no download tool. Upload the ten files named below.

The weeks in which both ran are then in Plausible's figures once. Do not shorten files by hand: Plausible reads the days from the two dates in each file's name, not from the rows, and leaves out days that an earlier import already holds. The last day of a saved ZIP is half counted, because it was made on that day. If you made it at the end of the day, little is missing.

Vane's ZIP holds `read_first.txt` when a figure in it may be too low, such as for a tag that was lost. It is for you and not for Plausible.

Plausible takes the ten files named after its own tables: visitors, sources, pages, entry pages, exit pages, custom events, locations, devices, browsers and operating systems. It has no import for properties, revenue or notes, so those files, such as `revenue_*.csv`, are for any other tool.

The history you brought is in Vane's ZIP too, as `plausible_*.csv` files with one row for each day and label. Plausible does not take those, which is why the saved ZIP matters. Days Vane counted itself are left out of them, even where you brought Plausible's figures too. The last day in Vane's ZIP is the day you made it, still half counted, as in Plausible's own.
