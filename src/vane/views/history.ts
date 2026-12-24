import { hostingPanel } from './hosting'
import { parallelPanel } from './parallel'
import { plausibleImportPanel, importedDefinitionsPanel } from './import-definitions'
import { MATOMO_METHODS } from '../movein/matomo-reader'
import { importedReportsPanel } from './imported-reports'
import type { AggregateRecord } from '../movein/aggregate-types'
import { cutoverField, count, escape, field, hidden, operation, panel } from './html'
import type { ViewData } from './types'
import { storePanel } from './store'
import { clock } from '../clock'
import { importRetentionNotice, retentionCutoff } from '../retention'
import { localDay } from '../visitors'

/** The route supplies these reviewed values with its sanitized importCarry. */
export interface ImportPreview {
  aggregates?:AggregateRecord[]
  skipped?:{ day: string; provider: string }[]
  preferNew?: boolean
  cutover?: string | null
  overlap?: string[]
  fingerprint: string
  count: number
  duplicates?: number
  warnings?: string[]
  errors?: string[]
  rows?: { date: string; path: string; visits: number; source?: string; campaign?: string; goal?: string }[]
}

function preview(data: ViewData): string {
  const item: ImportPreview | undefined = data.importPreview
  if (!item || !data.site || data.actor.role !== 'owner') return ''
  const errors = item.errors ?? []
  const rows = item.rows ?? []
  const details = `<dl><dt>Records in preview</dt><dd>${count(item.count)}</dd>${item.duplicates !== undefined ? `<dt>Duplicate records</dt><dd>${count(item.duplicates)}</dd>` : ''}<dt>Document fingerprint</dt><dd><code>${escape(item.fingerprint)}</code></dd></dl>${item.warnings?.length ? `<ul>${item.warnings.map(warning => `<li>${escape(warning)}</li>`).join('')}</ul>` : ''}${errors.length ? `<div class="vane-error" role="alert"><p>This import needs attention before it can be applied.</p><ul>${errors.map(error => `<li>${escape(error)}</li>`).join('')}</ul></div>` : ''}${rows.length ? `<div class="vane-table-scroll" role="region" aria-label="Import preview records" tabindex="0"><table><caption>Import preview records</caption><thead><tr><th scope="col">Date</th><th scope="col">Path</th><th scope="col">Referring hostname</th><th scope="col">Campaign</th><th scope="col">Goal</th><th scope="col" class="vane-number">Visits (page loads)</th></tr></thead><tbody>${rows.map(row => `<tr><td>${escape(row.date)}</td><th scope="row">${escape(row.path)}</th><td>${escape(row.source ?? '—')}</td><td>${escape(row.campaign ?? '—')}</td><td>${escape(row.goal ?? '—')}</td><td class="vane-number">${count(row.visits)}</td></tr>`).join('')}</tbody></table></div>` : ''}`
  // IMPORT-007: the days another source already holds, left out of this import.
  const sources: Record<string, string> = { ga4: 'Google Analytics 4', plausible: 'Plausible', matomo: 'Matomo', fathom: 'Fathom' }
  const held = item.skipped?.length ? `<p data-overlap-skipped>These days are already held by another import and are skipped, so nothing counts twice:</p><ul data-overlap-days>${item.skipped.map(s => `<li>${escape(s.day)}: held by ${escape(sources[s.provider] ?? s.provider)}</li>`).join('')}</ul>` : ''
  const preference=item.preferNew?'<p>Owner choice: this import replaces earlier sources on its dates in reports. Earlier history and undo remain intact.</p>':'';
  const cutover=item.cutover?`<p data-import-cutover>Cut-over: ${escape(item.cutover)}. Only earlier imported dates appear in reports; any earlier date with live data uses live data alone. Source reports retain their own definitions and remain separate from native totals. Full imported history remains available for undo and installation archives.</p>${item.overlap?.length?`<p>Live data wins on: ${item.overlap.map(escape).join(', ')}.</p>`:''}`:''
  const fathom = item.aggregates?.some(row => row.provider === 'fathom')
    ? '<p>Fathom import keeps redacted page paths and referrer hostnames. It discards page origins, query strings, fragments, referrer URL details and legacy goal codes.</p>' : ''
  const { config } = data.site, from = retentionCutoff(config, localDay(clock(), config.timeZone ?? 'UTC'))
  const erased = from ? [...(item.aggregates ?? []).map(row => row.day), ...rows.map(row => row.date)].filter(day => day < from).length : 0
  const retention = erased ? `<p data-import-retention>${escape(importRetentionNotice(config)!)} ${count(erased)} of these records are from before ${escape(from!)}.</p>` : ''
  const apply = data.actor.role === 'owner' && !errors.length && item.fingerprint && data.importCarry
    ? `<form method="post" action="/app/action">${operation('import.apply', data.site.id)}${hidden('document', data.importCarry)}${hidden('fingerprint', item.fingerprint)}${retention}<p>Apply the reviewed document to this site. You can undo this import from its journal below.</p><button type="submit">Apply import</button></form>`
    : '<p class="vane-help">Only the owner can apply a validated import.</p>'
  return panel('Review import', details + held + cutover + preference + fathom + apply)+importedReportsPanel(item.aggregates??[])
}

function journals(data: ViewData): string {
  const items = data.imports ?? []
  if (!items.length) return panel('Import journal', '<p class="vane-empty">No imports recorded for this site.</p>')
  return panel('Import journal', `<div class="vane-table-scroll" role="region" aria-label="Import journal" tabindex="0"><table><caption class="vane-sr-only">Imports for this site</caption><thead><tr><th scope="col">Import</th><th scope="col">State</th><th scope="col" class="vane-number">Records</th><th scope="col">Journal</th><th scope="col">Action</th></tr></thead><tbody>${items.map(job => `<tr><th scope="row">${escape(job.id)}</th><td>${escape(job.state)}</td><td class="vane-number">${count(job.count)}</td><td><a href="/api/vane/import-journal?siteId=${encodeURIComponent(data.site.id)}&amp;jobId=${encodeURIComponent(job.id)}" download>Download journal<span class="vane-sr-only"> ${escape(job.id)}</span></a></td><td>${data.actor.role === 'owner' && ['applied', 'completed', 'complete', 'queued', 'applying', 'failed', 'undoing', 'rolling_back'].includes(job.state) ? `<form method="post" action="/app/action">${operation('import.undo', data.site.id)}${hidden('jobId', job.id)}<button class="vane-secondary" type="submit">${['undoing','rolling_back'].includes(job.state)?'Continue undo':'Undo import'}<span class="vane-sr-only"> ${escape(job.id)}</span></button></form>` : '—'}</td></tr>`).join('')}</tbody></table></div>`)
}

function exportPanel(): string {
  return panel('Export analytics history', '<p>Download analytics for the whole installation, across all sites, with its history journals. This archive excludes authentication and sign-in data.</p><a class="vane-button vane-secondary" href="/api/vane/export" download>Download installation archive</a>')
}

function fathomImportPanel(siteId: string): string {
  return panel('Import Fathom CSV', `<p>From Fathom’s Custom Export, choose Daily grouping. For site traffic totals, export Pageviews with no dimensions. For goals, export Events grouped by Event Name and include Completions and any values. Add a separate Pageviews export for a breakdown by page, referrer, UTM, location or device.</p>
<form method="post" action="/app/action" enctype="multipart/form-data">${operation('import.fathom.preview', siteId)}${cutoverField}
<label>Fathom traffic CSV<input type="file" name="traffic" accept=".csv,text/csv"></label>
<label>Fathom traffic breakdown CSV<input type="file" name="breakdown" accept=".csv,text/csv"></label>
<label>Fathom events CSV<input type="file" name="events" accept=".csv,text/csv"></label>
<label>Source date for undated dashboard CSVs<input type="date" name="day"></label>
${field('Source currency for event values without a currency column', 'currency', '', 'maxlength="3" pattern="[A-Za-z]{3}" placeholder="USD"')}
<label>Units for a plain Value or Revenue column<select name="valueUnit"><option value="currency">Currency units (49.99)</option><option value="cents">Cents (4999)</option></select></label>
<p>Choose at least one CSV. To use a dashboard download, unzip it and upload Summary.csv, Events.csv or one breakdown CSV. Export a single day and enter its date. After applying the reviewed history, prepare named goals in Recovered definitions.</p>
<button type="submit">Preview Fathom CSV</button></form>`)
}

export function globalHistoryPage(data: ViewData): string {
  if(data.actor.role!=='owner')return panel('Data history','<p>The owner manages imports, exports, restoration and erasure.</p>')
  const restore = data.actor.role !== 'owner' ? '' : data.sites.length
    ? panel('Restore an installation archive', '<p>Restoring requires an installation with no sites. Export your current history before using a fresh installation to restore an archive.</p>')
    : panel('Restore an installation archive', `<p>Restore a whole-installation analytics export into this empty installation. Existing erasure fences prevent older archives from bringing erased history back. Include a later journal if erasures happened after the archive was made, so a fresh store also preserves those erasures.</p><form method="post" action="/app/action" enctype="multipart/form-data">${operation('history.restore')}<label>Installation archive<input type="file" name="archive" required></label><label>Later journal (optional)<input type="file" name="journal"></label><button type="submit">Restore archive</button></form>`)
  const transfer = panel('Transfer a site in', `<p>Add one site with its settings and history from a site archive downloaded on another Vane installation. The site keeps its ID, so its script tag keeps working once it points here.</p><form method="post" action="/app/action" enctype="multipart/form-data">${operation('site.import')}<label>Site archive<input type="file" name="archive" required></label><button type="submit">Transfer site</button></form>`)
  return exportPanel() + storePanel(data) + hostingPanel(data) + transfer + restore
}

export function historyPage(data: ViewData): string {
  if (!data.site) return globalHistoryPage(data)
  const owner = data.actor.role === 'owner'
  const imported = owner ? panel('Import a document', `<p>GA4 Data API response documents and dated Universal Analytics CSV documents can be uploaded here, as can daily Fathom Custom Export CSVs. Connect Google below for read-only property and date-range reads. <a href="https://github.com/just-every/run-vane/blob/main/docs/history.md">Document formats and definition differences</a>.</p><p>Choose an analytics document to validate and preview before applying it to ${escape(data.site.name)}.</p><form method="post" action="/app/action" enctype="multipart/form-data">${operation('import.preview', data.site.id)}${cutoverField}<label>Analytics document<input type="file" name="document" required></label><button type="submit">Preview import</button></form>`) : ''
  const c=data.ga4
  const google=owner?panel('Google Analytics 4',`<p>Read-only scope: <code>https://www.googleapis.com/auth/analytics.readonly</code>. Google receives only its credentials, property and date range. Tokens are encrypted locally, excluded from archives and removed on disconnect.</p>${c?`${c.last_error?`<p role="alert">${escape(c.last_error)}</p>`:''}<form method="post" action="/app/action">${operation('ga4.property',data.site.id)}<label>GA4 property<select name="property">${JSON.parse(c.properties_json).map((p:any)=>`<option value="${escape(p.siteUrl)}"${p.siteUrl===c.property?' selected':''}>${escape(p.siteUrl)}</option>`).join('')}</select></label><button type="submit">Choose GA4 property</button></form>${c.property&&!c.last_error?`<form method="post" action="/app/action">${operation('import.ga4.preview',data.site.id)}<label>First source date<input type="date" name="from" required></label><label>Last source date (inclusive)<input type="date" name="to" required></label><p>All source pages are read before preview. Choose a smaller range if the 8 MB or 20,000 row review limit is reached; no partial report is imported.</p><button type="submit">Preview Google history</button></form>`:''}<form method="post" action="/app/action">${operation('ga4.disconnect',data.site.id)}<button type="submit" class="vane-secondary">Disconnect GA4</button></form>`:''}<form method="post" action="/app/action">${operation('ga4.begin',data.site.id)}<button type="submit">${c?'Reconnect':'Connect'} GA4 read-only</button></form>`):''
  const matomo=owner?panel('Read Matomo history',`<p>Read one day of aggregate reports from Matomo Cloud or your Matomo server. Use its source site’s local date and confirm its currency. The token is used only for this request and never saved. Repeat for other days. Visitor logs are never requested.</p><form method="post" action="/app/action">${operation('import.matomo.preview',data.site.id)}${cutoverField}<label>Matomo Reporting API address<input type="url" name="endpoint" placeholder="https://analytics.example.com/index.php" required></label><label>Matomo site ID<input name="sourceSite" inputmode="numeric" required></label><label>Source date<input type="date" name="day" required></label><label>Source currency<input name="currency" value="${escape(data.site.config.currency??'USD')}" maxlength="3" required></label><label>Reporting API token<input type="password" name="token" autocomplete="off" required></label><button type="submit">Preview Matomo reports</button></form>`):''
  const matomoCsv=owner?panel('Import Matomo report CSV',`<p>Export one day of an unformatted, flat Matomo report (format=CSV, format_metrics=0, translateColumnNames=0, flat=1), then choose its report and source date. Summary CSVs hold one row; breakdown CSVs hold one row per label. Independent reports stay separate.</p><form method="post" action="/app/action" enctype="multipart/form-data">${operation('import.matomo.csv.preview',data.site.id)}${cutoverField}<label>Report<select name="report">${MATOMO_METHODS.map(m=>`<option>${escape(m)}</option>`).join('')}</select></label><label>CSV source date<input type="date" name="day" required></label><label>CSV currency<input name="currency" value="${escape(data.site.config.currency??'USD')}" maxlength="3" required></label><label>Matomo CSV<input type="file" name="document" accept=".csv,text/csv" required></label><button>Preview Matomo CSV</button></form>`):''
  const retention = owner ? panel('Apply retention', `<p>Vane erases nothing by itself. This removes the analytics, imported days included, that are older than each site’s retention setting. Do it regularly to keep the time your privacy policy names. If imported rows remain beyond those periods, repeat Apply retention until they have all been processed.</p><form method="post" action="/app/action">${operation('history.retention', data.site.id)}<button type="submit">Apply retention</button></form>`) : ''
  const erase = owner ? panel('Erase this site’s history', `<p>Erasure removes analytics for ${escape(data.site.name)}. It records an erasure fence so an older archive cannot resurrect that history. Prepare the request here, then review and approve it in Approvals.</p><form method="post" action="/app/action">${operation('history.erase.prepare', data.site.id)}<button type="submit" class="vane-danger">Prepare history erasure</button></form>`) : ''
  const transfer = owner ? panel('Transfer or delete this site', `<p>Download ${escape(data.site.name)} with its settings and history to transfer it to another Vane installation. Imported rows travel as settled history; their import journal stays in the installation archive.</p><a class="vane-button vane-secondary" href="/api/vane/export?siteId=${encodeURIComponent(data.site.id)}" download>Download site archive</a><p>Deleting the site removes it with all of its history. Prepare the request here; the owner reviews and approves it in Approvals.</p><form method="post" action="/app/action">${operation('site.delete.prepare', data.site.id)}<button type="submit" class="vane-danger">Prepare site deletion</button></form>`) : ''
  return (owner ? exportPanel() : '') + imported + (owner?plausibleImportPanel(data.site.id,data.site.config.currency??'USD')+fathomImportPanel(data.site.id):'') + google + matomo + matomoCsv + preview(data) + importedDefinitionsPanel(data.importDefinitions??[],data.site.id,owner||data.actor.access==='analyst'||data.actor.role==='admin') + importedReportsPanel(data.report?.importedReports??[],data.site.id,owner) + parallelPanel(data) + journals(data) + retention + storePanel(data) + hostingPanel(data) + erase + transfer
}
