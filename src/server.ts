import { runGrowthBriefs } from './vane/agent/growth'
import { checkoutWebhook } from './vane/checkout-webhook'
import { evidenceDoor } from './vane/movement/evidence'
import { securityFence } from './vane/security/routes'
import { rawOperatorAuth } from './auth.server'
import { resolveProxy } from './vane/proxy/ingress'
import { agencyHostResponse } from './vane/agency/domains'
import { runChatReports } from './vane/chat/delivery'
import { sync as syncBing } from './vane/bing'
import { withDemo } from './modules/demo/index.mjs'
import { seedDemo } from './demo'
import { withFirstRun, type FirstRunContent } from '@runeditrun/rer/modules/first-run'
import { applyFirstRun } from './vane/first-run'
import firstRun from './first-run.json'
import { collector } from './vane/collect'
import { localVisitor } from './vane/local-visitor'
import { wordpressPluginResponse } from './vane/wordpress'
import { perfResponse } from './vane/performance'
import { methodologyResponse } from './vane/methodology'
import { publicStatsResponse } from './vane/public'
import { shareResponse } from './vane/share'
import { autoEventResponse } from './vane/auto-events'
import { customEventResponse } from './vane/custom-events'
import { exposureResponse } from './vane/experiments'
import { expireSalts } from './vane/visitors'
import { expireKept } from './vane/segments'
import { runExports } from './vane/warehouse'
import { runWebhooks } from './vane/webhooks'
import { runCompanyNumbers } from './vane/company-numbers'
import { settleRestored } from './vane/after-restore'
import { runReports, unsubscribeResponse } from './vane/email-reports'
import { mailEventResponse } from './vane/mail-events'
import { sync as syncSearchConsole } from './vane/search-console'
import { runAlerts } from './vane/traffic-alerts'
import { runHealth } from './vane/tracking-health'
import { runFollowUps } from './vane/follow-up'
import { runTrackingPursuits } from './vane/agent/pursuit'
import { clock, clockResponse } from './vane/clock'
import { vaneResponse } from './vane/routes'
import { apiDoor } from './vane/api-door'
import { agentResponse } from './vane/agent-door/index'
import { expireAgentAuthority } from './vane/agent-door/maintenance'
import { annotationDoor } from './vane/annotation-door'
import { githubReleaseDoor } from './vane/github-releases'
import { rejectedResponse } from './base/rejected-response'
import start from '@tanstack/react-start/server-entry'
import { Hono } from 'hono'
import { each } from './vane/each'
import { dispatch } from './base/dispatch'
import { staticAssetResponse } from './base/static-assets'
import { deploymentHealth } from './base/deployment-health'
import { lobbyResponse } from './base/lobby'
import { setupStateResponse } from './base/setup-state'
import { authResponse, runtimeBindings, type Bindings } from './auth.server'
import { identity } from './identity'
import { brandCssResponse, installedTheme } from './vane/installed-brand'

const installedIdentity = { ...identity, theme: installedTheme.href }
const api = new Hono<{ Bindings: Bindings }>()
api.get('/health', (context) => context.json({ status: 'ok', ...deploymentHealth(context.env) }))

// Start documents keep their own cache policy and add no-transform, so no proxy
// rewrites the HTML React hydrates (Cloudflare's email address obfuscation
// honours it; src/base/hydration/README.md).
function noTransform(response: Response): Response {
  const headers = new Headers(response.headers), policy = headers.get('cache-control')
  headers.set('cache-control', policy ? `${policy}, no-transform` : 'no-transform')
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
}

// The site an installing agent gave rer setup (src/first-run.json) is counted from the first start.
export default withDemo(withFirstRun<Bindings, ExportedHandler<Bindings>>({
  async fetch(request, env, execution) {
    request = localVisitor(request, runtimeBindings(env))
    const agency = await agencyHostResponse(request, runtimeBindings(env))
    if (agency) return agency
    const proxied = await resolveProxy(request, runtimeBindings(env))
    if (proxied instanceof Response) return proxied
    if (proxied) request = proxied.request as typeof request
    const clocked = await clockResponse(request, runtimeBindings(env))
    if (clocked) return clocked
    const asset = brandCssResponse(request) ?? await staticAssetResponse(request, env)
    if (asset) return asset
    const custom = await customEventResponse(request, env)
    if (custom) return custom
    const exposure = await exposureResponse(request, env)
    if (exposure) return exposure
    const automatic = await autoEventResponse(request, env)
    if (automatic) return automatic
    const measured = await perfResponse(request, runtimeBindings(env))
    if (measured) return measured
    const collected = await collector(request, env)
    if (collected) return collected
    if (proxied) return new Response(null, {status:404})
    const plugin = wordpressPluginResponse(request)
    if (plugin) return plugin
    const checkout = await checkoutWebhook(request, runtimeBindings(env))
    if (checkout) return checkout
    const evidence = await evidenceDoor(request, runtimeBindings(env))
    if (evidence) return evidence
    const annotated = await annotationDoor(request, runtimeBindings(env))
    if (annotated) return annotated
    const released = await githubReleaseDoor(request, runtimeBindings(env))
    if (released) return released
    const methodology = await methodologyResponse(request)
    if (methodology) return methodology
    const stats = await publicStatsResponse(request, runtimeBindings(env))
    if (stats) return stats
    const shared = await shareResponse(request, runtimeBindings(env))
    if (shared) return shared
    const unsubscribed = await unsubscribeResponse(request, runtimeBindings(env))
    if (unsubscribed) return unsubscribed
    const mailEvent = await mailEventResponse(request, runtimeBindings(env))
    if (mailEvent) return mailEvent
    const keyed = await apiDoor(request, env)
    if (keyed) return keyed
    const door = await agentResponse(request, env)
    if (door) return door
    const held = await securityFence(request,runtimeBindings(env),rawOperatorAuth(runtimeBindings(env)))
    if (held) return held
    const auth = await authResponse(request, env, work => execution.waitUntil(work))
    if (auth) return auth
    const vane = await vaneResponse(request, env)
    if (vane) return vane
    // The installed variant: the Lobby at / and the public claim state it reads.
    // Local dev serves the saved origin's data at its own port (RER_DEV_ORIGIN).
    const state = await setupStateResponse(request, runtimeBindings(env))
    if (state) return state
    const lobby = await lobbyResponse(request, runtimeBindings(env), installedIdentity)
    if (lobby) return lobby
    return rejectedResponse(request, await dispatch(request, () => api.fetch(request, env, execution), async () => noTransform(await start.fetch(request))))
  },
  // METRIC-001: visitor salts are deleted 24 hours after creation, even when no page load arrives.
  // API-002: each scheduled warehouse export sends the dates that have ended since its last run.
  async scheduled(_controller, env) {
    const bindings=runtimeBindings(env)
    // Before anything is sent: a restored backup must not repeat what its source already sent.
    await settleRestored(bindings, clock())
    const sources=Promise.allSettled([syncSearchConsole(bindings, clock()),syncBing(bindings, clock())])
    // One job that fails must not hold back the ones after it: a refused export or a damaged row would otherwise stop
    // every report, alert and health check on every tick. Each runs in turn; the tick still ends as failed.
    await each([
      ()=>expireSalts(bindings, clock()),
      ()=>expireAgentAuthority(bindings.DB),
      ()=>expireKept(bindings, clock()),
      ()=>runExports(bindings, clock()),
      // API-003: queue ended minutes' goal conversions and send due webhook deliveries.
      ()=>runWebhooks(bindings, clock()),
      // The owner's weekly report can include the draft prepared on this same tick.
      ()=>runGrowthBriefs(bindings, clock()),
      // REPORT-001: due email reports and their retries.
      ()=>runReports(bindings, clock()),
      ()=>runChatReports(bindings, clock()),
      ()=>runAlerts(bindings, clock()),
      // ALERT-002: each site's daily tracking-health check at the owner's local time.
      ()=>runHealth(bindings, clock()),
      ()=>runTrackingPursuits(bindings, clock()),
      ()=>runFollowUps(bindings, clock()),
      // Each ended hour's visits to the company's Run Edit Run Business (MAIL_PROVIDER=rer only).
      ()=>runCompanyNumbers(bindings, clock()),
      async()=>{for(const result of await sources)if(result.status==='rejected')throw result.reason},
    ], job=>job())
  },
} satisfies ExportedHandler<Bindings>, { content: (firstRun as { content?: FirstRunContent }).content, apply: applyFirstRun }), { seed: seedDemo })
