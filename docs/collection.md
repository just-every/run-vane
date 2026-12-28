# Collection and coverage

Vane records accepted page loads for the paths you approve. A goal is a load of its configured path. Reports show recorded counts, with the previous period alongside them. A pageview is one accepted page load. A visit is a run of page loads from one visitor with no gap over the site's visit timeout, 30 minutes by default, so it can hold several pageviews.

## What is collected

The script sends the page path, the referring hostname, the UTM fields, the `ref` or `source` parameter, the query parameters the site keeps, a fresh event ID and consent state. Analytics stores no IP address, user agent, visitor ID, page title, full URL or arbitrary properties. By default, the script uses no cookies or browser storage. Owner sign-in data is separate.

Every page of the site is collected unless you list paths to include (then only those) or to exclude. Before storage, path segments holding an email address, a UUID, six or more digits in a row or a long token become `:email`, `:uuid`, `:number` or `:token`, and your rewrite rules (such as `/orders/*=/orders/:id`) group the rest. The page's hostname is stored beside its path and must be one of the site's origins.

Query strings are dropped except the five UTM fields, `ref`, `source` and the parameters you choose to keep; a kept value that looks like an email address, a phone or account number or a web address is dropped. In the UTM fields, `ref` and `source`, dates (`week-2026-12-07`) and hexadecimal labels of 8 to 64 characters (`a3f9c2d1`, `41234567`) are kept. Eight bare digits can also be a local phone number, so never put a visitor's number in a link. Vane counts each page load whose tag it removed, by field and day, and keeps the page load. `gclid`, `fbclid` and `msclkid` only mark a paid click. A visit's source is its `utm_source`, else its `ref` or `source` parameter, else the referring hostname; no referrer becomes `direct`. Campaigns come from `utm_campaign`.

Each page load also gets a channel (Direct, Organic Search, Paid Search, Organic Social, Paid Social, Email, Referral, AI Assistants, Affiliates or Display) from its source, `utm_medium` and paid-click flag; the methodology page lists the rules and source lists. A referring page is kept as its hostname and path, without its query; webmail referrers are grouped as `webmail` and their addresses are never kept. Referrer domains and Android app referrers report under named sources from the list on the methodology page (`news.ycombinator.com` as Hacker News, `app.slack.com` and `android-app://com.slack.android` as Slack); an unlisted referrer keeps its own domain, and **Source grouping rules** in a site's settings (approved like any change) name your own, such as `brewblog.example=Brew Blog`. The report's channel, source, referring-page and UTM tables count each visit under its first page load.

A page view is never lost over its referrer or its properties. Vane counts it without the part it cannot keep:

- **Referrer:** a web page or an Android app, such as `android-app://com.google.android.gm/`. An app outside the named sources reports under its package name. Anything else, such as `about:client`, is left out. The page view then counts under its tags or the `source` it was sent with, else as `direct`.
- **Properties** (`data-prop-plan="pro"` on the script, or `vane('pageview', {props: {plan: 'pro'}})`): up to 30, with names of 1 to 40 lowercase letters, digits, `_` or `-` and values of 1 to 100 characters or a number. Any other property is dropped and the good ones stay. The report counts the dropped ones under **Coverage and collection limits**.

The script leaves an email address in a property in the browser. The collector and the events API refuse a page view that carries one, and a custom event with a property Vane cannot keep, and say why.

## Batch collection and raw history

`POST /api/vane/collect-batch` accepts `{"events":[PAGEVIEW,...]}` containing
1–1000 normal collector records, each with its own event UUID and `siteId`. The
whole UTF-8 body may be at most 512 KiB (524,288 bytes); each serialized record has
the ordinary 8,192-character limit. Each record follows the same origin,
collection, consent and privacy rules as `/api/vane/collect`. The request supplies
shared visitor metadata; payloads cannot supply trusted IP, user-agent or
Cloudflare fields.

One batch may hold at most 500 different page loads (by site, page, source,
campaign and the other stored fields; repeats of the same page load do not count
again) and 5,000 properties in all. A larger one answers 413 with `batch_size` and
records nothing: send it as smaller batches. That keeps one request to about
42,000 database rows, plus five to ten for each goal a page load reaches under
your own rules. In a local run, 1,000 loads of ten pages wrote about 7,400 rows. Vane's
own script sends each page load by itself and never meets these limits. To limit
how many requests one address may send, put a Cloudflare rate limiting rule on the
collection paths, `/stats/*` and `/share/*`; Vane does not add one.

Validation rejects the whole batch if a record is malformed or refused, naming
its zero-based `index`. No pageview, goal, property or visitor salt is created by
that failure; an existing exclusion counter may record the refusal. DNT/GPC and
field-free coverage counts keep their separate rules. Valid records commit
atomically with their dependent writes. A compatible repeated ID admits one
pageview, including concurrent retries and repeats within a batch.

Success is HTTP 202 with `atomic: true`, an `accepted` count of new records and
ordered `results`. New results have status 202 and `accepted: true`; compatible
duplicates have status 200, `accepted: true` and `duplicate: true`. The single
collector keeps its existing response. Batching adds no multiplier: every accepted
pageview has its own real raw row and UUID. Authenticated Events API budgets are
unchanged.

Raw storage shares repeated site, visitor-digest and context values and packs
canonical UUIDs and digests losslessly. The `vane_events` logical view still
exposes every original event, field and timestamp. Retention and erasure remove
those rows and their derived contributions. Logical history archives preserve
the events; restore rebuilds physical references and derived analytics.

Unfiltered native whole-day reports use exact materialized visit and performance
facts. Hostname restrictions, partial historical cutoffs and visit/segment/search
filters reconstruct visits from their actual restricted raw event sequence.
Materialization changes neither recorded counts nor visit definitions. Storage
and full-scale latency remain workload-dependent and unproven; see
[collection scale](collection-scale.md).

## Consent and browser signals

With **Count declined consent** on (consent-required sites only), a page load without consent sends one empty count, so the report can show the declined share; page loads refused on an excluded path are counted the same way. Each count holds only the site, the day and the reason. It needs the script on the page before the visitor answers: a page that loads the script only after a yes counts no refusal.

Choose **Consent required** or **Consent not required** in collection settings. Which one applies is your company's legal choice. For consent-required sites, load the script only after consent and set `window.vaneConsent = true` before it runs. To count page loads without a yes as well, load it at once and set `window.vaneConsent` from the saved answer. Vane does not send the page by itself after a later yes, so have the banner then call `vane('consent', true)` and `vane('pageview')`.

Unique visitors are counted without cookies. For each page load the Worker hashes a random daily salt with the site ID, the visitor's IP address and user agent; it stores only the hash, never the IP address or user agent. Each site's salt rotates at midnight in the site's time zone (set in **Settings**) and is deleted after 24 hours, so a visitor cannot be followed across days or sites. A range of several days shows the sum of its daily unique visitors. Reports use the site's local dates.

To stop counting your own visits, open any page of your site with `#vane-ignore=on` in each browser you use. The script stores a single `vane_ignore` flag in that browser, holding no identifier, and counts nothing there; `#vane-ignore=off` removes it. The script itself reads the address, so on a site that loads Vane only after consent, agree there first. Nothing on the page shows that it worked. Later visits from that browser appear as `own-browser` under Coverage. The other storage exception is the random first-party identifier used when the site enables consented visitors and the visitor explicitly grants analytics consent.

Do Not Track and Global Privacy Control stop collection. To see how much traffic sends either signal, turn on **Count privacy signals** in a site's settings and, after approval, copy the updated snippet: it adds `data-count-signals`, and each signalling page load then sends one count that carries no path, source, campaign or identifier. The report shows the count and its share beside the other coverage limits. Settings and the installation's public `/methodology` page state Vane's stance under the CCPA/CPRA and the other US state privacy laws. Blockers, consent exclusions and unlisted pages are invisible to the report. Vane does not measure complete traffic coverage.

## Script readiness and consent changes

Listen for `vane:ready` on `window` before loading the script. Vane fires it once when configuration succeeds and the tracking API is ready, before it runs queued calls or sends the automatic pageview. The browser’s script `load` event can fire while configuration is still pending. Failed configuration, privacy blocking and sampling out a page produce no ready event. Readiness confirms initialization only. A new pageview is accepted when the collector returns HTTP 202.

With `data-manual`, call `vane('pageview')` for the current page or `vane('pageview', {url: '/pricing'})` for a route you choose. Calls made before the script loads can wait in `vane.q`. In automatic mode Vane sends the initial view itself, and events called earlier follow it. With `data-manual`, call `vane('pageview')` before the first event.

Call `vane('consent', false)` to withdraw consent, or dispatch a `vane:consent` event on `window` with boolean `detail`. Withdrawal clears the consented identifier and cancels pending views and events, including the initial automatic view if it is still waiting. It cannot recall requests already sent. Sites that do not require consent can still record new anonymous views.

After a new grant with `vane('consent', true)`, send a fresh manual pageview or navigate normally in automatic mode. A grant never replays discarded calls or links them to the new visit.

### Count clicks only after a manual view is accepted

With `data-manual`, pass `onAccepted` alongside any `url` or `props` in the pageview options. Vane calls it once with no arguments after the collector confirms **that call** with HTTP 202 and `accepted: true`, provided the view is still current and allowed. Neither `vane:ready` nor completion of the pageview promise confirms acceptance.

Vane skips the callback for duplicates, failed or refused requests, missing required consent and sampled-out loads. If you withdraw consent or request a different route while a view is pending, the old view's callback stays silent. Events you explicitly send while waiting still follow the usual queue and consent rules.

Put the queue stub and first call before your site's deferred script, replacing the script address and site ID below. The stub queues the callback with the view and returns no promise. Passing `url: location.href` captures the route even if it changes before the script loads. The button works throughout, and earlier clicks never enter Vane's queue.

```html
<button id="choose">Choose plan</button>
<script>
  window.vane = window.vane || function () {
    (vane.q = vane.q || []).push(arguments)
  }
  const button = document.querySelector('#choose')
  const count = () => vane('Choose')
  function showPage() {
    button.removeEventListener('click', count)
    vane('pageview', {
      url: location.href,
      onAccepted() {
        button.addEventListener('click', count)
      }
    })
  }
  window.addEventListener('popstate', showPage)
  showPage()
</script>
<script defer src="https://analytics.example/vane.js" data-site="YOUR_SITE_ID" data-manual></script>
```

Call `showPage()` once per new route, including after your router calls `pushState`. The `popstate` listener handles Back and Forward. If consent is withdrawn, remove the click listener when you call `vane('consent', false)` and call `showPage()` again after a new grant.

## Sampling

Choose 10%, 25%, 50% or 100% of eligible loads. Report counts are observed counts; they are never scaled into estimates. The report's **Coverage and collection limits** shows the configured sample rate and consent mode.

Imported activity has unknown consent and sampling. Vane keeps those values unknown.

## Reading changes

Every report compares the selected period against its preceding period. The default is the current seven days, today included, against the seven before. Days are the site's own, in the time zone chosen in its settings (UTC if none was chosen). The **Weekly explanation** gives both counts and the difference, with evidence tables below.

Changes in recorded activity alone do not establish why people acted. Pageviews are page loads and visits are runs of them, rather than people. Non-browser senders can spoof the public collector. There is no fixed daily page-load admission ceiling. History publishes the D1 store capacity and every app page warns from 80%, naming a shorter raw retention window or scheduled warehouse export. Full-volume and dashboard latency proof remain pending; see [collection scale](collection-scale.md).

## Change collection settings

Open **Settings**, edit **Collection settings** and select **Prepare settings change**. The owner reviews the proposal in **Approvals**. Changes take effect after approval. Keep paths and labels public and free of personal identifiers.
