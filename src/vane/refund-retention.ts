import { day, rows, type Config, type Env, type Site } from './core'
import { RETENTION_CHOICES, retentionChoice, retentionCutoff } from './retention'
import { localDay } from './visitors'

export const checkoutCutoff = (config: Config, at: number) =>
  retentionCutoff(config, localDay(at, config.timeZone ?? 'UTC')) ?? ''

// Even an unknown rule could keep no less than 30 days. UTC+14 is the
// furthest ahead the site's calendar could have been in a missing interval.
const latestPossible = (at: number) => day(at + 14 * 3600000 - 30 * 86400000)
type Approval = { version: number, at: number, policy: string }
type Limits = { current: string, limitedBefore: string, unknownBefore: string }

// Use only explicit earlier settings. Never fill gaps with today's default.
function priorCutoff(approval: Approval, last: number) {
  const policy = JSON.parse(approval.policy)
  if (policy.retainForever === 1) return ''
  if (!policy.timeZone || !(policy.retentionDays || policy.retentionMonths) ||
      !Object.hasOwn(RETENTION_CHOICES, retentionChoice(policy))) return null
  try {
    return checkoutCutoff(policy, last)
  } catch (error) {
    if (error instanceof RangeError) return null // e.g. a zone no longer recognized here
    throw error
  }
}

/** An extension can reopen the webhook without recovering earlier updates.
 * Within one approved policy the cutoff only advances. Its last instant,
 * in its own time zone, therefore covers the whole interval. The greatest
 * such cutoff counts each exposed payment once, even after several changes. */
export async function refundLimits(env: Env, site: Site, from: string, now: number): Promise<Limits> {
  const current = checkoutCutoff(site.config, now)
  const limits = { current, limitedBefore: current, unknownBefore: '' }
  const latest = latestPossible(now)
  if (from >= latest || current >= latest) return limits

  // Creation installs version 1. Each change names the version it replaced.
  // Site transfers, unlike whole-store restores, don't carry these approvals.
  const approvals = await rows<Approval>(env, `
    SELECT CASE WHEN command='site.create' THEN 1 ELSE json_extract(payload_json,'$.version')+1 END AS version,
      approved_at AS at, json_object(
        'timeZone', json_extract(payload_json,'$.config.timeZone'),
        'retentionDays', json_extract(payload_json,'$.config.retentionDays'),
        'retentionMonths', json_extract(payload_json,'$.config.retentionMonths'),
        'retainForever', json_extract(payload_json,'$.config.retainForever')) AS policy
    FROM vane_proposals WHERE state='approved' AND command IN ('site.create','site.configure')
      AND json_valid(payload_json) AND json_extract(payload_json,'$.siteId')=? AND approved_at<=?
    ORDER BY approved_at, version`, site.id, now)
  const first = approvals[0]
  if (!first) return { ...limits, unknownBefore: latest }
  if (first.version !== 1) limits.unknownBefore = latestPossible(first.at - 1)
  for (const [i, rule] of approvals.entries()) {
    const next = approvals[i + 1]
    if (!next && rule.version === site.version) break // live cutoff already included
    const last = next ? next.at - 1 : now
    if (last < rule.at) continue
    // With a missing successor we know the cutoff at approval, but cannot
    // assume the rule lasted until the next surviving record.
    const gap = next?.version !== rule.version + 1
    const cutoff = priorCutoff(rule, gap ? rule.at : last)
    if (gap || cutoff === null) limits.unknownBefore = latestPossible(last)
    if (cutoff && cutoff > limits.limitedBefore) limits.limitedBefore = cutoff
  }
  return limits
}

// Use the payment's own day, including for a renewal. A known limit takes
// precedence over uncertainty. Neither is evidence of an attempted refund.
export const refundRisk = (limited: string, unknown: string) => `CASE WHEN o.gross_minor>o.refunded_minor THEN
  CASE WHEN o.day<${limited} THEN 'limited' WHEN o.day<${unknown} THEN 'unknown' END END`
export const refundCounts = `COUNT(*) FILTER (WHERE refund_risk='limited') AS refund_limited,
  COUNT(*) FILTER (WHERE refund_risk='unknown') AS refund_unknown`
export interface RefundCounts { refund_limited: number, refund_unknown: number }

export function refundCoverage({ current, limitedBefore, unknownBefore }: Limits, limited: boolean, unknown: boolean) {
  const earlier = limited && limitedBefore > current
  const detail = [
    earlier && `An earlier rule excluded orders before ${limitedBefore}. Extending history cannot recover missed updates.`,
    current ? `Vane now refuses updates for orders before ${current}.` : 'There is no current retention cutoff.',
    unknown && `Some approved settings are missing or incomplete. Orders before ${unknownBefore} could have crossed an earlier cutoff.`,
    'Only orders with positive recorded net are flagged. Late refunds may be missing, so net may be too high. Vane cannot tell whether any update was refused or how much, if anything, is missing.',
    'Before ranking campaigns, keep the same filters. Match the same orders and cumulative refunds with checkout and billing by currency as of the same time. Allow equal time for refunds after purchase.',
  ].filter(Boolean).join(' ')
  return {
    cutoff_day: current || null,
    ...(earlier ? { prior_cutoff_day: limitedBefore } : {}),
    ...(unknown ? { unknown_before_day: unknownBefore } : {}),
    detail,
  }
}
