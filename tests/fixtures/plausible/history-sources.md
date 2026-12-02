# Plausible history fixtures

All counts are synthetic. No Plausible account, real key or visitor data is used.

The ZIP includes every published dashboard report. Column labels follow the upstream exporter and default CSV configuration, including `unique_entrances`, `total_entrances`, `unique_exits`, `total_exits`, `exit_rate`, and the reversed `name,version` browser/OS headers.

- https://github.com/plausible/analytics/blob/master/lib/plausible/stats/dashboard/csv_export.ex
- https://github.com/plausible/analytics/blob/master/assets/js/dashboard/stats/csv-export/csv-export-body.ts
- https://github.com/plausible/analytics/blob/master/test/plausible_web/controllers/api/stats_controller/dashboard_csv_export_test.exs

`history-api.json` follows https://plausible.io/docs/stats-api, including ordered `dimensions` / `metrics` arrays, echoed query, `meta.total_rows`, nullable revenue and `{value,currency,short,long}` money. It embeds the existing typed Sites API definition fixtures. Dashboard exports do not include revenue currency; history revenue is read using the Stats API.

`history-dashboard.json` holds the unzipped source for independent totals assertions. Its ZIP has no Vane metadata or added files.

`atelier_example_com_20261114.zip` is a fictional 36-day full history download
for Atelier Écho. It follows the site settings exporter at
[7e18293](https://github.com/plausible/analytics/blob/7e18293681fbab99fc5320d077dc6d4498ccb3a2/lib/plausible/exports.ex)
and the streaming stored ZIP layout from Zstream 0.6.7, including ZIP data
descriptors. The site uses America/New_York and the rows include the November
clock change, quoted European campaign labels, an archived path and retired
event name, a long property label, a duplicate row and download URLs with
and without query strings. Analytics rows are aggregate counts. The sibling
`atelier-guests.json` is a synthetic complete
[site guests response](https://plausible.io/docs/sites-api#get-apiv1sitesguests).
It includes active viewers, a pending viewer, an accepted editor, a duplicate
and a guest address that already owns the destination.
