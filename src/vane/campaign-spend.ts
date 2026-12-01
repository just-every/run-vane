import { dimension, visitScope } from './analytics/visits/sql'
import { auditStatement } from './audit'
import { atomic, day, insist, inScope, role, rows, site, statement, type Actor, type Env } from './core'
import { keptValue } from './paths'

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

// Spend and both denominators come from the same read. Attribute each
// recorded goal event to its visit's first page, just as the UTM table does.
export async function campaignCosts(env: Env, siteId: string, from: string, to: string, goal: string | null): Promise<CampaignCost[]> {
 const totals = await rows<{campaign: string; usdCents: number; visits: number; goalConversions: number}>(env, `${visitScope('NULL', true)},
 spend AS (
  SELECT campaign,SUM(usd_cents) AS usdCents FROM vane_campaign_spend
  WHERE site_id=?5 AND day>=?2 AND day<?3 GROUP BY campaign
 ), traffic AS (
  SELECT spend.campaign,COUNT(*) AS visits,SUM(v.visit_goal_count) AS goalConversions FROM v
  JOIN vane_raw_events e ON e.raw_id=v.first_raw JOIN vane_raw_contexts c ON c.context=e.context
  JOIN spend ON spend.campaign=${dimension('campaign')}
  WHERE EXISTS (SELECT 1 FROM spend) GROUP BY spend.campaign
 )
 SELECT spend.*,COALESCE(traffic.visits,0) AS visits,COALESCE(traffic.goalConversions,0) AS goalConversions
 FROM spend LEFT JOIN traffic USING(campaign) ORDER BY usdCents DESC,campaign`,
 JSON.stringify([siteId]), from, to, goal, siteId)
 return totals.map(({campaign, usdCents, visits, goalConversions}) => ({
  campaign, spend: usdCents / 100, visits, goalConversions,
  costPerVisit: visits ? Math.round(usdCents / visits) / 100 : null,
  costPerConversion: goalConversions ? Math.round(usdCents / goalConversions) / 100 : null,
 }))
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
