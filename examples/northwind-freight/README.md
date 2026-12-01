# Northwind Freight

Northwind Freight is a fictional 60-truck carrier based in Columbus, Ohio. Its
office manages quoting, driver recruiting and a shipper portal across Ohio and
neighboring states. The office reviews reports in Eastern time, even when a
dispatcher sets up a site while traveling.

From a fresh checkout of this branch, apply both example files before starting
the local app. They contain public presentation and site defaults.

```sh
cp examples/northwind-freight/branding.json src/branding.json
cp examples/northwind-freight/customization.json src/vane/customization.json
rer dev
```

1. Open the installed app and confirm the local owner. Check the name and green
   accent in the Lobby and dashboard, and the freight-specific **Your sites** copy.
2. Prepare **Freight quotes** with `https://quote.northwindfreight.example` and
   **Business area** set to **Freight quotes**. Confirm the time zone starts at
   `America/New_York`, then approve the proposal as the owner. A second site might
   be **Careers** at `https://careers.northwindfreight.example` with **Driver recruiting**.
3. Search for `recruiting`. Open **Download matching sites as CSV** and confirm it
   includes the Careers row and its category. These example origins are reserved
   for documentation. A real site would need its installed tracking script to collect data.

For a repeatable check against the built Worker, stop dev first:

```sh
rer dev --stop
rer build
node --test examples/northwind-freight/journey.mjs
```

To return to the generic configuration in this dedicated checkout, stop dev,
restore `src/branding.json` and `src/vane/customization.json` from Git, and
restart `rer dev`. Created sites and their saved settings stay in the local database.
