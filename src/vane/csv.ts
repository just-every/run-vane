// API-002: every table of a report as CSV, read from the same report the dashboard renders, so each file has the
// dashboard's figures for the same site, range, comparison, filters and segment.
type CsvRow = Record<string, unknown>
type CsvReport = Record<string, unknown> & {
 siteSearch?: { terms: unknown; startPages: unknown }
 perf?: { pages: unknown; devices: unknown }
}

export function csvTables(report: CsvReport, searchEnabled: boolean): Map<string, CsvRow[]> {
 const entries = [
  ...Object.entries(report),
  ['searchTerms', searchEnabled ? report.siteSearch?.terms : undefined],
  ['searchStartPages', searchEnabled ? report.siteSearch?.startPages : undefined],
  ['performanceByPage', report.perf?.pages],
  ['performanceByDevice', report.perf?.devices],
 ]
 return new Map(entries.filter((entry): entry is [string, CsvRow[]] => {
  const [key, value] = entry
  return key !== 'importedReports' && Array.isArray(value) && value.length > 0
   && value.every(row => row !== null && typeof row === 'object' && !Array.isArray(row))
 }))
}
const titles = new Map([
 ['performanceByPage', 'Performance by page'],
 ['performanceByDevice', 'Performance by device class'],
])
export const tableTitle=(key:string)=>titles.get(key)??key.replace(/([A-Z])/g,' $1').replace(/^./,c=>c.toUpperCase())
// Prefix formula-like text, including fullwidth operators some spreadsheets recognize, before RFC 4180 quoting.
const formulaPrefix = /^(?:[\t\r\n]|\s*[=+\-@＝＋－＠])/u
function cell(value: unknown): string {
 if (value === null || value === undefined) return ''
 const text = typeof value === 'string' && formulaPrefix.test(value) ? `'${value}` : String(value)
 return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}
export function toCsv(rows:Record<string,unknown>[]):string {
 const columns=[...new Set(rows.flatMap(row=>Object.keys(row).filter(key=>row[key]===null||['string','number','boolean'].includes(typeof row[key]))))]
 return [columns.join(','),...rows.map(row=>columns.map(column=>cell(row[column])).join(','))].join('\r\n')+'\r\n'
}
