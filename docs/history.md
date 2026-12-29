# Back up and restore

Your analytics history stays portable. Vane can import history from Google Analytics, Plausible, Umami and other products, undo an import, download an installation archive and restore into an empty installation.

## Import and undo

Open a site's **History**, choose an **Analytics document**, and select **Preview import**. Preview writes nothing. Check the rows and fingerprint under **Review import**, then select **Apply import**. See [Move in from Umami](umami-import.md) for the supported JSON and limits.

The **Import journal** records approval, checkpoints and committed records. **Undo import** removes that import's unchanged contributions. Repeat apply or undo while processing remains. Imported consent and sampling stay unknown.

## Fathom Analytics

In Fathom, open the site's **Custom Export**, choose **Pageviews**, and set
date grouping to **Daily**. Leave dimensions empty for site totals, or select
breakdowns such as Page, Referrer, UTM Campaign, Country or Device Type.
To bring over historical conversions, export **Events** separately. Include
**Event Name** for a per-event breakdown and select **Completions** and
**Unique Completions** to bring both counts. Download each CSV
as described in [Fathom’s export guide](https://usefathom.com/docs/features/exporting).

In the matching Vane site's **History → Import a document**, upload the CSV,
select **Preview import**, then **Apply import** after checking the dates and
counts. The limit is 500 data rows and 2 MB per file. Use smaller date ranges
for larger exports. Choose the same cut-over date when reimporting overlapping
ranges. Select all the measures you want to keep in one export per breakdown.
Exact duplicates count once. If groups collide during redaction, Vane reports
the conflicting row. If a new file changes an imported group's measures or
values, undo the earlier import before applying the replacement.

Dates retain the export's local calendar day. Counts and breakdowns appear
under **Imported Fathom reports** with unknown coverage. Fathom's site visitors
and page uniques have different denominators in page reports, so Vane keeps
both. Bounce rate and time on site use Fathom's definitions.
[Fathom metric definitions](https://usefathom.com/docs/start/measurement)

Vane keeps redacted page paths and referrer hostnames. It discards page origins, query strings,
fragments, referrer URL details and legacy goal codes. An unsupported column
stops the review so you can adjust the export.

After applying a named event export, use **Recovered definitions** in
**History** to prepare each event name that Vane supports as a live goal.
An export carrying event values provides a revenue goal for review. Confirm
its currency before preparing it. The owner approves the goal in **Approvals**.
Counts remain in the historical source reports. The **Download Dashboard**
ZIP contains period summaries. Use **Custom Export** for dated history.

**History → Import Fathom CSV** also accepts traffic, a breakdown and named
events in one review. For undated dashboard CSVs, export one day, unzip the
download and enter the source date. Upload `Summary.csv` as traffic,
`Events.csv` as events or one breakdown at a time. Vane divides `_value`
and cents columns by 100. For a plain Value or Revenue column, select the
units shown in the CSV. Enter the currency when monetary rows omit it.
A pageviews-only breakdown can combine different referring URLs from the
same hostname. If the rows contain counts or rates that cannot be added,
Vane asks for a pageviews-only export.

## Whole event exports

For a complete Umami `website_event` CSV, Simple Analytics data-point CSV or
PostHog `$pageview` JSON Lines export,
use the checkout's streaming command instead of splitting the file by hand.
It reads RFC 4180 CSV (including quoted commas and multiline fields) or JSON
Lines in bounded pages and uses the same owner-only preview, fingerprint, apply and journal doors
as the History page. No new provider credentials or API keys are used.

Save the `Cookie` request-header value from your signed-in installation in a
private file readable only by you. Treat it as a sign-in credential. Keep the
source export, session file and review directory outside the checkout.

```sh
node scripts/import-export.mjs preview \
  --origin http://127.0.0.1:8787 \
  --site YOUR_SITE_ID --cutover 2024-03-15 --format umami \
  --input /private/website_event.csv \
  --cookie-file /private/vane-session.txt \
  --review-dir /private/vane-review
```

Use `--cutover 2024-03-15 --format simple` for a Simple Analytics export. Its header must include
`added_iso`, `path` and `uuid`. Umami requires `event_id`, `created_at`,
`url_path` and `event_type`; custom events must already have approved native goals.
All formats use the same field rules as the document importer.

For PostHog use `--cutover 2024-03-15 --format posthog` and a UTF-8 JSON Lines file: one complete
`$pageview` event object per line, with `uuid` (or `id`), `event`, `timestamp`
and `properties`. Blank lines, CRLF and an initial UTF-8 BOM are accepted; the
last line need not end with a newline. Select pageviews when exporting: other
event types are refused by the existing preview door. A JSON array or a
`{ "results": [...] }` API response is still a document import; this streaming
command expects JSON Lines, not an API response or CSV.

Each preview request contains at most 500 events and 2,000,000 document bytes;
an oversized single row or malformed JSON stops preview. Only the UTC day,
kind, redacted path, source and campaign survive, with hashed event identity
for deduplication. Person/session/device IDs, IPs, titles, full URLs and other
properties are dropped by the ordinary server importer. If preview stops on a
later page, its incomplete manifest cannot be applied.

Preview publishes no analytics. The review directory holds only sanitized
records, discard counts, fingerprints and checkpoints, with private file
permissions. Inspect its manifest and page documents before applying. Raw event
IDs, session IDs, page titles and original upload bytes are never copied there.
The source file's hash binds a resumed preview to the same bytes, format, site
and installation; changing any of those requires a new review directory.

```sh
node scripts/import-export.mjs apply \
  --review-dir /private/vane-review \
  --cookie-file /private/vane-session.txt --yes
```

Repeat the same command after an interruption. Each reviewed page keeps its
ordinary import job; a lost response resumes that job and cannot count its events
twice. Errors stop the command without automatically retrying. If the site's
settings change, the server refuses stale fingerprints: preview again into a new
review directory. Jobs remain visible in History and use the ordinary journal
and Undo import action. The command does not provide a single whole-file undo.

The public-door test exercises interrupted preview and application with complete
multi-page Umami, Simple Analytics and PostHog files, matching totals, unknown
coverage, identifier absence and ordinary undo. PostHog also exercises a lost
apply response, repeated source IDs across pages, malformed and oversized rows.
The separate `tests/import-scale.journey.mjs` exercises two million distinct
Umami rows through the real CLI and Worker, interrupting both preview and
publication after one million rows, including a lost committed response. It
checks exact published day and page totals, unknown coverage and identifier
absence throughout custody, with the CLI heap limited to 128 MiB. The manual
**Import scale** workflow runs independently of push Verify; a full-scale claim
requires a passing run on the exact committed candidate, cited in its landing
report. Small fixtures do not substitute for this publication proof.

Publication uses bounded batches under the measured D1 request budget. Reviewed
fingerprints, authority fences, ordinary journals and per-job undo still apply.

For Plausible's dated export and Stats API answers, see [Move from Plausible](move-from-plausible.md).

## Google Analytics source documents

`IMPORT-002` currently supports owner-uploaded daily source reports, with preview, exact-fingerprint approval, resumable application, journal and undo. The same reviewed import also accepts connected read-only Google reads, described below. Uploaded documents must never contain OAuth codes or tokens.

For the whole move, including what to export and how to read the first weeks, see [Move from Google Analytics 4](move-from-google-analytics.md).

A GA4 CSV with a date in every row works as it was exported from Explore or a Reports Builder sheet. Wrap its text in JSON, because the file does not name its property:

```json
{
  "format": "vane-ga4-csv/1",
  "property": "properties/123",
  "time_zone": "Europe/Lisbon",
  "currency": "EUR",
  "columns": { "Sessões": "sessions" },
  "csv": "date,Sessões\n20250901,12\n"
}
```

`columns` is only for headings Vane does not know. Name the Data API field, or `skip`. Exact duplicate rows, repeated headings and totals rows are left out and counted. Labels that look personal are kept as `(withheld 1)`. If skipping a column leaves several rows with the same date and labels, the file is refused, so export it without that column. A file whose figures differ from days already held is refused until you undo the earlier import. After an undo the same file can be reviewed and applied again.

For GA4, wrap complete [Data API `runReport` responses](https://developers.google.com/analytics/devguides/reporting/data/v1/rest/v1beta/properties/runReport) and optional [Admin API key events](https://developers.google.com/analytics/devguides/config/admin/v1/rest/v1beta/properties.keyEvents/list) in JSON:

```json
{
  "format": "vane-ga4-history/1",
  "property": "properties/123",
  "from": "2025-09-01",
  "to": "2026-09-30",
  "reports": [],
  "keyEvents": []
}
```

Replace `reports` with your actual source responses, each including a `date` dimension, its headers, all rows and `rowCount`. Dates use the source property's local calendar and the inclusive range above. Each report grouping stays separate; preserve `metadata.currencyCode` for money and `metadata.timeZone` when provided. Incomplete report pagination is refused. Upload at most 20,000 sanitized GA4 report rows and 8 MB in one document; split larger exports into separately reviewed documents. Empty documents are refused.

GA4 users can span days and devices; they differ from Vane's daily cookie-free visitor estimates. Session and engagement rules remain GA4's, with bounce and engagement rates retained as fractions between 0 and 1. Source sampling, thresholding, restrictions and data-loss flags stay on the rows. The reports retain their source dimensions and metrics, never become invented visits, and do not add to native Vane totals. Any viewer can leave imported data out of a view with `imported=off` (the dashboard, a shared link, CSV tables, `/api/v1/stats` and `include.imports: false` on `/api/v2/query`), and an import by another source skips the days an earlier source's import already holds, listing them in its preview and journal. The reviewed cut-over date, live-data precedence, imported source labels and owner-only parallel comparison follow the rules under [Declaring a cut-over date](#declaring-a-cut-over-date).

Admin key events retain their event name, source property and counting method. They appear under **Recovered definitions**, awaiting a matching accepted native event or an explicit completion. A definition still needs the owner's ordinary proposal approval before it changes live counting. A source count never establishes a trigger.

For a dated Universal Analytics archive, use:

```json
{
  "format": "vane-ua-csv/1",
  "property": "UA-123-1",
  "from": "2024-01-01",
  "to": "2024-01-31",
  "currency": "USD",
  "csv": "Date,Page,Users,Sessions,Pageviews,Bounce Rate,Revenue\n20240101,/pricing,10,12,20,25,49.99\n"
}
```

Use an unformatted daily CSV with a `Date` column; period-only summaries do not establish daily dates. UA bounce rates remain percentages and duration metrics remain seconds. Money needs its source currency. Personal-looking labels, query strings, unsupported columns and paths outside the site's approved privacy settings are refused before custody. Open a site's **History → Import a document**, upload the JSON, review the source definitions and apply it. Undo removes imported rows while keeping their journal and any separately approved native settings.

## Download an archive

In **Data history**, select **Download installation archive**. The analytics archive contains every site's analytics, proposals, deletion journal and import custody. It excludes authentication.

Keep archives private. Checksums detect corruption; accept only your own archives.

## Restore an archive

Sign into an empty analytics installation. An installation that Run Edit Run set up for a company counts as empty while its only site is the first one Vane made from the company's website and nobody has changed it: the restore replaces that site with the archive's sites, keeping each site's ID, so the script tag already on a website keeps working. Once anyone adds a site, approves a change or records a page load, or any site has been deleted, restore refuses. In **Data history → Restore an installation archive**, select the **Installation archive**. Supply a later export under **Later journal (optional)** when one exists, then select **Restore archive**.

An old archive is refused when the supplied later journal records a later deletion. A fresh installation cannot know about a journal you omit. Browser transfer is limited to 10 MB or 50,000 rows.

For larger installations or recovery of agent decisions, use RER's installation archive.
The browser archive leaves out the agent decision journal. Freeze approvals and retries, preserve
both histories and [reconcile site rules and decisions](../OPERATIONS.md#reconcile-site-rules-and-decisions-after-a-restore)
before returning a restored installation to use.

```sh
rer dev --stop
rer export --output exports/installation.rer
```

Copy the archive into the `exports/` folder of an empty destination checkout. There, after `rer install`:

```sh
rer import --input exports/installation.rer --yes
```

These installation archives also carry access-control records, suspend local development identities, exclude sessions and secrets, and preserve migration history. The keys of your connections are in them, locked with the installation's `SESSION_SECRET`: keep `.dev.vars` with each archive, or every connection must be entered again. Team members need a new invitation after a restore, checkout webhooks a new secret, and agents you let in with your own key a new key.

When you restore anything but the newest archive, supply a later one with `--journal exports/later.rer`. The restored copy then keeps what ended in between: erased addresses, unsubscribes, mail stops, deleted alerts, notes, share links, webhooks and connections, revoked keys and secrets, stopped and paused agents, answered requests, and access that was taken away. What a site may collect, its consent, retention and public page follow the later one too. An archive from before a site or its history was erased, or before another owner took over, is refused: restore the later one alone. [OPERATIONS.md](../OPERATIONS.md#what-a-later-export-keeps-ended) lists every kind. Without `--journal` all of them come back. Reports and messages that were waiting in the archive are not sent again.

Vane also refuses a pair that would separate site rules from their approvals.
Keep both exports and any interrupted copy. When the intact later export holds
the intended state, use `rer import --input exports/later.rer --yes` in a fresh
isolated folder. Never omit the journal to force the older backup through.
Never resume or reset an interrupted journal import. Leave that store stopped.
Even after an update, omitting or changing the journal can reopen answered
requests or undo an owner's edit.

A restored copy sends nothing to clients, other outside addresses, chat, webhooks or export buckets until its owner presses **This copy is the live one** at the top of the page. What comes due before that is listed as not sent and is not made up for. Your team's own reports and alerts go on. So you can look at a copy beside the original without anybody outside hearing from both.

[OPERATIONS.md](../OPERATIONS.md) has the whole order, with the proof that a copy works and the backup of a hosted installation, which you can restore on your own computer. It also gives the steps to restore onto Cloudflare. Those have not been tried on a real account. Keep archives and private settings outside source control.

## Retention and erasure

Choose 30, 90 or 365 days, 13 or 25 months, or as long as the installation exists in collection settings. **Apply retention** erases events older than the window and nothing on a keep-forever site. Vane erases nothing by itself: the time in the setting, and in the privacy text Vane writes for you, holds only if the owner applies retention regularly. A run erases one imported row; repeat until imported rows are processed.

The History page shows how full the store is against its capacity, D1's 10,240 MB database limit on Workers Paid (set `VANE_STORE_LIMIT_MB` to 500 on Workers Free). From 80% every app page warns and names the choices: a shorter retention window, or a scheduled export to your own bucket before you shorten it. Vane never drops or rolls up events to make room.

For a site's full history, select **Prepare history erasure**, then review and approve the permanent deletion as owner. Deletion retires affected import custody and records a deletion fence.

Someone who receives your reports and asks to be deleted: as owner, open a site's **Settings → Email reports → Erase an email address**. It removes the address from every site's subscriptions, past sends, mail stops and the audit history. Unsubscribing alone keeps it in the past sends. Archives made before still hold it, so restore one only with a later archive as `--journal`. Website visitors are never stored with a name or an address.

`rer reset --yes` destroys local state, and `.dev.vars` with it. Export and copy `.dev.vars` first if you need to retain them.

## Audit history

Owners and administrators can open **Audit history** from the sites page. It lists every proposal and approval, settings change, import and undo, archive download, restore, erasure, retention run, sign-in and change prepared through the agent command API, with who did it, when and to what. Entries hold identifiers and counts only, so erasing a site's history keeps them without the erased data, and they travel in the installation archive.

## Declaring a cut-over date

The owner may set a cut-over date in any history import form, or send `cutover: "2026-10-05"` alongside `siteId` and `document` to `POST /api/vane/import-preview`. Review shows the date and any normalized source dates that already have live collection. Apply the returned sanitized `carry` with its exact `fingerprint`; changing the date invalidates approval. Continue with the same carry until complete. The import journal records the date. To change it for records already imported, undo that import before reviewing it again.

For a dated import, reports include only source dates strictly before the cut-over. Any date with live collection uses live data alone, even if live data arrives after import. This uses each record's normalized date (source-local dates for aggregate reports; the existing UTC date for event imports). Imported source reports remain separate from native event totals. Report CSVs, Stats API answers and the whole-site ZIP use the same precedence. `imported=off` also leaves imported history out of the ZIP. Installation and site archives retain the complete imported records and date, so undo and transfer preserve the original history.

For a new preview, leaving the field empty selects the day after the last normalized source date. Review records that date before publication. Existing undated archives keep their recorded policy until the owner undoes and reviews the import again. Reports label each imported source, range and metric definition, and show its coverage as unknown. Every viewer can turn imported history off for the dashboard, comparison, shared/public report, CSV, Stats API and whole-site ZIP. The owner can use Compare a parallel run for a transient 14-complete-day Plausible comparison. In it, sources whose names differ only by letter case, such as `Google` and `google`, are one row that names every spelling; discrepancies name a cause only when owner-supplied evidence supports it, and unresolved causes remain explicit.

Every whole-export preview requires `--cutover YYYY-MM-DD`, reviewed once for the entire export, and resumes only with that same date. Only normalized source dates strictly before it appear in reports; live collection wins each overlap day. The command retains the reviewed date across every page, including duplicate source events across pages.

The streaming command saves each reviewed job ID. Continuations publish that immutable reviewed custody without uploading its source page again; they still require the same owner, fingerprint and exact reviewed site policy. After a policy change, review the source again before applying. A lost response can repeat the reviewed page safely without duplicating a committed record.

## Connect Google Analytics 4

In a site's History, choose **Connect GA4 read-only**. The deployment needs
`GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, with the installation origin and
`/api/vane/ga4/callback` registered as its callback. The scope shown before
connection is `https://www.googleapis.com/auth/analytics.readonly` only.
Approval is single use, bound to the current owner session and expires after ten minutes.

Choose a property from Google's Admin API list, then the first and last source
local dates, both inclusive. **Preview Google history** reads all Data API offsets
and Admin key-event pages before showing the ordinary reviewed import. Apply,
journal and undo are the same as uploaded documents. GA4 measures and independent
groupings retain their source definitions and never become native visitor totals.
Each review accepts up to 8 MB and 20,000 sanitized rows. Larger ranges require
separate reviewed documents; incomplete or changing source reports are refused.

Credentials are encrypted in this installation and never archived. Disconnect
removes local tokens first and asks Google to revoke the refresh token. Remote
revocation failures are shown honestly. A refused refresh visibly stops further
reads until a person reconnects Google, a sign-in only they can do. Only fixed official Google endpoints receive
credentials, property and dates; no collected Vane visitor records are sent.
