<img src="public/brand/mark.svg" width="96" alt="Vane, a blue swallow in flight">

# Vane

Cookie-free website analytics in your own Cloudflare account: visits, sources,
campaigns and goals. A free, open source alternative to Plausible, Fathom and
Matomo. [run-vane.com](https://run-vane.com)

Add a script, count page loads and goal conversions, then export or restore
history.

## Let the agent on your computer work in Vane

You need no Business account and no mail set-up, also in a [local copy](#run-locally).

1. Sign in to your Vane as the owner. For a local copy open the private `RER_OPEN` link
   that starting it printed, and finish set-up if it asks. Add your website under
   **Sites** if there is none yet: without one the agent has nothing to read.
2. Choose **Connect your agent** in the menu, or open `/agents/keys` on your Vane.
   Name the agent and choose **Look only** (it reads your statistics) or **Look and
   work** (it also sets goals, funnels, chart notes and roll-ups, and repairs tracking).
   The key ends after 30 days unless you choose 7 or 90. Choose **Make key**.
3. For Claude Code, run the whole block in interactive Bash or zsh with `stty`.
   Wait for **Paste key (hidden)**, then copy **Key** separately, paste it there
   and press Enter. For Codex, add the settings shown on the page privately.
   They contain the key. Protect your clipboard, client settings and backups.
4. Each key creates a new agent. Check its rules before use, even if you reused
   a name. Start a new session and ask “Which sites are in Vane?” Use **Stop**
   immediately for an exposed key. When changing keys, stop the previous one too.
   [Check and remove the old client entry separately](docs/agents.md#change-or-stop-a-key).

A local copy answers only on the computer it runs on and only while it runs, so run
the agent there too. Vane carries out what a **Look and work** key asks without asking
you first. To say yes yourself, open `/agents`, set **Running services** to **Ask
first** under **Agent policy**, and save. Goals, funnels, chart notes and tracking
repairs then wait for you. Roll-ups and saved tracking evidence change nothing on your
website and still go ahead. [What each key can do](docs/agents.md).

## Run locally

Two lines, the same as the [Run page](https://run-vane.com/run). Install rer once
per computer; it brings its own Node when you have none:

```sh
curl -fsSL https://runeditrun.com/install.sh | sh
rer dev just-every/run-vane
```

If the installer prints an `export PATH=…` line, run it before the second line.
Already have Node 22 or later? `npx -y @runeditrun/rer dev just-every/run-vane`
does both in one line. If you already cloned this repository, or are working on
a branch, run `rer dev` from that checkout. If `rer` is missing, run
`npx -y @runeditrun/rer cli install` once and put `~/.local/bin` on `PATH`.
See [local runtime downloads](RUN-LOCALLY.md#recover-runtime-downloads) if the runner
cannot fetch pinned tools. `rer dev`
installs pinned dependencies, selects Node 22.20.0, and prepares a local owner
and D1 database. The first launch takes a few minutes and prints progress. Open
`RER_OPEN` on this computer, confirm the owner on **Finish setup**, then open
**Your sites**. The link is a credential: keep it private. No external email is
sent. Repeating `rer dev` reuses the server. Stop with `rer dev --stop`.

For setup cleanup failures, see [Linux container launch](RUN-LOCALLY.md#run-in-a-linux-container).

For your own identity, run `npx -y @runeditrun/rer install just-every/run-vane`, then from the checkout `rer setup --owner-email you@example.com` and `rer dev`.

Signing in on this computer needs no email. `rer dev` prints a `RER_OPEN` address that
opens Vane signed in as the owner. `rer dev --as THEIR_EMAIL` does the same for somebody
you invited, and `rer dev --as admin` or `rer dev --as member` for a local persona with
the real administrator or read-only role. `rer preview` serves the production build and
prints a link for the owner that works once, for fifteen minutes. Never use the review
identity as your production owner.

## Adapt Vane to a business

Use [the adaptation guide](docs/adapt-vane.md) to change the installed name,
accent and analytics copy, add a searchable website category, and pick the
starting retention window. The
[Northwind Freight example](examples/northwind-freight/README.md) supplies
configurations and a walkthrough for a regional carrier.

## Set it up for a business

An agent gives `rer setup --answers FILE --non-interactive` a `company` with its `website` (and name and timeZone); Vane's first start adds that website's origin as the first site, approved by the installer, so **Open** from the Business takes the owner to its report. The report shows the tracking script until the first pageview arrives.
It does this only while the installation has no site, never in a demo, and writes nothing without a website.

## Coming from Google Analytics or another product

Follow [Move from Google Analytics 4](docs/move-from-google-analytics.md) or [Move from Plausible](docs/move-from-plausible.md): which files to export, how an agent brings years of history in, how goals carry over, when the old product can be switched off, and how to take everything out again. Other products are under [Import, undo and portability](#import-undo-and-portability).

## First website

1. In **Add a site**, enter a name and the website's domain, such as
   `fern.example` (or its exact address, `https://fern.example`). Leave the include paths empty to collect every page, and enter
   `signup=/thanks` as a goal. Choose consent mode. Emails, UUIDs, long numbers
   and tokens in paths are replaced before storage, and query strings are dropped
   except UTM fields, `ref`, `source` and the parameters you keep.
2. **Prepare site**, review the complete proposal in **Approvals**, then
   **Approve change** as owner. Administrators prepare; only the owner approves.
   Both actor and time are recorded.
3. Open the site and **Settings**. Copy its script tag into your website. For
   consent-required sites, load it after consent and set
   `window.vaneConsent = true` before it runs. If your site has a CSP, allow
   Vane's origin in `script-src` and `connect-src`.
4. Start a new visit at `/?utm_campaign=launch`, then open `/thanks`.
   **Report** compares the current seven days with the preceding seven
   in the site's time zone. The first page sets campaign credit. Putting
   the tag only on `/thanks` would label that page load without moving
   the visit. [Compare campaigns for a paid start](docs/movement.md#compare-campaigns-for-a-paid-start).

For a one-day event or a month-end report, [compare calendar dates](docs/getting-started.md#compare-calendar-dates)
and check which days the chart and totals include.

To check whether signup rates changed within groups or the traffic mix shifted,
[compare conversion rates offline](docs/movement.md#compare-conversion-rates-offline).
The two-site example uses invented visit totals and works without a running site.

For a real local website, save an `index.html` containing the tag in a separate
folder outside this checkout and serve it with
`python3 -m http.server 8098 --bind 127.0.0.1`. Register
`http://127.0.0.1:8098`. Add `thanks/index.html`, approve `/thanks/` and
`signup=/thanks/`, and visit those pages. Vane starts empty; no sample data loads.

**A pageview is an accepted page load. A visit is a run of them from one visitor
with no gap over 30 minutes by default.** Neither counts people. Reloads count as
new pageviews. A goal is a load of its configured path. DNT and Global Privacy
Control suppress collection. The script uses no cookies or browser storage.
It sends approved paths/labels, a fresh event ID and consent state. Analytics
stores no IP address, user agent, visitor ID, full URL or arbitrary properties.
Owner sign-in data is separate.

Sampling is 10%, 25%, 50% or 100% of eligible loads. Counts are observed, never
scaled estimates. A visit's source is its `utm_source`, `ref` or `source` parameter or
referring hostname; no referrer becomes `direct`. Consent exclusions, blockers
and excluded pages are invisible, so
Vane does not claim complete traffic coverage or inferred causes. Non-browser
senders can spoof the public collector. There is no fixed daily page-load admission ceiling. Storage capacity is shown in History, with a warning from 80% and choices to shorten raw retention or schedule a warehouse export. The 10-million/month and 500/second target remains unproven; see [collection scale](docs/collection-scale.md).

## Adapt Vane for your business

Use the [customization guide](CUSTOMIZING.md) to change the installed brand and
wording, add a category to your site directory, or set the reporting time zone
for new sites. [Northwind Freight](examples/northwind-freight/README.md) is a
runnable example for a regional haulier.

## Import, undo and portability

The first move-in kit accepts **Umami v2 Events API** JSON pages. Read
[the documented shape and limits](docs/umami-import.md). It also accepts a page of
PostHog `$pageview` events as PostHog's events API returns them (`{"results": [...]}`,
up to 500), and a page of Simple Analytics' data-point CSV export (with at least `added_iso`,
`path` and `uuid`), keeping only each event's UTC day, path, source and campaign. In a site's **History**,
upload, **Preview import**, inspect, then **Apply import**. Preview writes
nothing. Apply records the owner, fingerprint and Base import-kit journal.
Repeat the same reviewed page if processing remains. **Undo import** removes
that import's unchanged contributions; repeat while undo is incomplete.
Imported consent and sampling are unknown, rather than invented.

`tests/fixtures/umami-events.json` is synthetic test data with `/`, `/thanks`,
`signup=/thanks`, `launch` and `search.example`. Its October 2026 dates may fall
outside the current report window; select From 2026-10-01 and Until 2026-10-04
to see them. The full archive/journal retains all three records. Production never loads this fixture itself.

**Data history → Download installation archive** exports every site's analytics,
proposals, deletion journal and import custody, excluding authentication. Restore
from **Data history** after signing into an empty analytics installation. Supply
any later export as **Later journal**: old archives are refused when it records
a later deletion. A fresh installation cannot know about an omitted journal.
Checksums detect corruption, not a malicious archive author; accept only your
own archives. Browser transfer is limited to 10 MB / 50,000 rows. For larger
installations:

```sh
rer dev --stop
rer export --output exports/installation.rer
# Copy it to exports/ of an empty destination checkout; there, after rer install:
rer import --input exports/installation.rer --yes
```

RER installation archives also carry access-control records, suspend local dev
identities, exclude sessions/secrets and preserve migration history. Copy
`.dev.vars` with each archive: its `SESSION_SECRET` opens the connections in it.
When restoring an older archive supply a later one with
`--journal exports/later.rer`, or deleted people, unsubscribes, removed
access and revoked keys come back. Keep private settings and archives outside source
control. `rer reset --yes` destroys local state and `.dev.vars`; copy both first.

[OPERATIONS.md](OPERATIONS.md) has the steps in order: back up and prove the
copy, restore, update, go back, mend, delete a person, and the hosted backup.
Telephone and recovery codes lost: [A lost authenticator](docs/sign-in-security.md#a-lost-authenticator).

The owner can **Prepare history erasure**, then approve the permanent deletion.
**Apply retention** erases events older than the configured window: 30, 90 or 365 days, 13 or 25 months, or never on a keep-forever site.
Retention is manual: Vane erases nothing by itself, so apply it regularly to keep the time your privacy policy names. Repeat until imported rows are processed.
Deletion retires affected import custody and records a deletion fence.

## Exports and Looker Studio

Open **Notes and coverage → Download tables as CSV** in an individual site's report. To [check page conversions](docs/page-conversions.md#check-the-csv), keep the selected goal name with the file. Journeys and roll-ups have no CSV download.

**Whole site as a ZIP of CSVs** gives every date in the layout of Plausible's export, independent of the report's visit filters. In a site's settings the owner can schedule a daily export to their own Amazon S3 or Cloudflare R2 bucket: each ended date arrives as `daily_rollups/<date>.csv` and `events/<date>.csv`, without visitor hashes, in the schema published at `/api/v1/export-schema.json`. BigQuery and Snowflake load those files through their S3 stage.

### Looker Studio

`connectors/looker-studio` holds a community connector. Push it to a new Apps Script project with `clasp push`, deploy it from its manifest, then add it in Looker Studio with a site's Stats API key (Settings, API keys), the installation's address and the site ID.

### Server-side and mobile events

Create an **events token** for one site on the API keys page, then `POST /api/v1/events` with `Authorization: Bearer <token>` and one event (or `{"events": [...]}` with up to 100): the script's fields, `type` `pageview` or `event`, and the visitor's `client_ip` and `user_agent`, which are used only to count visitors and classify devices and are never stored. Send an `Idempotency-Key` header to make a retry safe for 24 hours.

### Email reports

In a site's settings anyone on the team subscribes to a daily, weekly or monthly report at an hour in the site's time zone; the owner can also add outside recipients. Each email has the headline figures with their comparison, top pages and sources, goals, revenue, coverage notes and what moved, and a one-click unsubscribe link. With **Visitors only** chosen for an address, its report leaves out pages, goals and revenue. Mail goes through the installation's configured mail provider.

### Browser alerts

Vane installs as an app from the browser's menu (Install app or Add to Home Screen). Under **Browser alerts** in the account menu, turn on alerts in each browser you want them in and send a test alert. Each alert is encrypted for that browser and carries only its title, the site name and a link; turning alerts off, or removal from the team, forgets the browser.

### Webhooks

In a site's settings an owner or administrator adds an https endpoint. Goal conversions arrive as signed JSON counts per goal and minute; check `Vane-Signature` (`t=<unix time>,v1=<HMAC-SHA256 of t.body>`) with the secret shown when you add it, and keep one copy per `Vane-Delivery`. The settings page lists every attempt.

Owners can select `report.generated` for scheduled email and chat reports. Each generated email report queues one event per subscribed endpoint, even if the mail provider needs a retry. The email event includes the report ID, site ID, generation time, and the site-local period (`from` inclusive, `to` exclusive, and `time_zone`). Its figures are visitors, visits, pageviews, goal conversions, bounce rate, and revenue in the report currency. Recipient details stay in Vane’s mail flow.

### Assistants (MCP)

For an agent on your own computer, use [Connect your agent](#let-the-agent-on-your-computer-work-in-vane) and its `/mcp` address. This older, separate address reads statistics only and takes a Stats API key. Point an MCP client at `POST <installation>/api/v1/mcp` with the header `Authorization: Bearer <Stats API key>`. Use `list_sites` to confirm access. The read-only `query_stats` tool returns the native Stats answer. See [signup visits by source](docs/agents.md#check-signup-visits-by-source-with-a-stats-key) for exact goal filters and excluding imported history.

## Commands and roles

[Agent command protocol](docs/commands.md): authenticated administrators prepare
`site.create`, `site.configure` and `history.erase`; the owner reviews and decides
in the UI. No approval command is exposed by the agent protocol. Every private
handler enforces native sessions and roles. Members read reports; owners import,
export, restore and approve deletion. Base's `/auth/invite` supports real member
and administrator invitations through ordinary email links.

On the **Team** page the owner also sees **Removed people**: everybody who was
removed, whose invitation was cancelled or whose directory ended their access.
**Let in again** asks for a role and sites; nothing is chosen in advance. Somebody
who had joined can sign in again at once and is told by email; anybody else
accepts a new invitation. Their earlier sites, client, sessions, API keys, email
reports, browser alerts and agents do not come back: a new agent is connected for
them. An authenticator they had set up is still asked for. An alert on a site they may
open now reaches them again if it still names them. Inviting the same address with
ticked sites does the same. An
admin can invite again only a person whose invitation an admin cancelled, or whom
a restored backup keeps waiting. When an email did not go out, the page says so.

## Deploy

Stop dev and commit changes, then validate with no provider calls:

```sh
rer deploy --dry-run
```

Choose the Cloudflare plan first. Workers Free suits a trial or a small site, but
its limit of 100,000 Worker requests a day is far below a busy installation, which
needs Workers Paid (US$5 a month minimum). Setup and the Hosting cost panel on
History name the plan your measured volume needs and warn at 80% of the Free limit;
[Hosting cost](docs/hosting-cost.md) publishes the measured cost per 100,000 pageviews.

For a real deploy, use a Cloudflare account with a workers.dev subdomain and a
Workers/D1 management token, plus a verified Resend sender. Set `MAIL_FROM` in
`deploy.json` to that sender and commit. Supply `CLOUDFLARE_ACCOUNT_ID`,
`CLOUDFLARE_API_TOKEN`, `OWNER_EMAIL` and `MAIL_API_KEY` in a private mode-0600
environment file outside this checkout, or your process environment. RER
supplies initial session/setup secrets and claims the owner. Never print or
commit values.

To show later bounces and spam complaints on email reports (REPORT-001), add the
provider's webhook for delivery events pointing at `https://<your origin>/api/vane/mail-events`
and set its signing secret (Resend `whsec_...`) or public key (SendGrid) as the
`MAIL_WEBHOOK_KEY` Worker secret.

```sh
rer deploy --env-file /absolute/private/vane-deploy.env
```

Deploy builds, creates D1, applies migrations and checks health/setup. It runs no
tests. Back up private `.rer/deploy/` resource-ownership records. Open the hosted
address, sign in through your mailbox, finish setup and register your website.
Identity is `analytics/vane`, Worker `vane-production`, D1 `vane-production-db`;
do not rename these. Domain purchase is unnecessary. The deployment is one Worker
and the bindings `deploy.json` declares; `rer deploy` adds only the kit's static
assets, version metadata and deployment markers.

## Development

```sh
rer check --profile first-party
rer verify
```

Verify builds, typechecks, tests public flows and checks hosted assets. CI runs
one Verify per push. Build/deploy do not run tests. See [acceptance](ACCEPTANCE.md)
and [source attribution](SOURCES.md). MIT licensed.

## Run site and documentation

The run site presents the product, launch instructions and documentation built
from this repository's Markdown. Installed instances open on their own Lobby.

`rer build --site` writes the static run site to `dist/site`: the Vane
homepage approved on the design desk (17 Oct 2026), `/run`, `/docs`, the
guides in the docs manifest and a not-found page. The homepage, docs and `/run` share the
installed app's tokens (`public/rer-theme.css`), Inter Tight and Inter type and
the swallow mark; the painted hero, interlude and closing are local AVIF/WebP
files in `public/site/art/`. All fonts and artwork are served locally.
`rer dev` prints the separate `RER_SITE` address alongside the installed app.
It preserves the installed `/` Lobby and never adds marketing routes to the app.

The docs manifest is `src/site/docs/manifest.ts`. Add or update repository
Markdown there; the site build reads the files directly. Links to published
Markdown become `/docs` links. Other repository files link to Source.

The site workflow is gated by `RUN_SITE_DEPLOY` and publishes to
https://run-vane.com on pushes to `main` when enabled. `deploy-site.json`
declares the public domain. The hosted demo is https://demo.run-vane.com/ (see
[DEMO.md](DEMO.md)).

# Move Matomo history into Vane

Open a site's **Data history**, then **Read Matomo history**. This works with
Matomo Cloud or a publicly reachable Matomo installation. Enter its HTTPS
Reporting API address (usually `https://analytics.example.com/index.php`),
numeric site ID, the source site's local date, its currency and a Reporting API
token with view access. Use a token you control; Vane uses it for that request
and never saves it or puts it in the preview, journal or archive.

Vane requests daily aggregate JSON reports through `API.getBulkRequest`, with
`format_metrics=0`, `flat=1` and `filter_limit=-1`. It reads visits and unique
visitors, actions and pages, referrers and campaigns, country/region/city,
device/browser/system, goals and ecommerce SKU reports. It never calls `Live`
or reads visitor logs. HTTP redirects, private endpoint addresses, source
errors, unsupported report types and responses larger than 2 MB are refused before
anything is applied. A request accepts up to 500 report rows; choose a smaller
source site/report export when more are needed.

Review the source report tables and definitions. **Apply import** approves that
exact sanitized fingerprint. A larger import may need **Apply import** again
to finish; repeating it resumes the same job without counting a row twice.
The journal downloads from the same page. **Undo import** removes the imported
rows; repeat while undo is in progress. Approved native goals are settings and
remain when history is undone.

Every aggregate table keeps its source measures and definition. Matomo's visits,
unique visitors, actions, goal conversions, source rates and currency remain
Matomo's. Independent breakdowns are never summed together and Vane never
fabricates visitor hashes or event rows from counts. Coverage is unknown.
Source reports appear alongside native totals in the selected date range;
merging source totals into native charts is the separate IMPORT-007 clause (its imported-data switch and the skip of days another source holds are in).

Goals show their source names and conditions. Prepare a supported exact URL or
case-sensitive event-name goal, then review it in **Approvals**. Approval makes
that native goal count future matching page loads or custom events. Revenue
goals match an event carrying revenue in the confirmed currency. Conditions
that cannot be represented exactly appear under **Needs completion**, with the
source predicate, for a person to complete. Nothing silently widens a source
condition or approves itself.

An offline report bundle may also be uploaded through **Import a document**:
`{"format":"vane-matomo-reports/1","day":"2026-10-01","currency":"USD","reports":{...},"goals":{...}}`.
Each `reports` key is the exact Matomo API method, containing its unformatted
JSON response; `goals` is the `Goals.getGoals` response. The repository fixture
`tests/fixtures/matomo-reports.json` shows this transport format. It is not a
Matomo visitor-log export.

Source schema: [Matomo Reporting API](https://developer.matomo.org/api-reference/api)
and [Goals module](https://developer.matomo.org/guides/reporting-api#module-goals).

For report CSV exports, use **Import Matomo report CSV**. Choose the exact
Reporting API method, local date and currency, and upload the unformatted flat
CSV. A summary report contains one data row; a breakdown contains one per
label. Repeat for each report. No column names are guessed or mapped to a
different source metric.
### Google Search Console

Create a Google OAuth web client with the Search Console API enabled. Set Worker secrets `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`; register `https://<installation>/api/vane/search-console/callback` as the authorized redirect URI. The owner connects in site settings, approves only `webmasters.readonly`, then chooses a property returned by Google. No Google account is needed to use native Vane analytics.

Source dates are Pacific dates and end dates are exclusive in Vane. Sync a custom source range in settings to fetch any available part of Google's 16-month history. Daily checks revisit unpublished dates; an absent date stays pending. Source query/page sets omit anonymized or lower-ranked rows and need not sum to overall totals. Clicking a query filters Vane's organic visits by its sanitized landing paths; Vane visitors are daily unique hashes, not identified Google searchers. Disconnect deletes local credentials and asks Google to revoke the grant; a remote refusal cannot keep local access. Fetched source aggregates remain exportable.

Search history stays bound to its source property. Disconnect and reconnect to the same property retain history. To choose a different property, erase the old history through the existing reviewed erasure proposal first; connecting never silently deletes it.

### Bing Webmaster Tools

The owner supplies a Bing Webmaster Tools API key and an exact verified property URL in site settings. Vane reads only Microsoft’s fixed official Webmaster JSON endpoints. The key is sealed and deleted on disconnect; an installation archive carries it only in its sealed form; already fetched aggregate history remains exportable. Bing’s source query/page sets are weekly top rows, with separate daily site totals across search verticals. Dates retain the source’s calendar label; absent rows never imply measured zero.


### Slack and Teams reports

In a site's Settings, open **Chat reports**. Only the owner connects a destination or
sets a daily, weekly or monthly report; administrators and analysts can select an
owner-connected destination in their site's traffic-alert form. Reports use the
site's time zone and optionally a saved segment. The settings log records each
test and scheduled delivery, including authorization failures and uncertain
results; a period is attempted once and never automatically resent.

For Slack, create your Slack app with the bot scope `chat:write` only, configure
`SLACK_CLIENT_ID` and `SLACK_CLIENT_SECRET` as installation secrets, and register
`<installation origin>/api/vane/chat/slack/callback` as its OAuth redirect. Enter
the channel ID, invite the app's bot to that channel, choose **Connect Slack**, then follow **Continue to Slack**.
Disconnect calls Slack's `auth.revoke` and erases the local sealed token; if Slack
does not confirm revocation the notice says so. Expired or rotated credentials
show as delivery failures: reconnect the app when necessary.

For Teams, create a workflow that posts an Adaptive Card when a webhook request
is received. Enter its webhook URL under **Connect Teams**. Vane seals the URL
and never displays it again. A successful response means **accepted by workflow**;
it does not prove the workflow posted to its channel. Both integrations receive
only aggregate figures and a private filtered dashboard link, with no visitor
records. Connection credentials and schedules are excluded from history archives.

For Nook, create a scoped integration token under **You → Team → Integration tokens**
(Nook NOOK-079), bind it to your channel and paste its origin, conversation ID and
token in Vane’s Connect Nook form. Vane seals the credential and never archives it.
Weekly reports and alerts carry one stable idempotency key per message. Disconnect
erases the local credential; revoke it in Nook to end its authority there.

REPORT-002 remains partial:
and owner-entered destination URLs await Base's resolved-address/pinned egress
door. Today these URLs must be public HTTPS names/address literals, without URL
credentials or redirects, under API-002's host rules.

### Recover Plausible definitions

Moving a company with its agent? [Move from Plausible](docs/move-from-plausible.md) brings the whole dated export and revenue across. The form below recovers goal definitions and reads one period.

Open a site's History, then **Recover Plausible definitions**. Upload the dashboard
ZIP and label its selected period with a date inside that period, or use a Stats
API or Enterprise Sites API key for the fixed official `https://plausible.io`
endpoints. The key is used for that read only, without redirects, and is never
saved or included in the import journal or archives. Only the owner can read
from Plausible. Preview and apply the sanitized definition summaries through
the existing reviewed import journal; undo removes those source rows.

Recovered definitions name their source. A name with no confirmed trigger stays
in **Needs completion** until matching live evidence arrives or a person
completes it. The owner or an analyst can prepare native goals and property
names; the owner reviews the exact paths, thresholds, property conditions,
events and currencies under Approvals before collection uses them. Approved
source definitions add chart annotations. Approval is a settings change and
is kept when a historical import is undone.

Plausible exports and APIs expose no funnel definitions. Paste two to eight
recovered goal display names, in order, to prepare a native funnel. It counts
live visits after approval; source summary counts cannot reconstruct historical
steps. Existing Matomo goals use the same guided rebuild.

Enable **Keep Plausible and Fathom tracking calls counting** in Collection settings before adding
`vane.js`. While Plausible's own script is still on the page, both products count each call. Queued and later Plausible event calls, properties,
revenue and the `plausible-event-name=…` and `plausible-event-name--…` class forms
use the native collection rules. Fathom's `trackEvent` amount uses minor units
(`_value: 4999` is 49.99 in the site's currency). This is a partial cut-over:
init properties, routing, automatic events and download-extension replacement map to native collection. The incumbent call-site scan and rewrite drafts remain `IMPORT-008` gaps. GA4 and Fathom definition
imports inherit the definition rules when their import clauses ship.

Plausible traffic history imports through the same reviewed ZIP form, or **Read Plausible history and definitions** for a source-local API date. CSV breakdowns keep their exported-period totals under the selected label date; the visitors series retains its actual dates. API reads preserve source percentages, durations and revenue currencies. Each reviewed request holds up to 500 report rows (and API reads up to 25 custom properties); choose a smaller period in Plausible for a larger export and repeat API reads for other dates. Keep choosing **Apply import** until complete; **Continue undo** finishes a batched reversal. Source reports remain separate from native totals and never reconstruct visitor journeys.
