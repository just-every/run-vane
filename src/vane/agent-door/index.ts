import { createAgentDoor, type Trust } from '../../modules/agent-door/index.ts'
import { createBusinessSettings } from '../../modules/business-settings/index.ts'
import { runtimeBindings, type Bindings } from '../../auth.server'
import { vanePeople } from './people'
import { vaneTools } from './tools'
import { vaneTeam } from './team'

export const capabilities = ['tools', 'policy', 'pause', 'audit', 'idempotency'] as const
export const notTools = [
  { clauses: ['INSTALL-001', 'INSTALL-002', 'INSTALL-003', 'INSTALL-004', 'INSTALL-005', 'INSTALL-006', 'INSTALL-007'], reason: 'installation' as const },
  { clauses: ['TEAM-002'], reason: 'installation' as const },
  // Question text and model replies are never stored (AGENT-007); the door's audit would retain the arguments.
  { clauses: ['AGENT-007'], reason: 'screen' as const },
  { clauses: ['API-002'], reason: 'connector' as const },
]
/** What a company's agent reads first: what Vane is for, the work it does here, where that work waits, and the guide. */
export const instructions = 'website visitor analytics for the company\'s own sites. Use it to read how the week went: vane.sites.list, then vane.stats.query for visitors, sources and pages against the previous week, and vane.growth.brief for Vane\'s own opportunities with their figures. Tell the owner the one thing worth doing. This door changes nothing on a site and sends nothing; the brief and its change drafts wait for the owner in Vane under Settings. Guide: https://github.com/just-every/run-vane/blob/main/docs/agents.md.'
const doorPaths = /^\/(?:mcp(?:\/|$)|agents(?:\/|$)|api\/rer\/|\.well-known\/oauth-protected-resource|rer-business)/

function trust(env: Bindings): Trust | null {
  const issuer = env.RER_OWNER_CLAIM_ISSUER, installationId = env.RER_OWNER_CLAIM_INSTALLATION_ID, keys = env.RER_OWNER_CLAIM_PUBLIC_KEYS
  if (!issuer && !installationId && !keys) return null
  if (!issuer || !installationId || !keys) throw new Error('Incomplete agent door trust')
  return { issuer, installationId, appOrigin: env.AUTH_ORIGIN, publicKeys: JSON.parse(keys) }
}

/** One production door: signed Business settings first, then the agent door, both on the installation's claim ring. */
export async function agentResponse(request: Request, original: Bindings): Promise<Response | null> {
  if (!doorPaths.test(new URL(request.url).pathname)) return null
  const env = runtimeBindings(original), ring = trust(env)
  const settings = createBusinessSettings({ db: env.DB, business: { settings: 1, values: ['display_name'], team: { roles: { admin: 'admin', member: 'member' } } }, team: vaneTeam(env),
    trust: ring ? { v: 1, issuer: ring.issuer, audience: ring.appOrigin, subject: ring.installationId, email: env.OWNER_EMAIL, keys: ring.publicKeys } : null })
  const business = await settings.handle(request)
  if (business) return business
  return createAgentDoor({ seed: 'vane', name: 'Vane', specialist: 'analytics analyst', instructions,
    db: env.DB, origin: env.AUTH_ORIGIN, trust: ring,
    capabilities, people: vanePeople(env), tools: vaneTools(env), resources: [], notTools }).handle(request)
}
