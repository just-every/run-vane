import type { ToolContext } from '../../modules/agent-door/index.ts'
import { digest, type Site } from '../core'
import type { SettingChange } from '../delegated-settings'
import { ownKeyCall } from './own-key'

// A sponsor's decision history can outlive access to the site, even on
// an older Worker. Bind the request without copying it into person queues.
export async function privateSelection(tool: string, args: Record<string, unknown>, ...prior: unknown[]) {
  const fingerprint = await digest(JSON.stringify([tool, args, ...prior]))
  return { items: ['Verify the private request before deciding.', 'Selection SHA-256 ' + fingerprint] }
}

/** An owner sees every site and decides about their own agent, so they read what changes.
 * The door keeps `text` only while the request waits. The fingerprint stays. */
export async function ownSelection(ctx: ToolContext, value: Site, words: string[], selection: ReturnType<typeof privateSelection>) {
  const { items } = await selection
  return ownKeyCall(ctx) ? { text: [...words, `Site: ${value.name}, ${value.origin}`].join('\n'), items: items.slice(1) } : { items }
}

const modes: Record<string, string> = { create: 'Add', replace: 'Replace', retire: 'Remove' }

/** One line for the change, then the setting as it is and as it would be. */
export const changeWords = (mode: unknown, subject: string, before: string | null, after: string | null) =>
  [`${modes[String(mode)]} ${subject}`, ...(before ? ['Now: ' + before] : []), ...(after ? ['New: ' + after] : [])]

export function settingWords(change: SettingChange, mode: unknown): string[] {
  if ('funnel' in change) {
    const steps = (saved: typeof change.before) => saved && `${saved.steps.join(' → ')}, counted by ${saved.unit === 'visits' ? 'visit' : 'consented visitor'}`
    return changeWords(mode, `the funnel "${change.funnel}"`, steps(change.before), steps(change.after))
  }
  const rule = (saved: typeof change.before) => {
    if (!saved) return null
    const props = Object.entries(saved.props ?? {}).map(([key, value]) => ` with ${key} ${value}`).join('')
    if (saved.kind === 'page') return `visits to the page ${saved.path}${props}`
    if (saved.kind === 'scroll') return `scrolling ${saved.depth}% of the page ${saved.path}${props}`
    return `the event ${saved.event}${props}${saved.revenue ? `, with revenue${saved.currency ? ' in ' + saved.currency : ''}` : ''}`
  }
  return changeWords(mode, `the goal "${change.goal}"`, rule(change.before), rule(change.after))
}
