# Adapt Vane to your business

Start from a Vane checkout on your own working branch. Follow the
[local launch guide](../RUN-LOCALLY.md) to verify the generic seed first.
Use a fresh checkout or separate worktree for your business profile so its
local owner and data are separate. The
[Northwind Freight example](../examples/northwind-freight/README.md) has
ready-to-use configuration files and a test.

## Set the installation identity

Set `name` and `primaryColor` in `src/branding.json` before the first
`rer dev`. The color is a six-digit hex value. Setup uses this file for its
local defaults. Explicit `APP_NAME` and `PRIMARY_COLOR` answers to
`rer setup` write back to that file. Use the existing `rer-setup.json` manifest
for setup answers.

The installed Lobby, sign-in, setup, analytics rail and report titles use this
name. The installed analytics theme uses the accent for focus, active icons and
charts. Set `name` and `short_name` in `public/manifest.webmanifest` for the
browser's installed app name. The swallow artwork,
the public run site and technical identifiers such as `/vane.js` belong to
Vane. An agency mark and accent take precedence on the reports they cover.

Set `sitesIntro` in `src/vane/customization.json` to give users a short
description on **Your sites**. Set `reportDescription` for public and shared
reports that use the installation brand. These files are build inputs. Restart dev
after changing them. Keep passwords, tokens and owner emails out of them.

## Add a website category

Set `siteCategory` in `src/vane/customization.json` with a `label` and
`options` array. Use distinct, stable option labels of up to 60 characters of
plain text. **Add a site** and **Collection settings** show an optional
selector. Administrators can prepare a value and the owner approves it as
part of the site proposal. For the [command protocol](commands.md), send
`siteCategory` with the other site settings. Send an empty string to clear
it. Omitting it from a settings update preserves its current value.

**Your sites** displays the saved value and searches it alongside the site
name and origin. The owner can download the matching sites as CSV when a
category profile is configured. The scoped sites API returns it at
`config.siteCategory`.
Under the site's **History**, use **Download site archive**. The value is in
`payload.site.config_json`, which is a JSON string. The installation archive
also carries it in each site record. These are the archive formats for site
configuration. Report CSVs and ZIPs export analytics.

The category lives in the existing site configuration, so older sites need
no migration. If an imported site's category is missing from the destination's
profile, Vane still displays it and can find it in search. In **Collection
settings**, keep the saved category, clear it, or pick an available option,
then submit the change for owner approval.

## Set a new-site default

Set `newSiteRetention` to `"30"`, `"90"`, `"365"`, `"13m"`, `"25m"` or
`"forever"` in the same file. **Add a site** opens with that choice, and a
`site.create` command without a retention value gets the same default.
An explicit value takes precedence. A site settings update that omits retention
keeps the site's approved window. Apply retention from **History** through
**Apply retention**. Set `defaultSiteTimeZone` to an IANA time zone to
prefill new-site proposals. Existing sites keep their approved time zone.

For a different extension, follow the existing path through
`src/vane/views/settings.ts` for forms and the list,
`src/vane/commands.ts` and `src/vane/privacy.ts` for authorization and
validation, `src/vane/views/approvals.ts` for the review, `src/vane/overview.ts`
for search, and `src/vane/transfer.ts` and `src/vane/archive.ts` for site
transfer and full history. Site settings travel in `vane_sites.config_json`.
Follow [the agent instructions](../AGENTS.md) to verify and lock source edits.
