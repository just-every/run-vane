import { csvRows } from './csv'
import { DIMENSIONS, METRICS, ga4Record, ga4Day, ga4Decoded, ga4Label, ga4Metric, sourceProperty } from './ga4'
import { publicTag } from '../paths'
import { withheldMark } from './withheld'
import { MoveinError, type SitePolicy } from './types'
import type { AggregateRecord } from './aggregate-types'

// The CSV files a GA4 Viewer can download without code: a standard report, an exploration, or a sheet filled by
// Google's Reports Builder add-on (Data API field names). Google publishes the row limits and the meaning of each
// column, not the file layout, so comment lines, blank lines, totals rows and column order are all optional here.
// https://support.google.com/analytics/answer/9317657 https://support.google.com/analytics/answer/7579450
// https://developers.google.com/analytics/devguides/reporting/data/v1/predefined-reports
const LABELS: Record<string, string> = {
  'date': 'date', 'nth day': 'nthDay',
  'session primary channel group (default channel group)': 'sessionPrimaryChannelGroup', 'session primary channel group': 'sessionPrimaryChannelGroup',
  'session default channel group': 'sessionDefaultChannelGroup', 'session default channel grouping': 'sessionDefaultChannelGroup',
  'session source / medium': 'sessionSourceMedium', 'session source': 'sessionSource', 'session medium': 'sessionMedium', 'session campaign': 'sessionCampaignName',
  'session manual campaign name': 'sessionManualCampaignName', 'landing page': 'landingPage', 'page path': 'pagePath', 'event name': 'eventName', 'country': 'country', 'region': 'region', 'city': 'city',
  'device category': 'deviceCategory', 'browser': 'browser', 'operating system': 'operatingSystem',
  'active users': 'activeUsers', 'total users': 'totalUsers', 'new users': 'newUsers', 'sessions': 'sessions', 'engaged sessions': 'engagedSessions', 'views': 'screenPageViews',
  'event count': 'eventCount', 'key events': 'keyEvents', 'engagement rate': 'engagementRate', 'bounce rate': 'bounceRate', 'average session duration': 'averageSessionDuration', 'events per session': 'eventsPerSession',
  'session key event rate': 'sessionKeyEventRate', 'total revenue': 'totalRevenue', 'purchase revenue': 'purchaseRevenue', 'ecommerce purchases': 'ecommercePurchases', 'transactions': 'transactions',
  'add to carts': 'addToCarts', 'checkouts': 'checkouts', 'items purchased': 'itemsPurchased', 'item revenue': 'itemRevenue',
  // Key events were called conversions; older downloads keep the old headings.
  'conversions': 'keyEvents', 'session conversion rate': 'sessionKeyEventRate',
}
// Standard report columns Vane has no source measure for. Their other columns still import.
const UNSUPPORTED = new Set(['average engagement time per session', 'average engagement time per active user', 'average engagement time', 'engaged sessions per active user', 'views per active user', 'event count per active user', 'user key event rate'])
// People write these by hand, so they also get the rule Vane's own tags follow: no web address, number or token of a person.
const WRITTEN = new Set(['sessionCampaignName', 'sessionManualCampaignName', 'sessionManualAdContent', 'sessionManualTerm'])
const API = new Map([...DIMENSIONS, ...METRICS].map(name => [name.toLowerCase(), name]))

interface Block { header: string[]; line: number; start: string | null; rows: { line: number; cells: string[] }[] }
interface Column { name: string; at: number }
export interface Ga4CsvNotes { duplicate_rows: number; withheld_labels: number; totals_rows: number; repeated_headings: number; left_out: string[] }

const refuse = (code: string, message: string): never => { throw new MoveinError(code, 400, message) }
const plain = (cell: string) => cell.trim().replace(/\s+/g, ' ').toLowerCase()
const dayCell = (cell: string) => /^\d{8}$/.test(cell) || /^\d{4}-\d{2}-\d{2}$/.test(cell)
const some = (values: (string | number)[]) => values.slice(0, 8).join(', ') + (values.length > 8 ? ` and ${values.length - 8} more` : '')
// A heading is the file's own text: name it back only when it cannot be a personal value.
const heading = (cell: string) => cell.length <= 60 && !/[@\d<>\u0000-\u001f]/.test(cell) ? `"${cell.trim()}"` : '(a heading Vane will not repeat)'

/** Tables of one download. Comment lines carry the start date of the table that follows them. */
function blocks(csv: string): Block[] {
  const out: Block[] = []
  let current: Block | null = null, last: Block | null = null, start: string | null = null
  csv.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/).forEach((text, index) => {
    // A label can start with # too, so a line that fits the table above it is a row and not a comment.
    const row = text.startsWith('#') && current ? csvRows(text)[0] ?? [] : []
    if (text.startsWith('#') && !(row.length > 1 && row.length === current!.header.length && row.slice(1).some(c => /^-?\d/.test(c)))) { current = last = null; start = text.match(/start date:\s*(\d{8})/i)?.[1] ?? (/^#\s*-+\s*$/.test(text) ? null : start); return }
    const cells = csvRows(text)[0]
    if (!cells) { current = null; return }
    // A blank line can part a heading from its own rows.
    if (!current && last && cells.length === last.header.length && (cells[0] === '' || /^\d+$/.test(cells[0]!) || dayCell(cells[0]!))) current = last
    if (current) current.rows.push({ line: index + 1, cells })
    else out.push(current = last = { header: cells.map(c => c.trim()), line: index + 1, start, rows: [] })
  })
  return out
}

/** Name each column, by GA4's heading, its Data API field, or the caller's own `columns` (for another language). */
function columns(block: Block, given: Record<string, string>) {
  const known: Column[] = [], unknown: string[] = [], left: string[] = []
  const chosen = new Map(Object.entries(given).map(([label, name]) => [plain(label), name]))
  block.header.forEach((label, at) => {
    const key = plain(label), name = chosen.get(key) ?? LABELS[key] ?? API.get(key)
    if (name === 'skip' || !name && UNSUPPORTED.has(key)) left.push(`column ${heading(label)}`)
    else if (!name) { if (label !== '' || block.rows.some(r => r.cells[at] && !/^grand total$/i.test(r.cells[at]!))) unknown.push(label) }
    else known.push({ name, at })
  })
  return { known, unknown, left }
}

/** Sheets pasted under one another repeat their heading. */
const repeatsHeading = (block: Block, cells: string[]) => cells.length === block.header.length && cells.every((c, i) => c.trim() === block.header[i])

/** The same measure twice (Conversions beside Key events) is one column when it always agrees. */
function distinct(block: Block, known: Column[]) {
  const kept: Column[] = [], left: string[] = []
  for (const column of known) {
    const twin = kept.find(k => k.name === column.name)
    if (!twin) kept.push(column)
    else if (block.rows.every(r => r.cells[twin.at] === r.cells[column.at] || repeatsHeading(block, r.cells))) left.push(`column ${heading(block.header[column.at]!)}, a repeat`)
    else refuse('GA4_CSV_COLUMNS', `Two columns both hold ${column.name} and disagree (heading on line ${block.line}). Name the one to leave out in columns as "skip".`)
  }
  return { kept, left }
}

function keptLabel(cell: string, name: string, policy: SitePolicy): string | null {
  const written = cell.trim().slice(0, 100)
  if (WRITTEN.has(name) && written && !publicTag(written)) return null
  // An address whose query was encoded into its path still carries the query.
  if (/^(?:\/|https?:)/i.test(written) && /[?#]/.test(ga4Decoded(cell))) return null
  try { return ga4Label(cell, name, policy) } catch { return null }
}

function read(block: Block, kept: Column[], fixed: Record<string, string>, policy: SitePolicy, labelKey: string, notes: Ga4CsvNotes): AggregateRecord[] {
  const time = kept.find(c => c.name === 'date') ?? kept.find(c => c.name === 'nthDay')!
  const dims = kept.filter(c => DIMENSIONS.has(c.name) && c.name !== 'date'), metrics = kept.filter(c => METRICS.has(c.name))
  const held = new Map<string, string>(), clashes: number[] = [], out: AggregateRecord[] = []
  for (const { line, cells } of block.rows) {
    const at = cells[time.at] ?? ''
    if (repeatsHeading(block, cells)) { notes.repeated_headings++; continue }
    if (at === '' || cells.some(c => /^grand total$/i.test(c.trim()))) { notes.totals_rows++; continue }
    if (cells.length !== block.header.length) refuse('GA4_CSV_ROW', `Line ${line} has ${cells.length} cells and its heading has ${block.header.length}. Export the file again without editing it.`)
    if (time.name === 'date' ? !dayCell(at) : !/^\d{1,5}$/.test(at)) refuse('GA4_CSV_DATE', `Line ${line} has no readable day. Use GA4's own dates (20260131) or 2026-01-31.`)
    const day = time.name === 'date' ? ga4Day(at) : new Date(Date.parse(ga4Day(block.start!)) + Number(at) * 86400000).toISOString().slice(0, 10)
    const dimensions: Record<string, string> = { ...fixed, date: day }, measures: Record<string, number> = {}
    // Compare whole rows by the file's own text, before any label is withheld. Rows that differ only in a skipped column are not duplicates.
    const key = JSON.stringify([day, ...dims.map(c => cells[c.at])]), value = JSON.stringify(cells), before = held.get(key)
    if (before !== undefined) { if (before === value) notes.duplicate_rows++; else clashes.push(line); continue }
    held.set(key, value)
    for (const { name, at } of dims) {
      const label = keptLabel(cells[at]!, name, policy)
      if (label !== null) dimensions[name] = label
      else {
        // Keep the counts and drop the label. Its mark keeps rows apart, so nothing is added up.
        notes.withheld_labels++
        dimensions[name] = withheldMark(labelKey, day, name, cells[at]!)
      }
    }
    for (const { name, at } of metrics) {
      if (cells[at] === '') continue // unknown, never zero
      try { measures[name] = ga4Metric(cells[at], name) } catch { refuse('GA4_CSV_NUMBER', `Line ${line}, column ${heading(block.header[at]!)} is not a plain number. Export unformatted numbers such as 1234.5, and rates as fractions such as 0.42.`) }
    }
    try { out.push(ga4Record(day, dimensions, measures, policy)) } catch (error) { refuse('GA4_CSV_ROW', `Line ${line}: ${(error as Error).message}`) }
  }
  if (clashes.length) refuse('GA4_CSV_DUPLICATES', `Rows repeat an earlier day and label with other numbers or another value in a skipped column, on lines ${some(clashes)}. Keep one export per period, or include the column that tells the rows apart.`)
  return out
}

/** Dated rows of a GA4 CSV as source reports. Totals for a whole period have no day and are named, never spread over days. */
export function normalizeGa4Csv(input: any, policy: SitePolicy, labelKey: string): { records: AggregateRecord[]; notes: Ga4CsvNotes } | null {
  if (input?.format !== 'vane-ga4-csv/1') return null
  const { property, time_zone, currency, columns: given = {}, csv } = input
  if (typeof csv !== 'string' || !given || typeof given !== 'object' || Array.isArray(given)) refuse('GA4_CSV', 'Send the CSV text with its GA4 property.')
  if (new TextEncoder().encode(csv).length > 8_000_000) refuse('GA4_CSV_SIZE', 'Import GA4 files smaller than 8 MB. Export a shorter date range.')
  const allowed = new Set([...API.values(), 'nthDay', 'skip'])
  for (const name of Object.values(given)) if (typeof name !== 'string' || !allowed.has(name)) refuse('GA4_CSV_COLUMNS', 'columns maps a heading in the file to a Data API field such as sessions, totalUsers or sessionCampaignName, or to "skip".')
  // A CSV does not say whether Google thresholded or sampled it, so coverage stays unknown.
  const fixed: Record<string, string> = { sourceProperty: sourceProperty(property), sourceCoverage: 'unknown' }
  if (typeof time_zone === 'string' && time_zone) fixed.sourceTimeZone = time_zone
  if (typeof currency === 'string' && currency) fixed.currency = currency
  const notes: Ga4CsvNotes = { duplicate_rows: 0, withheld_labels: 0, totals_rows: 0, repeated_headings: 0, left_out: [] }, records: AggregateRecord[] = []
  const tables = blocks(csv)
  if (tables.length && tables.every(({ header }) => header.length === 1 && /[;\t]/.test(header[0]!))) refuse('GA4_CSV_SEPARATOR', 'The columns of this file are parted by semicolons or tabs, which a spreadsheet program can do when it saves a CSV again. Send the CSV as Google downloads it, with commas between columns and a point in decimals.')
  for (const block of tables) {
    const { known, unknown, left } = columns(block, given), nth = known.some(c => c.name === 'nthDay')
    const where = `table on line ${block.line}`
    const unknownHeadings = () => refuse('GA4_CSV_COLUMNS', `Vane does not know these headings: ${some(unknown.map(heading))}. Send columns with each one as a Data API field (for example {"Sessões":"sessions"}) or "skip". Skip a grouping column only if the rows stay one per day and label.`)
    if (!known.some(c => c.name === 'date') && !(nth && block.start)) {
      if (unknown.length && block.rows.some(r => r.cells.some(dayCell))) unknownHeadings()
      notes.left_out.push(`${where}: whole-period totals with no day`); continue }
    if (unknown.length) {
      if (nth) { notes.left_out.push(`${where}: a chart whose columns are groups without a named measure`); continue }
      unknownHeadings()
    }
    const { kept, left: repeats } = distinct(block, known)
    if (!kept.some(c => METRICS.has(c.name))) { notes.left_out.push(`${where}: no measure Vane can keep`); continue }
    notes.left_out.push(...[...left, ...repeats].map(text => `${where}: ${text}`))
    records.push(...read(block, kept, fixed, policy, labelKey, notes))
  }
  if (!records.length) refuse('GA4_CSV_UNDATED', `No dated rows. ${notes.left_out.length ? `Found ${some(notes.left_out)}. ` : ''}A standard GA4 report download holds totals for its whole period, and days cannot be recovered from them. In Explore, add Date as the first row dimension and export CSV (up to 14 months back, by the property's retention). For older days use Google's Reports Builder add-on for Sheets with the date dimension, then download the sheet as CSV.`)
  const ids = new Set(records.map(r => JSON.stringify([r.day, r.report, r.dimensions])))
  if (ids.size !== records.length) refuse('GA4_CSV_DUPLICATES', 'Two tables in this file hold the same days and labels. Send them as separate files.')
  if (records.length > 20000) refuse('GA4_CSV_SIZE', 'Import up to 20,000 dated rows per file. Export a shorter date range.')
  return { records, notes }
}

/** A GA4 download sent as it is, without the property it belongs to. Other tools' event files share headings such as browser. */
export const looksLikeGa4Csv = (text: string) => blocks(text.slice(0, 20000)).some(({ header }) => {
  const names = header.map(h => LABELS[plain(h)] ?? API.get(plain(h)) ?? '')
  return names.some(n => METRICS.has(n)) && (names.includes('date') || names.includes('nthDay') || text.replace(/^\uFEFF/, '').startsWith('# ---'))
})
