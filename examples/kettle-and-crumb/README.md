# Kettle & Crumb

Kettle & Crumb is a fictional independent Auckland bakery with online orders
and counter pickup. Its wholesale kitchen delivers to 40 cafés before opening
time. The wholesale coordinator needs the café enquiry report, while the owner
handles collection approvals, team access, and backups.

From a Vane checkout, add the business profile and start the installed app.

```sh
cp examples/kettle-and-crumb/vane.profile.json src/vane.profile.json
rer dev
```

The profile applies to the installed Lobby, sign-in and analytics app. The
burnt-clay accent and copy identify the bakery. **Sales channel** is a site
setting, stored as `config.category` in proposals, site records and archives.
Use `Retail`, `Wholesale` or `Catering`. Search for a channel in **Your sites**
and download the matching site list as CSV. A new site's proposed collection
excludes `/account` and `/staff` and their descendants. The form shows the four
paths before submission. The command API supplies them when `excludePaths` is
omitted. An explicit empty list overrides them. Approved settings travel with
data and existing sites can change them through their normal approval.

## Rehearse with two sites

1. Finish owner setup and prepare and approve the two sites below. The example
   uses reserved domains. Use your local collector or import fixture for
   activity, and use real DNS only for a real installation.

   | Site | Origin | Sales channel | Goal |
   | --- | --- | --- | --- |
   | Shop and pickup | `https://shop.kettle.example` | Retail | `order=/thanks` |
   | Café enquiries | `https://cafe.kettle.example` | Wholesale | `enquiry=/thanks` |

2. Invite the wholesale coordinator through **Menu → Team** with the Viewer role
   and only **Café enquiries** ticked on a mail-enabled installation. For a
   local rehearsal, [give the member persona that site](../../docs/approvals.md#rehearse-locally). Verify the wholesale report and CSV, then open
   the retail report by direct URL and confirm access is refused.
3. Export the site list and take an installation backup. Restore into an empty
   checkout with the same seed version and profile. Use the
   [backup instructions](../../docs/history.md#choose-an-export) for the file
   types and the [upgrade guide](../../docs/upgrading.md) for a seed update.
   Compare the two categories, approved exclusions, dates, and report totals.
   After a CLI restore, [verify the scoped Viewer grant locally](../../docs/approvals.md#verify-a-restored-local-grant).
   On a mail-enabled destination, sign in separately as both people and check
   the same boundary before switching the tracking script or team over.

With the profile in place, stop dev, build the Worker and run the focused
example checks:

```sh
rer dev --stop
rer build
pnpm exec playwright install chromium
VANE_PROFILE_SMOKE=kettle-and-crumb node --test tests/business-profile.test.mjs
```

To remove the example presentation in a test checkout, remove
`src/vane.profile.json` and restart. The approved site settings are part of
the data. Commit the profile alongside your own business code when adapting a
real copy.
