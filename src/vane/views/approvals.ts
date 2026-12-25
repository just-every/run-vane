import { date, escape, hidden, operation, panel } from './html'
import type { ViewData } from './types'
import { metroProposal } from './metro-names'
import { categoryLabel } from '../customization'
import { RETENTION_CHOICES, retentionChoice } from '../retention'
import { coveredBy } from '../traffic'

export const commands: Record<string, string> = {
  'site.prepare': 'Add site', 'site.create': 'Add site',
  'config.prepare': 'Update collection settings', 'site.configure': 'Update collection settings',
  'history.erase.prepare': 'Erase site history', 'history.erase': 'Erase site history',
  'site.delete.prepare': 'Delete site', 'site.delete': 'Delete site',
  'metro.names': 'Set US metro-area names',
}

// A proposal's values as the owner reads them: named settings with plain values, never ids or raw JSON.
const LABELS: Record<string, string> = {
  propertyNames:'Recovered property names',propertySources:'Property definition sources',incumbentCompatibility:'Incumbent tracking compatibility',name: 'Site name', origin: 'Address', paths: 'Counted paths', excludePaths: 'Excluded paths', goals: 'Goals', scrollGoals: 'Scroll-depth goals',
  consent: 'Consent', consentRegions: 'Consent regions', consentAdapter: 'Consent manager', sampleRate: 'Sample rate', retention: 'Retention', siteCategory: categoryLabel,
  signalCounter: 'Privacy-signal counter', timeZone: 'Time zone', currency: 'Currency', origins: 'Extra allowed addresses', rewrites: 'Rewrite rules',
  sourceRules: 'Source grouping rules', queryKeys: 'Kept query parameters', funnels: 'Funnels', eventDefinitions: 'No-code events', campaigns: 'Campaigns',
  autoEvents: 'Automatic events', searchParam: 'Site search parameter', experiments: 'Split tests', rates: 'Exchange rates', excludeCountries: 'Excluded countries', excludeIps: 'Excluded IP addresses',
}
/** What a change takes out of the figures, where its value alone does not say so. */
const EFFECTS: Record<string, string> = {
  consent: 'From then on Vane counts a visitor only after your page has passed on their yes. Approve it when the banner is live on every address: until a page passes a yes on, nobody who must be asked is counted there. The figures fall even if as many people come. Count declined consent, in the same settings, shows how many page loads came without a yes.',
  consentRegions: 'From then on Vane counts a visitor from these places only after a yes, and everybody else without asking. The figures move with that even if as many people come.',
  excludeIps: 'From then on nothing from the excluded addresses is counted: no visit, no goal and no money. That includes orders or bookings your own people type in there for customers. Orders that your checkout sends to Vane itself still arrive. What was counted before stays.',
  excludeCountries: 'From then on nothing from the excluded countries is counted: no visit, no goal and no money. What was counted before stays.',
}
const label = (key: string) => LABELS[key] ?? key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, c => c.toUpperCase()).replace(/ ([A-Z])/g, (_, c: string) => ` ${c.toLowerCase()}`)
function plain(key: string, value: unknown): string {
  // An empty include list collects every page, which "None" would misread.
  if (key === 'paths' && (!Array.isArray(value) || !value.length)) return 'Every page'
  if (value === null || value === undefined || value === '') return 'None'
  if (typeof value === 'boolean') return value ? 'On' : 'Off'
  if(key==='customGoals'&&typeof value==='object')return Object.entries(value as Record<string,any>).map(([name,g])=>`${name}: ${g.path?`page path equals ${g.path}`:`custom event equals ${g.event}`}${g.depth?`; scroll at least ${g.depth}%`:''}${g.props?`; properties ${JSON.stringify(g.props)}`:''}${g.source?`; source ${g.source}`:''}${g.revenue?`; revenue required in ${g.currency}`:''}`).join('; ')||'None'
  if (key === 'sampleRate') return `${value}%`
  if (key === 'retention') return RETENTION_CHOICES[value as keyof typeof RETENTION_CHOICES]
  if (key === 'consent') return value === 'not-required' ? 'Not required' : 'Required'
  if (Array.isArray(value)) return value.length ? value.map(item => item && typeof item === 'object' ? Object.values(item).map(v => Array.isArray(v) ? v.join(' > ') : String(v)).join(' ') : String(item)).join(', ') : 'None'
  if (typeof value === 'object') { const entries = Object.entries(value as Record<string, unknown>); return entries.length ? entries.map(([k, v]) => `${k}: ${v && typeof v === 'object' ? Object.values(v as object).join(' at ') : v}`).join(', ') : 'None' }
  return String(value)
}
export const isPending = (proposal: any) => proposal.state === 'pending' || proposal.state === 'prepared'
/** What approving a proposal does, in the words the owner decides on. Every approve button stands beside it. */
export function proposedValues(data: ViewData, proposal: any): string {
  let parsed: any
  try { parsed = JSON.parse(proposal.payload_json) } catch { return `<p>${escape(proposal.payload_json)}</p>` }
  const site = (data.sites ?? []).find(s => s.id === parsed?.siteId)
  const settings = (config: Record<string, any>) => {
    const { retentionDays, retentionMonths, retainForever, ...other } = config
    return { ...other, retention: retentionChoice({ retentionDays, retentionMonths, retainForever }) }
  }
  const config: Record<string, unknown> = parsed?.config ? settings(parsed.config) : {}
  if (proposal.command === 'metro.names') return `${site ? `<dl><dt>Site</dt><dd>${escape(site.name)}</dd></dl>` : ''}${metroProposal(parsed)}`
  const rows: [string, string][] = [...(site && !parsed.name ? [['Site', site.name] as [string, string]] : []), ...(['name', 'origin'] as const).filter(k => parsed?.[k] !== undefined).map(k => [label(k), plain(k, parsed[k])] as [string, string])]
  // A settings change lists what differs from the site's settings now first; every value stays one fold away. A setting
  // a waiting proposal leaves out is removed on approval, so it is listed too. Dated definitions are kept, not replaced.
  const configures = proposal.command.includes('config') || proposal.command === 'site.configure', waiting = configures && isPending(proposal)
  const { definitions: _kept, ...current }: Record<string, unknown> = site ? settings(site.config) : {}
  const keys = [...new Set([...Object.keys(config), ...(waiting && parsed?.config ? Object.keys(current) : [])])]
  const changed = configures ? keys.filter(k => k !== 'definitions' &&JSON.stringify(config[k]) !== JSON.stringify(current[k])) : []
  const identity = waiting && site ? (['name', 'origin'] as const).filter(k => parsed[k] !== undefined && parsed[k] !== site[k]).map(k => [label(k), `${plain(k, site[k])} → ${plain(k, parsed[k])}`] as [string, string]) : []
  const list = (pairs: [string, string][]) => `<dl>${pairs.map(([k, v]) => `<dt>${escape(k)}</dt><dd>${escape(v)}</dd>`).join('')}</dl>`
  const evidence=(parsed.definitionEvidence??[]).map((d:any)=>`<h4>Call-site evidence for ${escape(d.name)}</h4>${d.callSites.map((c:any)=>`<p>${escape(c.kind)} on ${escape(c.url)} · ${escape(new Date(c.at).toISOString())}</p><pre class="vane-code"><code>${escape(c.rewrite)}</code></pre>`).join('')}`).join('');
  const source=parsed.instrumentationApproval?`<h4>Approved source diff</h4><p>Script-only edit in ${escape(parsed.instrumentationApproval.files.join(', '))}. Any diff change voids this approval.</p><pre class="vane-code"><code>SHA-256: ${escape(parsed.instrumentationApproval.diffHash)}</code></pre>`:''
  if (parsed.authority?.operation && (parsed.fixId || parsed.goal || parsed.funnel)) {
    if (parsed.goal) rows.push([parsed.after === null ? 'Goal retirement' : 'Goal change', parsed.goal])
    else if (parsed.funnel) rows.push([parsed.after ? 'Funnel change' : 'Funnel retirement', parsed.funnel])
    else rows.push(['Tracking change', parsed.rollback ? 'Selector rollback' : 'Selector repair'])
    rows.push(
      ['Company decision', proposal.approved_by ? 'Approved by a person' : 'Delegated under company policy'],
      ['Agent operation', parsed.authority.operation])
  }
  const all = source+evidence+list([...rows, ...keys.map(k => [label(k), plain(k, config[k])] as [string, string])])
  // Without regions the question goes to everybody, as when consent is first required.
  const effect = (k: string) => (config[k] as unknown[] | undefined)?.length ? config[k] === 'not-required' ? undefined : EFFECTS[k] : k === 'consentRegions' && config.consent === 'required' && !changed.includes('consent') ? EFFECTS.consent : undefined
  // An entry taken off a list of exclusions has an effect of its own: that much more is counted, unless a range still covers it.
  const entries = (value: unknown) => [value ?? []].flat().map(String)
  const counted = (k: string) => k === 'excludeCountries' ? entries(current[k]).filter(x => !entries(config[k]).includes(x)) : k === 'excludeIps' ? entries(current[k]).filter(x => !coveredBy(x, entries(config[k]))) : []
  const freed = changed.flatMap(k => counted(k).length ? `From then on visits, goals and money from ${counted(k).join(', ')} are counted like any other. The figures rise by that much without more customers.` : [])
  const effects = waiting ? [...changed.flatMap(k => effect(k) ?? []), ...freed].map(text => `<p>${escape(text)}</p>`).join('') : ''
  return changed.length || identity.length ? `${list([...identity, ...changed.map(k => [label(k), `${plain(k, current[k])} → ${plain(k, config[k])}`] as [string, string])])}${effects}<details><summary>Every proposed setting</summary>${all}</details>` : all
}

export function approvalsPage(data: ViewData): string {
  const proposals = data.proposals ?? []
  if (!proposals.length) return panel('Approvals', '<p class="vane-empty">No proposed changes to review.</p>')
  return panel('Approvals', `<p>Review the full values of pending proposals before approving. Applied selector, goal and funnel changes show the company decision in their settings history.</p><div class="vane-proposals">${proposals.map(proposal => {
    const pending = isPending(proposal)
    const erase = String(proposal.command).includes('erase') || proposal.command === 'site.delete'
    const person = (name: unknown) => escape(name ?? 'Someone no longer on the team')
    return `<article class="vane-proposal" data-proposal="${escape(proposal.id)}"><div class="vane-row"><h3>${escape(commands[proposal.command] ?? proposal.command)}</h3><span class="vane-badge">${escape(proposal.state)}</span></div><dl><dt>Prepared by</dt><dd>${person(proposal.prepared_name ?? (proposal.prepared_by?.startsWith('agent:') ? 'Company agent' : null))}</dd><dt>Prepared on</dt><dd>${date(proposal.created_at)}</dd>${proposal.approved_by ? `<dt>Approved by</dt><dd>${person(proposal.approved_name)}</dd><dt>Approved on</dt><dd>${date(proposal.approved_at)}</dd>` : ''}</dl><details${pending ? ' open' : ''}><summary>Proposed values</summary>${proposedValues(data, proposal)}</details>${proposal.command === 'site.delete' ? '<p>Approving deletion removes this site, its settings and all of its analytics history, and records a fence so no older archive brings it back. Download a site archive first to transfer it.</p>' : erase ? '<p>Approving erasure removes this site’s analytics history and records a fence against restoring erased data from older archives. Export any history you need first.</p>' : ''}${data.actor.role === 'owner' && pending ? `<div class="vane-actions"><form method="post" action="/app/action">${operation('proposal.approve')}${hidden('id', proposal.id)}<button type="submit"${erase ? ' class="vane-danger"' : ''}>${erase ? 'Approve erasure' : 'Approve change'}</button></form><form method="post" action="/app/action">${operation('proposal.reject')}${hidden('id', proposal.id)}<button class="vane-secondary" type="submit">Reject change</button></form></div>` : pending ? '<p class="vane-help">Waiting for owner approval.</p>' : ''}</article>`
  }).join('')}</div>`)
}
