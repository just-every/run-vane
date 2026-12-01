# Northwind Freight

Northwind Freight is an invented, 60-truck carrier based in Columbus, Ohio.
It runs regional dry-van routes from Columbus and Dayton. Its commercial
team tracks quote requests, its recruiters track driver applications, and
its customer service team tracks portal usage. The example uses a teal
accent and starts new sites with 30 days of raw history, enough for the
team’s weekly reviews.

Run these commands from a fresh Vane checkout or worktree.

```sh
cp examples/northwind-freight/branding.json src/branding.json
cp examples/northwind-freight/customization.json src/vane/customization.json
cp examples/northwind-freight/manifest.webmanifest public/manifest.webmanifest
rer dev
```

Open the private `RER_OPEN` link locally and finish owner setup. On **Your
sites**, prepare **Careers microsite** at
`https://careers.northwind-freight.example`. Select **Driver recruiting** for
**Website role** and leave the defaults at **30 days** of retention and
`America/New_York` for **Time zone**. In **Goals**, enter
`driver-application=/drivers/application/thanks` to count visits to the
application confirmation page. Approve the proposal, then return to **Your
sites** and search for `recruiting`. An owner can select **Download matching sites as CSV**. Open the site's
**History** and download the site archive to see `siteCategory` and
`retentionDays` in the saved site settings. For a real website, use its own
origin and confirmation path and follow [Your first website](../../docs/getting-started.md)
to install and verify collection. The example domains are reserved for
illustration and require no external accounts.

Stop dev before running the automated check against the built Worker.

```sh
rer dev --stop
rer build
node --test examples/northwind-freight/{smoke.test,journey}.mjs
```

The test uses temporary local databases. See [Adapt Vane](../../docs/adapt-vane.md)
for the configuration contract and source map.
