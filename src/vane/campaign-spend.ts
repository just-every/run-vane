import { dimension, visitScope } from './analytics/visits/sql'
import { auditStatement } from './audit'
import { atomic, day, insist, inScope, role, rows, site, statement, type Actor, type Env } from './core'
import { keptValue } from './paths'
import type { VisitRow } from './visits'

interface CampaignSpend {
 day: string
 campaign: string
 usdCents: number
}

export function recentCampaignSpend(env: Env, siteId: string) {
 return rows<CampaignSpend>(env, 'SELECT day,campaign,usd_cents AS usdCents FROM vane_campaign_spend WHERE site_id=? ORDER BY day DESC,campaign LIMIT 20', siteId)
}

export interface CampaignCost {
 campaign: string
 spend: number
 visits: number
 goalConversions: number
 costPerVisit: number | null
 costPerConversion: number | null
}

// Use the same native visits as the UTM table. A recorded goal on any page
// of a visit is attributed to the visit's first page, once per goal event.
export async function campaignCosts(env: Env, siteId: string, from: string, to: string, goal: string | null, visits: VisitRow[]): Promise<CampaignCost[]> {
 const spend = await rows<{campaign: string; usdCents: number}>(env, `SELECT campaign,SUM(usd_cents) AS usdCents
  FROM vane_campaign_spend WHERE site_id=? AND day>=? AND day<? GROUP BY campaign ORDER BY usdCents DESC,campaign`, siteId, from, to)
 const byCampaign = new Map(visits.map(row => [row.label, row]))
 const converting = spend.filter(row => byCampaign.get(row.campaign)?.conversions).map(row => row.campaign)
 const goalCounts = converting.length ? await rows<{campaign: string; n: number}>(env, `${visitScope()}
  SELECT ${dimension('campaign')} AS campaign,SUM(v.visit_goal_count) AS n FROM v
  JOIN vane_raw_events e ON e.raw_id=v.first_raw JOIN vane_raw_contexts c ON c.context=e.context
  WHERE v.visit_goal_count>0 AND ${dimension('campaign')} IN (SELECT value FROM json_each(?5)) GROUP BY campaign`,
  JSON.stringify([siteId]), from, to, goal, JSON.stringify(converting)) : []
 const goalsByCampaign = new Map(goalCounts.map(row => [row.campaign, row.n]))
 return spend.map(({campaign, usdCents}) => {
  const visits = byCampaign.get(campaign)?.visits ?? 0
  const goalConversions = goalsByCampaign.get(campaign) ?? 0
  return {campaign, spend: usdCents / 100, visits, goalConversions,
   costPerVisit: visits ? Math.round(usdCents / visits) / 100 : null,
   costPerConversion: goalConversions ? Math.round(usdCents / goalConversions) / 100 : null}
 })
}

export async function saveCampaignSpend(env: Env, actor: Actor, input: {siteId: string; day?: unknown; campaign?: unknown; usd?: unknown}, remove: boolean) {
 role(actor)
 inScope(actor, input.siteId)
 const value = await site(env, input.siteId)
 const date = input.day
 const dateMs = typeof date === 'string' ? Date.parse(date) : NaN
 insist(typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(dateMs) && day(dateMs) === date, 'campaign_spend_day', 'Enter a valid spend date.')
 const campaign = keptValue(input.campaign)
 insist(typeof input.campaign === 'string' && input.campaign.trim() === campaign && campaign !== 'none' && !/[\u0000-\u001f\u007f]/.test(campaign), 'campaign_spend_campaign', 'Enter the UTM campaign value as plain text of up to 100 characters, without personal information.')
 if (remove) {
  await atomic(env, actor, [
   statement(env, 'DELETE FROM vane_campaign_spend WHERE site_id=? AND day=? AND campaign=?', value.id, date, campaign),
   auditStatement(env, actor.id, 'campaign-spend.remove', value.id, date),
  ])
  return
 }
 const usd = typeof input.usd === 'string' ? input.usd.trim() : ''
 const amount = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(usd)
 insist(amount, 'campaign_spend_usd', 'Enter USD spend from 0 to 999999999.99, with up to two decimal places.')
 const usdCents = Number(amount[1]) * 100 + Number((amount[2] ?? '').padEnd(2, '0'))
 await atomic(env, actor, [
  statement(env, `INSERT INTO vane_campaign_spend(site_id,day,campaign,usd_cents) VALUES(?,?,?,?)
   ON CONFLICT(site_id,day,campaign) DO UPDATE SET usd_cents=excluded.usd_cents`, value.id, date, campaign, usdCents),
  auditStatement(env, actor.id, 'campaign-spend.save', value.id, date),
 ])
}
