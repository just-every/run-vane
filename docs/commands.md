# Agent commands

Use an authenticated administrator session, kept private. POST JSON to
`/api/vane/commands` with the exact installation Origin header:

```json
{"command":"site.create","input":{"name":"Fern Studio","origin":"https://fern.example","paths":["/","/thanks"],"goals":{"signup":"/thanks"},"consent":"required","sampleRate":100,"retentionDays":90}}
```

`site.configure` takes the same fields plus `siteId`. `history.erase` takes
`{"siteId":"the-site-id"}`. The response is a pending proposal with its ID and
normalized payload. The owner reviews and decides in **Approvals**. No collection
settings or history change at preparation. Approval/rejection records actor and
time. Replayed approvals and stale configuration proposals refuse.

GET `/api/vane/sites`, `/api/vane/summary?siteId=...` and
`/api/vane/proposals` provide evidence (proposals require administrator/owner).
The owner-only move-in doors are POST `/api/vane/import-preview` with
`{siteId,document}`, POST `/api/vane/import-apply` with
`{siteId,document:preview.carry,fingerprint}`, GET
`/api/vane/import-journal?siteId=...&jobId=...` and POST
`/api/vane/import-undo` with `{siteId,jobId}`. Repeat apply/undo until `complete`
is true. Sanitized carry contains no visitor identifiers. The owner performs
imports, rather than delegating approval to an agent.

GET `/api/vane/export` downloads analytics. POST `/api/vane/restore` accepts
`{archive,journal?}` in an empty analytics store. The separate approval form is
`/app/action`; agents must leave proposals for the person. All mutations enforce
same-origin requests. There are no live provider calls in this protocol.

## Plausible file move-in

Use an active owner session and the exact installation `Origin` for each POST.
Take a restore point before a load into an installation with existing records.

1. POST multipart form data to `/api/vane/import-preview` with `siteId` and a
   file part called `plausibleZip`. Keep Plausible’s original ZIP filename so Vane can match its domain to the destination.
   If uploading a dashboard ZIP instead, also supply `day` (the export label
   date) and `currency` (ISO code).
2. Review `reconciliation.counts`, `reconciliation.omitted`, `skipped` and
   `overlap`. Omission rows are numbered from 1 after the CSV header. Carry
   contains the sanitized review. Send JSON `{siteId, document: carry,
   fingerprint}` to `/api/vane/import-apply`.
3. While `complete` is false, POST `{siteId, jobId: job.id, fingerprint}` to the
   same apply route. Then read the import journal and check the report with
   the export date range. A lost response may repeat the same reviewed apply.

For site access, POST multipart `siteId`, `sourceSite` (the domain) and the
file part `plausibleGuests` to `/api/vane/import-plausible-guests`. JSON clients
can send the original Plausible response object as `document`. The response
must be a complete page from `GET /api/v1/sites/guests`, with both cursors null
and up to 500 records. The source domain must match the destination site's
hostname. Review the returned counts and reasons, then resubmit the same
request with its `fingerprint`. Preview creates no accounts. A replay after an imported account changes its email reports the changed account and preserves its current address. When applied,
accepted viewers have active Vane accounts with read-only report access to that
site, and can use the regular sign-in door. Import creates no sessions, invitations or
messages. Existing accounts with a different status, role or scope stay as
set by the destination. Pending invitations and accepted editors without
equivalent permissions are reported by source row number without addresses.
