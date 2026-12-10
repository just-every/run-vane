// Vane's first-run hook: the company an installing agent gave `rer setup` (src/first-run.json "content",
// written from the answers file's "company") becomes the first site Vane counts: the company's website as
// the site's origin, its name and its time zone, prepared and approved by the installer exactly as an approved
// site.create proposal makes a site, so Your sites shows its script tag and the collector counts its first
// page view. @runeditrun/rer/modules/first-run runs it once per content before the Worker serves, never in a
// demo, and a failure fails that request. It writes only while the installation has no site: the owner's own
// sites win. With no website there is nothing to count and nothing is written.
// That site is also the owner's first run (completeSuppliedFirstRun), so they are not asked to finish setup.
import type { FirstRunContent } from '@runeditrun/rer/modules/first-run'
import type { Bindings } from '../auth.server'
import { proposedSite } from './commands'
import { versioned } from './definitions'
import { localDay } from './visitors'
import { clock } from './clock'
import { uid } from './core'

/** The website's canonical origin: "example.com/about" counts https://example.com. */
function origin(website: string) {
  const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(website) ? website : `https://${website}`)
  return url.origin
}

export async function applyFirstRun(env: Bindings, content: FirstRunContent) {
  if (typeof content.website !== 'string' || !content.website.trim()) return
  if (await env.DB.prepare('SELECT 1 FROM vane_sites LIMIT 1').first()) return
  const url = origin(content.website.trim())
  const name = String(content.name ?? '').replace(/[<>@]/g, '').trim().slice(0, 80) || new URL(url).hostname
  const timeZone = typeof content.timeZone === 'string' ? content.timeZone : undefined
  const site = proposedSite({ name, origin: url, config: timeZone ? { timeZone } : {} })
  const siteId = uid(), proposalId = uid(), at = clock()
  const config = versioned(null, site.config, localDay(at, site.config.timeZone ?? 'UTC'), at)
  await env.DB.batch([
    env.DB.prepare('INSERT INTO vane_sites(id,name,origin,config_json,created_at) SELECT ?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM vane_sites)')
      .bind(siteId, site.name, site.origin, JSON.stringify(config), at),
    env.DB.prepare("INSERT INTO vane_proposals(id,command,payload_json,state,prepared_by,created_at,approved_by,approved_at) SELECT ?,'site.create',?,'approved','installer',?,'installer',? WHERE EXISTS(SELECT 1 FROM vane_sites WHERE id=?)")
      .bind(proposalId, JSON.stringify({ ...site, siteId }), at, at, siteId),
    ...([['proposal.approve', proposalId, `site.create for site ${siteId}`], ['site.create', siteId, site.origin]] as const).map(([action, subject, detail]) =>
      env.DB.prepare("INSERT INTO vane_audit(id,at,actor,action,subject,detail) SELECT ?,?,'installer',?,?,? WHERE EXISTS(SELECT 1 FROM vane_sites WHERE id=?)").bind(uid(), at, action, subject, detail, siteId)),
  ])
}

/** Complete first run once Vane counts the company's website, so the claimed owner's /app opens Your sites with
 * nothing to press. The answers apply before the owner is claimed, so this runs when the owner arrives, which also
 * catches up an installation an earlier release left at Finish setup. A restored or imported installation is left
 * to its owner, and an installation without the website answer keeps the /setup form. */
export async function completeSuppliedFirstRun(db: D1Database): Promise<void> {
  await db.prepare(`INSERT INTO oa_first_run(singleton,completed_by,completed_at)
    SELECT 1,id,? FROM oa_operators WHERE role='owner' AND status='active'
      AND EXISTS(SELECT 1 FROM vane_audit WHERE actor='installer' AND action='site.create')
      AND NOT EXISTS(SELECT 1 FROM vane_restore)
      AND NOT EXISTS(SELECT 1 FROM rer_portability_jobs WHERE kind='import' AND phase='complete')
    ORDER BY created_at,id LIMIT 1 ON CONFLICT(singleton) DO NOTHING`).bind(Date.now()).run()
}

/** The company report is the landing page for an owner opening their one supplied website. */
export async function suppliedSiteForOpen(db: D1Database): Promise<string | null> {
  return db.prepare(`SELECT s.id FROM vane_sites s
    WHERE EXISTS(SELECT 1 FROM vane_audit a WHERE a.actor='installer' AND a.action='site.create' AND a.subject=s.id)
      AND NOT EXISTS(SELECT 1 FROM vane_sites other WHERE other.id<>s.id)
      AND NOT EXISTS(SELECT 1 FROM vane_restore)
      AND NOT EXISTS(SELECT 1 FROM rer_portability_jobs WHERE kind='import' AND phase='complete')`).first<string>('id')
}
