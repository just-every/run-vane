import { insist, type Env, type Site } from './core'
import { clock } from './clock'
import { consentedPage } from './consented'
import { gapSql } from './definitions'
import { rawEvent, rawVisitorPredicate } from './raw'
import { sourceNameSql } from './sources'
import { ENGAGEMENT_WINDOW_MS } from './visits'

// The visit's source for a site's join links (a[data-vane-join]). The script asks once per counted page load and
// writes the answer onto those links as utm_source, utm_medium and utm_campaign, so a billing or signup seed can
// read the source back at signup. The answer is the visit's first page load's values (DASH-004), with the source
// named as the source breakdown names it (DASH-014): identical for every visitor from that source, so it carries
// no identifier, and the visit ends at the site's local midnight, so nothing links one day to the next. Only a page load Vane counted, within
// 30 minutes, under the consent that counted it, gets an answer.
export async function joinSource(request: Request, env: Env, value: Site, payload: any) {
 insist(Object.keys(payload ?? {}).every(key => ['id', 'siteId'].includes(key)) && /^[a-f0-9-]{36}$/.test(payload.id), 'fields', 'A join-source request carries only the site and page-load IDs.')
 const at = clock()
 const load = await rawEvent<{ kind: string; at: number | null; day: string; visitor: string | null; consented_visitor: string | null; consented_created_at: number | null; consented_expires_at: number | null }>(
  env, value.id + ':' + payload.id, 'kind,at,day,visitor,consented_visitor,consented_created_at,consented_expires_at')
 insist(load?.kind === 'pageview' && typeof load.at === 'number' && load.visitor, 'page_load', 'No counted page load has this ID.', 404)
 consentedPage(value.config, request, load, at)
 insist(at - load.at <= ENGAGEMENT_WINDOW_MS, 'expired', 'Ask for the join source within 30 minutes of the page load.', 409)
 const own = rawVisitorPredicate(value.id, load.day, load.visitor, 'e')
 const entry = await env.DB.prepare(`SELECT ${sourceNameSql(value.config.sourceRules)} AS source,utm_medium AS medium,campaign FROM (
   SELECT e.id,e.at,e.source,e.utm_medium,e.campaign,LAG(e.at) OVER (ORDER BY e.at,e.id) AS prev_at,${gapSql('e')} AS gap
   FROM vane_events e WHERE ${own.sql} AND e.kind='pageview' AND e.at IS NOT NULL AND e.at<=?)
  WHERE prev_at IS NULL OR at-prev_at>gap ORDER BY at DESC,id DESC LIMIT 1`)
  .bind(...own.values, load.at).first<{ source: string; medium: string | null; campaign: string | null }>()
 insist(entry, 'page_load', 'No counted page load has this ID.', 404)
 return { source: entry.source, medium: entry.medium || null, campaign: entry.campaign && entry.campaign !== 'none' ? entry.campaign : null }
}
