import type { OwnKeyOptions, Principal } from '../../modules/agent-door/index.ts'

/** What an owner opens to an agent they run themselves, on /agents/keys.
 * Left out: vane:manage, which only a Business agent with a delegation uses, and vane:history, which can remove an import. */
export const ownKeyScopes: OwnKeyOptions = {
  look: ['vane:read', 'vane:search'],
  work: ['vane:repair', 'vane:rollup', 'vane:goals', 'vane:funnels', 'vane:annotations'],
}

/** A call made with an owner's own key. A Business call always names its consent. */
export const ownKeyCall = (call: Pick<Principal, 'agent' | 'clientId' | 'consent'>) =>
  !call.consent && call.agent.id.startsWith('own:') && call.clientId === 'own-key:' + call.agent.id.slice(4)

/** Reads the bearer only to choose the door's options. The door itself decides whether the key works. */
export const bringsOwnKey = (request: Request) => /^Bearer[ \t]+rerk_/i.test(request.headers.get('authorization') ?? '')
