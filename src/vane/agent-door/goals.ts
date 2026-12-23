import { PAGE_SCROLL_LIMIT } from '../goals'
import { goalChange, goalSettings } from '../goal-settings'
import { object, type SettingTools } from './settings'

const site_id = { type: 'string', minLength: 1, maxLength: 100 }
const path = { type: 'string', minLength: 1, maxLength: 1024 }
const label = { type: 'string', minLength: 1, maxLength: 60 }
const inputSchema = object({
  site_id, origin: { type: 'string', minLength: 1, maxLength: 1024 }, site_version: { type: 'integer', minimum: 1 },
  mode: { type: 'string', enum: ['create', 'replace', 'retire'] }, goal: { ...label, description: 'For a page or scroll goal: small letters, digits and hyphens, starting with a letter, up to 40 characters, such as trial-started. An event goal can have any plain name up to 60 characters.' },
  rule: { oneOf: [
    object({ kind: { const: 'page' }, path }),
    object({ kind: { const: 'scroll' }, path, depth: { type: 'integer', minimum: 1, maximum: 100 } }),
    object({ kind: { const: 'event' }, event: label, revenue: { type: 'boolean' },
      currency: { type: 'string', pattern: '^[A-Z]{3}$' },
      props: { type: 'object', maxProperties: 30, additionalProperties: { type: 'string', minLength: 1, maxLength: 100 } },
    }, ['kind', 'event', 'revenue']),
  ] },
}, ['site_id', 'origin', 'site_version', 'mode', 'goal'])

export const goals: SettingTools = {
  scope: 'vane:goals', clauses: ['CONV-001', 'CONV-002', 'TEAM-001', 'API-004'],
  list: 'vane.goals.list', save: 'vane.goals.save', service: 'Vane conversion goals',
  listTitle: 'Inspect site goals', saveTitle: 'Create, correct or retire one site goal',
  listDescription: `With vane:read and vane:goals and site analyst access or higher, inspect current rules with revisions and UTC start times (null if unknown). Up to ${PAGE_SCROLL_LIMIT} page and scroll goals combined, plus 30 custom goals. Check origin, site_id and site_version before saving. Use the exact goal with vane.stats.query and UTC dates.`,
  saveDescription: 'With vane:read and vane:goals, an owner sponsor or owner-approved site analyst or admin can create or replace one exact goal from vane.goals.list. Send the current origin and site_version. Retire by exact name without rule only with vane:manage, retire_goals and delegation_revision from vane.management.inspect. Resolve dependent funnels or experiments separately. For create or replace supply rule. Use a path or wildcard, scroll depth 1–100, or an existing event with optional property matches and currency only for revenue. Future collection only. After saving a page or scroll goal call vane.tracking.diagnose: goals[].address.looks_like names the home page or an invented address when the goal\'s address answers with the same page, so that anybody who opens it would count. Browser amounts are unconfirmed. Retry identical arguments and idempotency_key.',
  inputSchema, inspect: goalSettings, change: goalChange, conflict: 'goal_conflict',
  // A save sends nothing to the website. The test of the goal opens its address.
  note: change => {
    if (!('goal' in change) || !change.after) return {}
    const { after, config } = change, reports = config.currency ?? 'USD'
    if (after.kind !== 'event') return { address: { path: after.path, looks_like: null, detail: 'Not opened by this save. Call vane.tracking.diagnose now: it opens the address and says whether it answers with the same page as the home page or an invented address, where this goal would count anybody who opens it.' } }
    return after.revenue && after.currency !== reports && !config.rates?.some(r => r.currency === after.currency)
      ? { currency: { goal: after.currency, site: reports, detail: `The goal counts, but this site reports money in ${reports} and has no rate for ${after.currency}, so its amounts are in no revenue total. Tell the owner: Settings, More settings, Currency (or an exchange rate). No tool here changes it.` } } : {}
  },
}
