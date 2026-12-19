import { createAgentDoor, type Trust } from '../../modules/agent-door/index.ts'
import { createBusinessSettings } from '../../modules/business-settings/index.ts'
import { runtimeBindings, type Bindings } from '../../auth.server'
import { vaneAnswers } from './answers'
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
export const instructions = `website visitor analytics for the company's own sites. Start with vane.sites.list. If awaitingFirstEvent is true, no visit is recorded yet: a person runs Settings → Verify installation on the page, then re-read vane.sites.list. Zero recorded visits alone cannot tell you whether the tag is present. Use vane.stats.query to compare visitors, sources and pages for seven ended local days with the previous week. Use the same exclusive to date for vane.growth.brief. Recommend one action supported by the visible opportunities and their figures, or report the evidence gap. For a goal's number (qualified visits, signups, first results, exports), call vane.stats.query with goal and UTC from/to dates: report value only when status is complete or partial (with its reasons); no_source and read_failed have no figure. To learn which source led to a paid join, the site marks its join links with data-vane-join; Vane writes the visit's source onto them as utm_source/utm_medium/utm_campaign and the billing seed counts paid joins by that label. Nothing is sent or changed on the site. The owner reviews the brief and local drafts in Settings. Guide: https://github.com/just-every/run-vane/blob/main/docs/agents.md.`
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
    capabilities, people: vanePeople(env), tools: vaneTools(env), resources: [], notTools, answers: vaneAnswers }).handle(request)
}
