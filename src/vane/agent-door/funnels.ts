import { funnelChange, funnelSettings } from '../funnel-settings'
import { object, type SettingTools } from './settings'

export const funnels: SettingTools = {
  scope: 'vane:funnels', clauses: ['CONV-005', 'TEAM-001', 'API-004'],
  list: 'vane.funnels.list', save: 'vane.funnels.save', service: 'Vane saved funnels',
  listTitle: 'Inspect saved funnels', saveTitle: 'Create, replace or retire one saved funnel',
  listDescription: 'With vane:read and vane:funnels and site analyst access or higher, check origin, site_version, local time zone and ordered definitions. Use vane.stats.query with dimension funnel and local dates, omitting steps for saved reports.',
  saveDescription: 'With vane:read and vane:funnels, an owner sponsor or owner-approved site analyst or admin can change one exact name from vane.funnels.list. Send current origin and site_version. Create or replace with unit and 2–8 ordered steps (paths, patterns, goal:signup or event:Signup[plan=pro]). Up to 10 definitions. Consented visitors require enabled linking. Retire by name without steps or unit. Reports apply current steps to retained activity. Retry identical arguments and idempotency_key.',
  inputSchema: object({
    site_id: { type: 'string', minLength: 1, maxLength: 100 },
    origin: { type: 'string', minLength: 1, maxLength: 1024 },
    site_version: { type: 'integer', minimum: 1 },
    // Base projects declared fields. Explicitly refuse a whole settings document.
    config: false,
    mode: { type: 'string', enum: ['create', 'replace', 'retire'] },
    name: { type: 'string', pattern: '^[a-z][a-z0-9-]{0,39}$' },
    unit: { type: 'string', enum: ['visits', 'consented_visitors'] },
    steps: { type: 'array', minItems: 2, maxItems: 8, items: { type: 'string', minLength: 1, maxLength: 220 } },
  }, ['site_id', 'origin', 'site_version', 'mode', 'name']),
  inspect: (_, value) => funnelSettings(value), change: funnelChange, conflict: 'funnel_conflict',
}
