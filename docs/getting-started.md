# Your first website

Vane counts page loads, sources, campaigns and goals. Start with one website and the public paths you want to measure.

## Run Vane

Open a terminal and run this line to get Vane on your computer:

```sh
curl -fsSL https://runeditrun.com/install.sh | sh -s -- dev just-every/run-vane
```

Git is required; rer brings Node and pnpm. Already have Node 22 or later? `npx -y @runeditrun/rer dev just-every/run-vane` does the same. The line clones Vane into `run-vane`, installs everything and starts it. Open the private sign-in link it prints, confirm the owner on **Finish setup**, then open **Your sites**. Keep that link private.

If the installer prints a line that puts `rer` on your PATH, run that line too. To start Vane again later, run the same line from the same folder, or `cd run-vane && rer dev`.

Vane starts empty. It never loads sample analytics into your installation.

## Add your website

In **Add a site**, type the website's domain. For a website named Fern:

| Setting | Value |
| --- | --- |
| Site name | Fern (leave empty to use the domain) |
| Website | `fern.example` (its www address counts too) |
| Goals | `signup=/thanks` (optional) |
| Consent | Your company's legal choice, explained below |
| Time zone (under **More settings**) | Your company's own, such as `America/Chicago`. It starts as your browser's zone, and every report uses its dates |

**Consent required** counts nothing until your page tells the script that the visitor agreed, so a site without a consent banner stays at zero even with the tag in place. **Consent not required** counts eligible page loads without asking. The form starts on **Consent required**, so nothing is counted before you have decided. Vane cannot tell you which one the law asks of your company.

Everything else (currency, include and exclude paths, rewrite rules, funnels, split tests, privacy options, the public page) sits under **More settings** with defaults that suit most sites. Emails, UUIDs, long numbers and tokens in paths are replaced before storage, and query strings are dropped except UTM fields, `ref`, `source` and the parameters you keep.

Select **Prepare site**. The owner reviews the proposal in **Approvals** and selects **Approve change**. Administrators can prepare changes; the owner decides. Members can read reports.

## Install the script

Approving the site opens its report, which shows the tag to put into every page of your website until the first visit arrives. The tag also stays under **Settings** → **Install the script**. A copy on your own computer says there that its tag works only on that computer. For a public website, [deploy Vane](../README.md#deploy) first and use the tag from the online copy.

If your site uses Google Tag Manager, follow [Install with Google Tag Manager](google-tag-manager.md) to install Vane and map custom events.

When consent is required, load the script after consent and set `window.vaneConsent = true` before it runs. If your website uses a Content Security Policy, allow your Vane origin in `script-src` and `connect-src`.

### WordPress and WooCommerce

1. Register the exact WordPress site origin in Vane. In the site's **Settings**, download the plugin under **WordPress and WooCommerce**.
2. In wp-admin, open **Plugins → Add New → Upload Plugin**. Upload the ZIP and activate **Vane Analytics**.
3. Open **Settings → Vane Analytics**, copy the tracker URL, site token and dashboard URL from Vane, then save. The token identifies the site in public pages. The wp-admin widget links to the site's signed-in Vane dashboard.
4. Keep **Exclude logged-in administrators** selected to skip their visits. When using full-page caching, bypass it for signed-in WordPress users and for WooCommerce cart, checkout and order confirmation pages.
5. In Vane's **Collection settings**, enable the automatic events you want and have the owner approve the change. The plugin marks WordPress 404 pages automatically. For a first-party proxy, use the absolute tracker URL in your existing proxy snippet.

The plugin uses Vane's usual consent and exclusion rules. For a test order, visit a product, add it to the cart, check out and open the order confirmation as a buyer. Open **Report** to see the Ecommerce funnel and product report. Purchases are recorded when an authorized buyer opens the confirmation for a processing, completed or on-hold order. Reloads reuse the same event ID. Item prices use the order's currency and reflect merchandise after discounts, before tax and shipping. The plugin distributes discounts across units to preserve the merchandise total when those allocations fit within Vane's 50-line limit. Otherwise Vane rounds the average unit price. Browser collection depends on a buyer reaching the confirmation and being eligible for tracking.

### Trying the script on your computer

`rer dev` runs Vane on your own computer at `http://127.0.0.1`. Chrome does not let a page served from a public website send requests to `127.0.0.1` or `localhost` (Local Network Access) unless the visitor allows it, so a tag pasted into your live website does not reach a local Vane, and the page shows no error. To try the script locally, serve a test page from your computer as well: for example, put the tag in an `index.html` in an empty folder, run `npx serve` there, and add a site whose origin is that page's exact address, such as `http://localhost:3000`. For your live website, deploy Vane and copy the tag from the deployed installation.

Open the test page in an ordinary browser. An automated browser such as headless Chrome names itself in its user agent, so Vane counts its page loads as bots and leaves them out of the visits, here as on a live site. A copy on your own computer never sees Cloudflare's edge, so a visit's place stays unknown.

Owners and administrators can then choose **Verify installation**. Enter a path on your registered site or leave the default `/` for the homepage. Vane checks the script, its site ID, your origin, your Content Security Policy, the consent flag and the path. It then waits up to 60 seconds for a tracked pageview, so open the page in another tab while it waits. Until a first page load arrives, the site shows **Awaiting first event** on the sites overview.

Your agent can do this too: `vane.tracking.diagnose` returns one message with the exact tag, any open consent choice and who does each. See [From a new site to a first decision](agents.md#from-a-new-site-to-a-first-decision).

The **Static site setup** links in Settings show how to install the tag and count form submissions on Netlify, Vercel and GitHub Pages. For a GitHub Pages project at `https://you.github.io/repository/`, register `https://you.github.io` and verify `/repository/`.

Visit a page, then `/thanks?utm_campaign=launch`. A load of `/thanks` counts as the `signup` goal. You do not need a second event script.

## Count revenue

On the page a buyer sees after paying, call Vane with the order's number and amount:

```html
<script>
window.vane = window.vane || function () { (vane.q = vane.q || []).push(arguments) }
vane('Purchase', { orderId: '1001', revenue: { amount: 49, currency: 'USD' } })
</script>
```

Vane counts each `orderId` once on a site, however often the page is loaded, by whom and on which day. The first amount and currency stay; only an event with no amount or an amount of zero gives way to a later one with money. The money is then right, but both events stay, so the number of orders and the goals count that order twice: send the amount the first time. A browser reports these figures, so prefer an ID that nobody can guess, such as a random one, and use the [checkout webhook](checkout-webhook.md) for money you must rely on. The ID has 1 to 128 plain characters, without spaces or `@`, and Vane keeps only a digest of it. A new event is counted again once the order's first one was erased or passed the site's retention limit.

**Without an `orderId`, loading the page again counts the money again.** The report says so beside the revenue when it holds such events. Revenue recorded before you added the ID stays as it is.

Any event with `revenue` can carry an `orderId`. Each event name counts once per order, so use one name for an order's money. To take refunds off, use the [checkout webhook](checkout-webhook.md). The WooCommerce plugin already counts each order once. In Google Tag Manager, fill the tag's **Order ID** field.

## Read the report

Open the site's **Overview** to compare the last seven days in the site's time zone, including today, with the preceding seven. Read **Unique visitors**, **Visits**, **Pageviews** and **Goal conversions**, followed by the source, campaign, page and goal tables. Under **More options**, change **From** and **Until (exclusive)** to inspect a different period.

A pageview is one accepted page load, and reloading a page counts again. A visit is a run of page loads from one visitor with no gap over 30 minutes, unless the owner approved another timeout, and it ends at midnight in the site's time zone. One visit can therefore hold several pageviews. Neither is a count of people. See [Collection and coverage](collection.md) for the limits behind the numbers.

To see how many visits started on a page and reached `signup`, [check page conversions by visit](page-conversions.md). Follow the entry page in **Journeys** and compare its row with the **Entry Pages** CSV.

### Compare calendar dates

For a one-day exhibition, choose **The same period last year** under **Compare with**.
Open **More options** and check the site's time zone. Set **From** to the exhibition
date and **Until (exclusive)** to the next day. These dates override the preset.
Leave **Match weekdays** off, choose **Day** and **Pageviews**, then select
**Update report**.

| From | Until (exclusive) | Day counted last year | Example pageviews | Change |
| --- | --- | --- | --- | --- |
| Feb 29, 2024 | Mar 1, 2024 | Mar 1, 2023 | 23 vs 11 | +12 (+109.1%) |
| Feb 28, 2025 | Mar 1, 2025 | Feb 28, 2024 only | 37 vs 13 | +24 (+184.6%) |

Vane moves the first and last **included** dates back a year. Feb 29 becomes
Mar 1. It counts every date between those endpoints once, even if both map to
Mar 1. So all of February 2024 compares with Feb 1 through Mar 1, 2023.
February 2025 compares with Feb 1 through 28, 2024. To compare two full
Februaries, choose **A custom period** and set **Compared from** to Feb 1 and
**Compared until (exclusive)** to Mar 1 of the year you want. Only this
comparison mode uses those two fields.

Check the two date ranges above the chart. The dashed line shows the comparison.
One day at daily resolution gives one dot per period. Open **Data table and notes**
to check the paired dates and counts. Vane lines up the first points, then the
second, and so on. Sum each column of daily pageviews separately. A longer
period can have extra points that count in its total. A dash in **Change**
means there is no pair to compare. A positive count against a measured
zero shows **new**. Weekly and monthly rows show the dates included, even
when the range covers only part of a week or month.

A site day can have 23 or 25 hours. If the range ends today, Vane compares
through the same local time on each period's last day. If the comparison
clock skipped that time, counting stops just before the jump. Check both
local times and their time zones before quoting a change.

**The previous period** covers the same number of days immediately before the
range. **Match weekdays** moves the start back by whole weeks for the previous
period (rounding up), by 52 weeks for last year, or by up to six days for a
custom comparison. The custom fields keep the dates you entered. Turn off
weekday matching and update to use them exactly. If an older link already has
shifted dates, re-enter the original comparison dates first.

Clear **From** and **Until** and select a range to return to a preset. Pick
**Automatic** to let the chart interval follow the range. If the two periods
are very different lengths, Vane uses an interval that fits both.

## Bring history with you

Coming from Google Analytics 4? Follow [Move from Google Analytics 4](move-from-google-analytics.md) before you switch anything off. Coming from Plausible? Follow [Move from Plausible](move-from-plausible.md). Vane starts counting when its tag is live, so install it beside the old one first.

For an existing Umami installation, use **History → Import a document**. **Preview import** writes nothing; inspect the preview before **Apply import**. You can **Undo import** later. See [Move in from Umami](umami-import.md) for the supported format.

To move a whole Vane installation, use **Data history → Download installation archive**. See [Back up and restore](history.md) before restoring or erasing data.
