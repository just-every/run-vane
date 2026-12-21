import { proposedSite } from './commands'
import { insist, type Site } from './core'
import type { Funnel } from './funnels'
import { redactPath } from './paths'
import { cleanProps, eventName } from './properties'

const describe = (f: Funnel) => ({
  name: f.name, steps: f.steps, unit: f.crossVisit ? 'consented_visitors' : 'visits',
})

export function funnelSettings(value: Site) {
  return { site_id: value.id, origin: value.origin, site_version: value.version,
    time_zone: value.config.timeZone ?? 'UTC', consented_visitors_enabled: !!value.config.consentedVisitors,
    funnels: (value.config.funnels ?? []).map(describe) }
}

// The native form stores one definition per line. Never accept a step that
// changes on a round trip through that form or a discarded event property.
function checkStep(step: string) {
  insist(step === step.trim() && !/[<>\p{Cc}]/u.test(step), 'funnels', 'Use a single native step.')
  if (step.startsWith('goal:')) return
  if (!step.startsWith('event:')) {
    insist(redactPath(step) === step, 'personal', 'Use the stored, redacted path.')
    return
  }
  const [, name, key, value] = /^event:([^[]+)(?:\[([^=]+)=(.*)\])?$/.exec(step) ?? []
  insist(name && eventName(name) === name, 'funnels', 'Use an exact event name.')
  if (key) insist(cleanProps({ [key]: value }).kept[0]?.[1] === value, 'props', 'Use a retained property.')
}

export function funnelChange(value: Site, input: Record<string, unknown>) {
  insist(value.version === input.site_version && value.origin === input.origin,
    'funnel_conflict', 'Check the site origin and current version.', 409)
  const name = String(input.name), list = [...(value.config.funnels ?? [])]
  const index = list.findIndex(f => f.name === name)
  const existing = list[index]
  const before = existing ? describe(existing) : null
  insist((input.mode === 'create') === !before, 'funnel_conflict', 'Check the exact name and mode.', 409)
  let after = null
  if (input.mode === 'retire') {
    insist(input.steps === undefined && input.unit === undefined, 'funnels', 'Retire by name only.')
    list.splice(index, 1)
  } else {
    insist(Array.isArray(input.steps) && input.unit !== undefined, 'funnels', 'Supply steps and unit.')
    const crossVisit = input.unit === 'consented_visitors'
    insist(!crossVisit || value.config.consentedVisitors, 'funnels', 'Cross-visit funnels require consented mode.')
    input.steps.forEach(checkStep)
    const next: Funnel = { name, steps: input.steps, ...(crossVisit ? { crossVisit: true } : {}) }
    if (existing) list[index] = next
    else list.push(next)
    after = describe(next)
  }
  // Validate the whole proposal, but keep every other stored field verbatim.
  const config = { ...value.config }
  if (list.length) config.funnels = list
  else delete config.funnels
  proposedSite({ name: value.name, origin: value.origin, config }, value)
  insist(JSON.stringify(before) !== JSON.stringify(after), 'funnel_conflict', 'This definition is unchanged.', 409)
  return { funnel: name, before, after, config }
}
