import { policyState } from '../../modules/agent-door/policy-store.ts'
import { authenticate, type Admission } from '../../modules/agent-door/credentials.ts'
import { createAgentDoor, isAgentDoorPath, type AgentDoorOptions } from '../../modules/agent-door/index.ts'
import { withOwnKeys } from '../../modules/agent-door/own-keys.ts'
import { createBusinessSettings } from '../../modules/business-settings/index.ts'
import { runtimeBindings, type Bindings } from '../../auth.server'
import { vaneAnswers } from './answers'
import { bringsOwnKey, ownKeyScopes } from './own-key'
import { doorTrust } from './trust'
import { requestScopes, vanePeople } from './people'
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
export const instructions = `website visitor analytics for the company's own sites. Start with vane.sites.list. If it is empty, ask the owner to add the site in Vane: next holds what they enter. An owner's own key from /agents/keys holds its scopes already. If a scope is missing there, ask the owner for a Look and work key: there is nothing to request, and vane:manage and vane:history are not for these keys. Each saved goal, funnel or note moves the site's site_version, so save one, wait for it if the owner is asked, and read the list again before the next. First use, from installation to a first decision: https://github.com/just-every/run-vane/blob/main/docs/agents.md#from-a-new-site-to-a-first-decision. For launch timing only, request vane:read and separate vane:annotations. Use vane.annotations.list for your own site-local notes. Pass next_cursor as cursor on the same query until null. Use vane.annotations.save under live policy. Check the current chart and compare traffic separately. Saved investigations are historical snapshots. Ask a current owner to rerun. Timing does not prove attribution. With vane:read and separate vane:funnels use vane.funnels.list to check origin and site_version, then vane.funnels.save to create, replace or retire one ordered definition under live policy. Compare saved and inline steps with vane.stats.query dimension funnel over site-local dates. With additional vane:goals use vane.goals.list to check origin and site_version, then vane.goals.save for one future rule under live policy. To retire a goal require vane:manage, retire_goals and delegation_revision from vane.management.inspect. Send mode retire without rule. Analysts and admins need owner approval for either save by default. For ongoing changes the owner can opt in a specific agent, sponsor and site in Team. Also request vane:manage and call vane.management.inspect. Only for enabled rights pass its delegation_revision on the save. Live policy, reviews and holds still apply. Measure with vane.stats.query, goal and filters like utm_campaign:is:spring in UTC. Browser revenue is unconfirmed. With separate vane:rollup and vane:read, site admins and owners can save ordered site_ids with vane.rollups.create, find rollup_id with vane.rollups.list and compare totals with vane.rollups.read (to exclusive). If awaitingFirstEvent is true, no visit is recorded yet: call vane.tracking.diagnose with vane:read and send its handover.request, which holds the exact tag and any open consent choice and says who does each. Consent is the company's legal choice, never yours. Site admins and owners also get a public scan. With separate vane:repair permission, use vane.tracking.capture before and after a rename, vane.tracking.repair with the broken run_id, then vane.tracking.verify with fix_id. Compare ended weekdays with diagnose using fix_id, compared_from, compared_to, from and to. To reverse a selector addition use repair with the original run_id and rollback_fix_id. Follow the company decision. Wait for a decision, then keep the original arguments and requestState for a read or idempotency_key for a write. Check the original decision in the receipt separately from current policy. A refusal cannot resolve an earlier effect. Reconcile it before starting new work. Reacquire expired access without changing scope. Zero recorded visits alone cannot tell you whether the tag is present. For organic landing pages use vane.search.pages with additional vane:search permission. Google uses Pacific dates by default. For Bing set source to bing and compare whole weeks of source dates. For an exact recheck require page in tools/list and matching selection.value in the result. Verify the returned source and keep weekly top pages separate from daily site totals. Use vane.stats.query to compare visitors, sources and pages for seven ended local days with the previous week. Use the same exclusive to date with vane.growth.preview for a read or vane.growth.brief to save owner drafts. Recommend one action supported by the visible opportunities and their figures, or report the evidence gap. To move a company here from Google Analytics, Plausible or another product, an owner grants an agent connected through the Business additional vane:history: vane.history.preview checks an export file, vane.history.apply saves it, vane.history.read compares it and vane.history.undo removes it. Choose retention first and save goals last. Guides: https://github.com/just-every/run-vane/blob/main/docs/move-from-google-analytics.md and https://github.com/just-every/run-vane/blob/main/docs/move-from-plausible.md. Imported figures belong to the old product. Each guide says how to take everything out again as CSV files, which the owner downloads. For a goal's number (qualified visits, signups, first results, exports), call vane.stats.query with goal and UTC from/to dates (dates site uses the site's own days, as other statistics do): report value only when status is complete or partial (with its reasons); no_source and read_failed have no figure. Add compare to see whether the rate differs after a change. It cannot show the cause. To learn which source led to a paid join, the site marks its join links with data-vane-join; Vane writes the visit's source onto them as utm_source/utm_medium/utm_campaign and the billing seed counts paid joins by that label. A selector repair changes live tracking. No source is published. The owner reviews the brief and local drafts in Settings. Guide: https://github.com/just-every/run-vane/blob/main/docs/agents.md.`
const businessPaths = ['/api/rer/business-settings', '/rer-business-logo', '/rer-business.css']

/** One production door: signed Business settings first, then the agent door, both on the installation's claim ring. */
export async function agentResponse(request: Request, original: Bindings): Promise<Response | null> {
  const path = new URL(request.url).pathname
  if (!isAgentDoorPath(path) && !businessPaths.includes(path)) return null
  const env = runtimeBindings(original), ring = doorTrust(env)
  const settings = createBusinessSettings({ db: env.DB, business: { settings: 1, values: ['display_name'], team: { roles: { admin: 'admin', member: 'member' } } }, team: vaneTeam(env),
    trust: ring ? { v: 1, issuer: ring.issuer, audience: ring.appOrigin, subject: ring.installationId, email: env.OWNER_EMAIL, keys: ring.publicKeys } : null })
  const business = await settings.handle(request)
  if (business) return business
  // The door takes no "Look only" scope that opens a writing tool, and vane:read opens the weekly brief to Business agents.
  // They keep it: only their calls to /mcp are answered without own keys. Every other request has them, without the brief.
  const ownKeys = !/^\/mcp(?:\/|$)/.test(path) || bringsOwnKey(request)
  const options:AgentDoorOptions={ ...(ownKeys ? { ownKeys: ownKeyScopes } : {}), seed: 'vane', name: 'Vane', specialist: 'analytics analyst', instructions,
    db: env.DB, origin: env.AUTH_ORIGIN, trust: ring,
    currentScopes: requestScopes(env),
    capabilities, people: vanePeople(env), tools: [], resources: [], notTools, answers: vaneAnswers,
    // The door resolves the native person on each request. Only the saved brief
    // requires ownership among the tools sharing vane:read (see agentSite).
    filterTools: ({ person }, names) => person.role === 'owner' ? names : names.filter(name => name !== 'vane.growth.brief'),
  }
  options.tools=vaneTools(env,async ctx=>{
    // Held actions run on the signed-in approver request under Base's saved admission.
    // A polling MCP request also carries the original approvers. Recheck
    // its own bearer before returning a fresh private read. It is usually a
    // later one with its own consent: the read stays bound to the consent
    // that asked, and the door checks the collecting one.
    if (ctx.approvers.length && !request.headers.has('authorization')) return true
    const state = await policyState({ options, tools: options.tools, now: Date.now })
    const admission: Admission = { ...state }
    const live = await authenticate(withOwnKeys(options), request, state.business, admission)
    return !admission.policyBehind && !!live && live.agent.id === ctx.agent.id && live.person.id === ctx.person.id &&
      (ctx.approvers.length > 0 || live.consent === ctx.consent) && ctx.scopes.every(scope => live.scopes.includes(scope))
  }, ownKeys)
  return createAgentDoor(options).handle(request)
}
