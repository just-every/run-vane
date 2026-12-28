import { checkoutTables, type CheckoutComparison } from './ecommerce'
import { encodeFilter, type Filter } from './segments'
import type { RunningCut } from './periods'
import { campaignPrefix, type CampaignReport } from './report-comparisons'

// API-002: every table of a report as CSV, read from the same report the dashboard renders, so each file has the
// dashboard's figures for the same site, range, comparison, filters and segment. A table is any list of rows in the
// report (breakdowns, pages, goals, the chart's series, annotations); its columns are the rows' plain fields.
export function csvTables(report:Record<string,unknown>):Record<string,Record<string,unknown>[]> {
 const checkout = report.checkoutOrders as CheckoutComparison | null
 const tables = {...report, ...(checkout ? checkoutTables(checkout) : {})}
 return Object.fromEntries(Object.entries(tables).filter(([key,value])=>key!=='importedReports'&&Array.isArray(value)&&value.length>0&&value.every(row=>row!==null&&typeof row==='object'&&!Array.isArray(row))))
}
export const tableTitle=(key:string)=>key.replace(/([A-Z])/g,' $1').replace(/^./,c=>c.toUpperCase())
// RFC 4180 quoting; a text cell starting with =, +, - or @ gets a leading apostrophe so a spreadsheet never runs it.
const cell=(value:unknown)=>{if(value===null||value===undefined)return '';const text=typeof value==='string'&&/^[=+\-@]/.test(value)?`'${value}`:String(value);return /[",\r\n]/.test(text)?`"${text.replaceAll('"','""')}"`:text}
export function toCsv(rows:Record<string,unknown>[], columns=[...new Set(rows.flatMap(row=>Object.keys(row).filter(key=>row[key]===null||['string','number','boolean'].includes(typeof row[key]))))]):string {
 return [columns.join(','),...rows.map(row=>columns.map(column=>cell(row[column])).join(','))].join('\r\n')+'\r\n'
}

// A file can outlive the segment and the report URL. Save the effective
// conditions, including the segment's filters, and the actual dates compared.
export function campaignCsv(table: 'campaignComparison' | 'utmCampaigns', rows: Record<string, unknown>[], siteId: string, report: Partial<CampaignReport> & {
  goal: string | null, timeZone: string, from: string, to: string, previousFrom: string, previousTo: string,
  importedOff: boolean,
  running: RunningCut | null, filters: Filter[], segment: { id: string } | null,
  host: { op: string, value: string } | null, searchQuery: string | null, searchProvider: string | null,
}) {
  const rules = report.campaignRules, totals = report.campaignTotals
  const scope = {
    siteId, goal: report.goal, goalSelection: report.goal ? 'named' : 'any', unit: 'visits', rateUnit: 'percent', attribution: 'visit entry',
    ...(table === 'utmCampaigns' ? { previousUnit: 'visitors' } : {}),
    goalRevision: rules?.selected.revision ?? null, goalRuleState: rules?.selected.state ?? null,
    previousGoalRevision: rules?.compared.revision ?? null, previousGoalRuleState: rules?.compared.state ?? null,
    totalVisits: totals?.visits, totalConversions: totals?.conversions,
    previousTotalVisits: totals?.previousVisits, previousTotalConversions: totals?.previousConversions,
    timeZone: report.timeZone, from: report.from, toExclusive: report.to,
    previousFrom: report.previousFrom, previousToExclusive: report.previousTo,
    through: report.running ? new Date(report.running.at).toISOString() : null,
    previousThrough: report.running ? new Date(report.running.thenAt).toISOString() : null,
    hostOp: report.host?.op ?? null, host: report.host?.value ?? null,
    searchProvider: report.searchProvider, searchQuery: report.searchQuery,
    imported: report.importedOff ? 'off' : 'on', segmentId: report.segment?.id ?? null, filters: JSON.stringify(report.filters.map(encodeFilter)),
    visitEvidence: report.campaignEvidence?.selected, previousVisitEvidence: report.campaignEvidence?.compared,
  }
  // Preserve the positions of every existing figure and scope column.
  return toCsv(rows.map(row => {
    const name = table === 'utmCampaigns' ? row.label : row.campaign
    const campaignIdentity = typeof name === 'string' ? campaignPrefix(name) + name : null
    return { ...row, ...scope, campaignIdentity }
  }))
}
