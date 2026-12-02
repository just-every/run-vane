import { withFirstRun, type FirstRunContent } from '@runeditrun/rer/modules/first-run'
import { fontHead } from '../base/font-head'
import { admitted, baseOwnerClaim } from '../base/setup-state'
import { themeFrame } from '../base/theme-frame'
import declaration from '../first-run.json'
import { identity } from '../identity'
import { insist, statement, uid, type Env } from './core'
import { cleanSite } from './privacy'
import { escape } from './views/html'

const content = (declaration as { content?: FirstRunContent }).content
const website = typeof content?.website === 'string' ? new URL(content.website) : undefined
const action = 'site.first-run'
const fresh = `NOT EXISTS (SELECT 1 FROM oa_first_run)
  AND NOT EXISTS (SELECT 1 FROM vane_sites)
  AND NOT EXISTS (SELECT 1 FROM vane_proposals)
  AND NOT EXISTS (SELECT 1 FROM vane_deletions)
  AND NOT EXISTS (SELECT 1 FROM vane_restore)
  AND NOT EXISTS (SELECT 1 FROM vane_audit WHERE action IN ('site.create', 'site.delete', 'site.import', ?))`

async function applyFirstRun(env: Env, company: FirstRunContent) {
  if (!website || !await statement(env, `SELECT 1 WHERE ${fresh}`, action).first()) return

  // Setup accepts a longer company name than a site's label. The Lobby still uses the full app name.
  const name = String(company.name ?? identity.deployment).replace(/[<>@]/g, '').slice(0, 80).trim() || website.hostname
  const goals = company.goals
  insist(goals === undefined || (goals !== null && typeof goals === 'object' && !Array.isArray(goals)
    && !Object.hasOwn(goals, '__proto__') && Object.values(goals).every(path => typeof path === 'string' && !path.includes('@'))),
    'goals', 'company.goals must map goal names to page paths, for example {"signup":"/thanks"}.')
  const site = cleanSite({
    name, origin: website.origin, timeZone: company.timeZone, currency: company.currency, goals,
    consent: 'required',
  })
  const id = uid(), now = Date.now()
  await env.DB.batch([
    statement(env, `INSERT INTO vane_sites(id,name,origin,config_json,created_at)
      SELECT ?,?,?,?,? WHERE ${fresh}`, id, site.name, site.origin, JSON.stringify(site.config), now, action),
    statement(env, `INSERT INTO vane_audit(id,at,actor,action,subject,detail)
      SELECT ?,?,'installer',?,id,'Registered from setup answers with analytics consent required'
      FROM vane_sites WHERE id=?`, uid(), now, action, id),
    statement(env, `INSERT INTO oa_first_run(singleton,completed_by,completed_at)
      SELECT 1,claim_id,? FROM oa_bootstrap WHERE EXISTS (SELECT 1 FROM vane_sites WHERE id=?)`, now, id),
  ])
}

type Worker = Required<Pick<ExportedHandler<Env>, 'fetch' | 'scheduled'>>

export function withCompanyFirstRun(worker: Worker): Worker {
  if (!website) return worker
  const seeded = withFirstRun<Env, Worker>(worker, { content, apply: applyFirstRun })
  let claimed = false
  // The installer's first health check precedes the owner claim. Defer the shared
  // hook until the claim exists so its completion record can refer to a real owner.
  const ready = async (env: Env) => env.RER_DEMO !== '1' && (claimed ||= await baseOwnerClaim(env.DB))
  return {
    async fetch(request, env, execution) {
      return (await ready(env) ? seeded : worker).fetch(request, env, execution)
    },
    async scheduled(controller, env, execution) {
      return (await ready(env) ? seeded : worker).scheduled(controller, env, execution)
    },
  }
}

export async function companyLobbyResponse(request: Request, env: Env): Promise<Response | null> {
  if (!website || env.RER_DEMO === '1' || new URL(request.url).pathname !== '/'
    || !['GET', 'HEAD'].includes(request.method) || !admitted(request, env.AUTH_ORIGIN)) return null
  // Publish only the website declared in setup while its origin matches the first site.
  if (!await statement(env, `SELECT 1 FROM vane_audit a JOIN vane_sites s ON s.id=a.subject
    WHERE a.action=? AND s.origin=?`, action, website.origin).first()) return null

  const name = escape(identity.deployment)
  const frame = await themeFrame({ href: identity.theme, accentColor: identity.accentColor, productName: 'Vane' })
  const html = `<!doctype html><html lang="en"${frame.htmlClass}><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1"><title>${name} · Website analytics</title>
    ${fontHead}${frame.head}</head><body><main>${frame.brand}
    <h1>${name}</h1>
    <p>Website analytics and visitor privacy</p>
    <p><a href="${escape(website.href)}">Visit the company website</a></p>
    <p><a href="/methodology">How Vane measures visits</a></p>
    <p><a href="/signin?returnTo=%2Fapp">Staff sign in</a></p>
    </main></body></html>`
  return new Response(request.method === 'HEAD' ? null : html, { headers: {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
    'x-rer-document': 'lobby',
    'content-security-policy': `default-src 'none'; ${frame.policy}; base-uri 'none'; frame-ancestors 'none'`,
  } })
}
