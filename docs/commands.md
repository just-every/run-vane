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

An installation with a [site category configured](adapt-vane.md#add-a-website-category)
accepts one configured option as `input.siteCategory`. Set it to an empty
string to clear the category. Omit it in `site.configure` to preserve the
saved value. If `site.create` omits retention, the installation's new-site
default applies. If `site.configure` omits retention, the site's approved
window stays in effect.

GET `/api/vane/sites`, `/api/vane/summary?siteId=...` and
`/api/vane/proposals` provide evidence (proposals require administrator/owner).
The owner-only move-in doors are POST `/api/vane/import-preview` with
`{siteId,document}`, POST `/api/vane/import-apply` with
`{siteId,document:preview.carry,fingerprint}`, GET
`/api/vane/import-journal?siteId=...&jobId=...` and POST
`/api/vane/import-undo` with `{siteId,jobId}`. Repeat apply/undo until `complete`
is true. Sanitized carry contains no visitor identifiers. The owner performs
imports through these routes. An agent the owner granted `vane:history` uses
`vane.history.preview` and `vane.history.apply` instead, as the guides for
[Google Analytics](move-from-google-analytics.md) and
[Plausible](move-from-plausible.md) say.

GET `/api/vane/export` downloads analytics. POST `/api/vane/restore` accepts
`{archive,journal?}` in an empty analytics store. The separate approval form is
`/app/action`; agents must leave proposals for the person. All mutations enforce
same-origin requests. There are no live provider calls in this protocol.
