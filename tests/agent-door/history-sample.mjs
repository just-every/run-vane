// A Google Analytics export that no single call can bring in, and no single call can take back, on fast and slow machines.
//
// A call ends when its database budget is spent, which is the same everywhere, or after its share of time, which is not.
// A new row costs so little that a fast machine saves well over 1,000 in one call. A row another import holds costs much
// more, so the owner brings some of these days first. Rows are saved in the order of a hash, so only the counts matter:
// - One call can check fewer than 140 shared rows. There are 160, so the import is half done however fast it runs.
// - Undoing an import that shares rows checks each row more closely and removes about 300 in one call. Few rows are
//   shared, so two calls of only two batches of 100 already leave more than that, and a slow machine's undo is half done too.
const ROWS = 1000, SHARED = 160
const days = Array.from({ length: ROWS }, (_, n) => new Date(Date.UTC(2023, 0, 1 + n)).toISOString().slice(0, 10).replaceAll('-', '') + ',12\n')
const csv = rows => 'date,sessions\n' + rows.join('')

export const history = csv(days)

/** The owner's own earlier import of the newest days, through the page's own commands. `post` answers with JSON. */
export async function bringEarlierHistory(post, siteId) {
  const document = { format: 'vane-ga4-csv/1', property: 'properties/123', time_zone: 'UTC', currency: 'EUR', csv: csv(days.slice(-SHARED)) }
  const { carry, fingerprint } = await post('/api/vane/import-preview', { siteId, document })
  let step = await post('/api/vane/import-apply', { siteId, document: carry, fingerprint })
  while (!step.complete) step = await post('/api/vane/import-apply', { siteId, jobId: step.job.id, fingerprint })
}
