# Customize an installed Vane app

Work in your own checkout and start with `rer dev` as described in
[Run locally](RUN-LOCALLY.md). The public Run site and the installed app use
separate URLs. Verify your changes at the installed app's `RER_READY` address.

| What you want to change | Configuration |
| --- | --- |
| Installed name and primary color | `src/branding.json` uses `name` and `primaryColor` (`#rrggbb`). The name and accent appear in the Lobby, sign-in, setup, dashboard and default shared or public reports. For initial setup, `APP_NAME` and `PRIMARY_COLOR` in setup answers are another way to set these values. |
| Copy people read | `src/vane/customization.json` accepts `sitesIntro` or `sitesDescription` for the Your sites introduction and `reportDescription` for an introduction on public stats and shared reports that use the installation brand. |
| New-site raw retention | Set `newSiteRetention` to one of the [retention choices](docs/adapt-vane.md#set-a-new-site-default). |
| Site category | Add `siteCategory` with a `label` and an `options` array of distinct plain-text values up to 60 characters. |
| New site reporting time zone | Set `defaultSiteTimeZone` to an IANA name such as `America/New_York`. The form starts with that value and lets the operator choose another. A `site.create` proposal without `timeZone` uses the configured default. |

The customization file starts as `{}`. Vane normally prefills the new-site form
from the browser's time zone, with UTC as the fallback for commands and forms
without a time zone. Existing sites retain their saved time zones when you add or
change the default, or omit the time zone from a settings proposal. Reporting days
and chart buckets follow each site's time zone.

With a category enabled, prepare a site from **Your sites → Add a site**, or
prepare a change from the site's **Settings → Collection settings**. The owner
reviews the category and approves the proposal as usual. For command clients,
pass `siteCategory` in `input` or `input.config` alongside the site settings.
Omitting it leaves an existing value in place. Select **Uncategorized**, or pass
an empty string, to clear it. A previously saved value remains available on its
site if you remove that value from the option list.

Search the **Your sites** list by name, origin or category. The owner can use
**Download matching sites as CSV** with the current search. The file contains
`id,name,origin,category` in date-added order, with a blank category for
unclassified sites. Each download is recorded in the audit history. Use a site
or installation archive to move data into another installation. Both formats
preserve the category, even if the destination has a different option list.
Removing the profile leaves saved categories visible and searchable. Enable the
field to offer new category choices and export the site directory as CSV.

Restart `rer dev` after changing the configuration files. Use a fresh checkout
to try the [Northwind Freight example](examples/northwind-freight/README.md),
which has ready-to-copy configuration and a local acceptance check. The generic
seed's run site, deploy identity, tracking script and API names still identify Vane.
Use the existing [agency branding](docs/agency.md) controls when a client needs
its own report brand within one installation.

Before committing an adaptation, stage its files and refresh the edition source
lock. Inspect the changes, regenerate the lock, and check it from the checkout:

```sh
node scripts/edition-authoring/cli.mjs changes
node scripts/edition-authoring/cli.mjs lock
node scripts/edition-authoring/cli.mjs check
```

Include the refreshed `sources.lock.json` with the adaptation.
