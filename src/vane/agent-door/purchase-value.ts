import { entryFilters, entryWhere, isPublicEntryLabel } from '../acquisition'
import { refreshVisitFacts } from '../analytics/visits'
import { dimension } from '../analytics/visits/sql'
import { clock } from '../clock'
import { insist, rows, site, type Env } from '../core'
import { creditKey, firstReceipt, minorDigits, paymentOf, renewalGap, renewedOrder, uncreditedRenewal, type RenewalGap } from '../ecommerce'
import { removedTags } from '../exclusions'
import { localMidnight } from '../periods'
import { packedIdSql } from '../raw/schema'
import { refundCounts, refundCoverage, refundLimits, refundRisk, type RefundCounts } from '../refund-retention'
import { amountSql, MICROS } from '../revenue'
import { encodeFilter } from '../segments'
import { trackingOutagesFor } from '../tracking-outages'

// Renewal credit uses today's cutoff alone. Refund coverage also considers
// the settings that applied before today's policy.
const purchases = `WITH purchases AS (
  SELECT ce.page_id, ce.day, o.currency, o.gross_minor AS amount, o.refunded_minor AS refunds,
    ${refundRisk('?5', '?6')} AS refund_risk,
    CASE WHEN ${renewedOrder} IS NOT NULL THEN 'renewals' WHEN ce.id IS NULL THEN 'server_only' ELSE 'confirmed' END AS kind,
    CASE WHEN ${renewedOrder} IS NOT NULL AND ce.id IS NULL THEN ${uncreditedRenewal(renewedOrder)} END AS gap,
    ${renewedOrder} IS NOT NULL AND ROW_NUMBER() OVER (PARTITION BY ${renewedOrder} ORDER BY o.day,o.order_key)=1 AS renewed
  FROM vane_checkout_orders o LEFT JOIN vane_custom_events ce ON ce.id=(${firstReceipt('o')})
    AND (${renewedOrder} IS NULL OR ce.day>=?4)
  WHERE o.site_id=?1 AND o.day>=?2 AND o.day<?3 AND o.gross_minor IS NOT NULL
  UNION ALL
  SELECT ce.page_id, ce.day, ce.currency, ce.revenue_micros, NULL, NULL,
    CASE WHEN ce.revenue_micros IS NULL THEN 'missing_value'
      WHEN EXISTS (SELECT 1 FROM vane_ecommerce_lines l WHERE l.event_id=ce.id) THEN 'with_items'
      ELSE 'unconfirmed' END, NULL, 0
  FROM vane_custom_events ce
  WHERE ce.site_id=?1 AND ce.day>=?2 AND ce.day<?3 AND ce.name='Purchase'
    AND (ce.order_key IS NULL OR ce.id=(${firstReceipt('ce')}))
    AND NOT EXISTS (${paymentOf('ce.order_key')})
)`

// Visits and orders are independent observations. Joining orders directly to
// the denominator would multiply visits with multiple purchases.
const activity = `${purchases}, activity AS (
  SELECT f.visit, 'visits' AS kind, NULL AS currency, NULL AS amount, NULL AS refunds, NULL AS refund_risk, NULL AS gap, 0 AS renewed, 0 AS outside
  FROM vane_visit_facts f JOIN vane_raw_sites s ON s.site=f.site
  WHERE s.site_id=?1 AND f.day>=?2 AND f.day<?3
  UNION ALL
  SELECT g.visit_id, p.kind, p.currency, p.amount, p.refunds, p.refund_risk, p.gap, p.renewed, p.kind!='renewals' AND COALESCE(p.day<?2 OR p.day>=?3,0)
  FROM purchases p LEFT JOIN vane_raw_sites s ON s.site_id=?1
  LEFT JOIN vane_raw_occurrences e ON e.site=s.site AND e.token=${packedIdSql('p.page_id','s.site_id')}
  LEFT JOIN vane_raw_groups g ON g.group_id=e.group_id
), entries AS (
  SELECT a.*, f.first_raw,
    ${(['path','campaign','source','device','utm_source','utm_medium','utm_content'] as const).map(key => `${dimension(key)} AS ${key}`).join(',')}
  FROM activity a LEFT JOIN vane_visit_facts f ON f.visit=a.visit
  LEFT JOIN vane_raw_occurrences e ON e.raw_id=f.first_raw
  LEFT JOIN vane_raw_groups g ON g.group_id=e.group_id
  LEFT JOIN vane_raw_contexts c ON c.context=g.context
)`

interface Group extends RefundCounts {
  label: string | null
  linked: number
  kind: 'visits' | 'confirmed' | 'server_only' | 'renewals' | 'unconfirmed' | 'missing_value' | 'with_items'
  currency: string | null
  n: number
  amount: number
  refunds: number
  gap: RenewalGap | null
  renewed: number
  outside: number
}

type Paid = Map<string, { orders: number, gross: number, refunds: number }>
const amounts = (paid: Paid) => paid.size ? [...paid].map(([currency, { orders, gross, refunds }]) => {
  const unit = 10 ** minorDigits(currency)
  return { currency, orders, gross: gross / unit, refunds: refunds / unit, net: (gross - refunds) / unit }
}) : null

function summarize(groups: Group[]) {
  const counts = { visits: 0, confirmed: 0, server_only: 0, renewals: 0, renewed_orders: 0, unconfirmed: 0, missing_value: 0, with_items: 0, outside_window: 0 }
  const paid: Paid = new Map(), first: Paid = new Map(), repeat: Paid = new Map()
  const limited = new Map<string, number>(), unknown = new Map<string, number>()
  const browser = new Map<string, { orders: number, micros: number }>()
  for (const g of groups) {
    counts[g.kind] += g.n
    counts.outside_window += g.outside
    counts.renewed_orders += g.renewed
    if (!g.currency) continue
    if (g.kind === 'confirmed' || g.kind === 'server_only' || g.kind === 'renewals') {
      if (g.refund_limited) limited.set(g.currency, (limited.get(g.currency) ?? 0) + g.refund_limited)
      if (g.refund_unknown) unknown.set(g.currency, (unknown.get(g.currency) ?? 0) + g.refund_unknown)
      for (const list of [paid, g.kind === 'renewals' ? repeat : first]) {
        const row = list.get(g.currency) ?? { orders: 0, gross: 0, refunds: 0 }
        row.orders += g.n
        row.gross += g.amount
        row.refunds += g.refunds
        list.set(g.currency, row)
      }
    } else if (g.kind === 'unconfirmed') {
      const row = browser.get(g.currency) ?? { orders: 0, micros: 0 }
      row.orders += g.n
      row.micros += g.amount
      browser.set(g.currency, row)
    }
  }
  counts.unconfirmed += counts.missing_value + counts.with_items
  return {
    ...counts,
    purchase_value: amounts(paid), first_value: amounts(first), renewal_value: amounts(repeat),
    ...(limited.size ? { refund_limited_orders: [...limited].map(([currency, orders]) => ({ currency, orders })) } : {}),
    ...(unknown.size ? { refund_history_unknown_orders: [...unknown].map(([currency, orders]) => ({ currency, orders })) } : {}),
    unconfirmed_value: browser.size ? [...browser].map(([currency, { orders, micros }]) =>
      ({ currency, orders, amount: micros / MICROS })) : null,
  }
}

export async function queryPurchaseValue(env: Env, args: Record<string, unknown>) {
  const { from, to, dimension: field } = args
  const valid = (s: unknown): s is string => typeof s === 'string' && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s
  insist(valid(from) && valid(to) && from < to && Date.parse(to) - Date.parse(from) <= 366 * 86400000,
    'window', 'Use from and to as site dates up to 366 days apart, to exclusive.')
  insist(field === undefined || field === 'utm_campaign' || field === 'utm_content' || field === 'entry_page',
    'dimension', 'Use utm_campaign, utm_content or entry_page for purchase_value.')
  insist(Array.isArray(args.metrics) && args.metrics.every(m => m === 'visits' || m === 'purchase_value') &&
    !['period','segment','compare','compare_from','compare_to'].some(k => args[k] !== undefined),
    'metrics', 'Use purchase_value with visits, explicit dates and optional entry filters. Omit segments and comparisons.')

  const value = await site(env, String(args.site_id)), { id, config } = value
  const filters = entryFilters(value, args.filters, 'purchase_value'), where = entryWhere(value, filters, 'a')
  const scope = JSON.stringify([id]), zone = config.timeZone ?? 'UTC', now = clock()
  const start = localMidnight(from, zone), end = localMidnight(to, zone)
  const label = field === 'entry_page' ? 'path'
    : field === 'utm_campaign' ? "NULLIF(campaign,'none')"
    : field === 'utm_content' ? 'utm_content' : 'NULL'
  // A receipt may have arrived across midnight. Refresh those visit chains
  // too, without counting them as visits in the order window.
  const [coverage] = await rows<{
    first: string | null, erased: string | null, earliest: string | null, until: string | null
    pending: number, signals: number
  }>(env, `
    SELECT (SELECT MIN(day) FROM vane_admission WHERE site_id=?1) AS first,
      (SELECT MAX(before_day) FROM vane_deletions WHERE site_id=?1) AS erased,
      EXISTS (SELECT 1 FROM vane_checkout_orders WHERE site_id=?1 AND day>=?2 AND day<?3 AND gross_minor IS NULL) AS pending,
      EXISTS (SELECT 1 FROM vane_signals WHERE site_id=?1 AND day>=?2 AND day<?3 AND count>0) AS signals,
      MIN(ce.day) AS earliest, date(MAX(ce.day),'+1 day') AS until
    FROM vane_checkout_orders o JOIN vane_custom_events ce ON ce.site_id=o.site_id AND ce.order_key=${creditKey} AND ce.name='Purchase'
    WHERE o.site_id=?1 AND o.day>=?2 AND o.day<?3 AND o.gross_minor IS NOT NULL`, id, from, to)
  await refreshVisitFacts(env, scope, coverage.earliest && coverage.earliest < from ? coverage.earliest : from,
    coverage.until && coverage.until > to ? coverage.until : to)
  const limits = await refundLimits(env, value, from, now)
  const groups = await rows<Group>(env, `${activity}
    SELECT ${label} AS label, first_raw IS NOT NULL AS linked, kind, currency,
      COUNT(*) AS n, SUM(CASE WHEN kind!='with_items' THEN ${amountSql('amount')} END) AS amount, SUM(refunds) AS refunds,
      ${refundCounts}, gap, SUM(renewed) AS renewed, SUM(outside) AS outside
    FROM entries a WHERE ${filters.length ? 'first_raw IS NOT NULL AND' : ''} ${where.sql}
    GROUP BY label,linked,kind,currency,gap ORDER BY currency,label`, id, from, to,
    limits.current, limits.limitedBefore, limits.unknownBefore, ...where.params)
  const buckets = new Map<string | null, Group[]>()
  for (const g of groups) {
    if (!field || !g.linked) continue
    const key = field !== 'entry_page' && g.label !== null && !isPublicEntryLabel(g.label) ? null : g.label
    const bucket = buckets.get(key) ?? []
    bucket.push(g)
    buckets.set(key, bucket)
  }
  const results = summarize(groups), unlinked = groups.filter(g => !g.linked)
  const reasons: string[] = []
  if (!coverage.first) reasons.push('collection_not_started')
  else if (coverage.first > from) reasons.push('collection_started')
  if (coverage.erased && coverage.erased > from) reasons.push('history_erased')
  if (now < end) reasons.push('window_open')
  if (config.consent === 'required') reasons.push('consent_required')
  if (config.sampleRate < 100) reasons.push('sampled')
  if ((await trackingOutagesFor(env, scope, start, end)).length) reasons.push('tracking_outage')
  if (coverage.signals) reasons.push('privacy_signals')
  if (coverage.pending && !filters.length) reasons.push('refund_without_payment')
  if (results.refund_limited_orders) reasons.push('refund_retention_limit')
  if (results.refund_history_unknown_orders) reasons.push('refund_retention_unknown')
  const gaps = new Map<RenewalGap, number>()
  for (const g of unlinked) if (g.kind === 'renewals') gaps.set(g.gap ?? 'visit_unlinked', (gaps.get(g.gap ?? 'visit_unlinked') ?? 0) + g.n)
  const uncredited = await Promise.all([...gaps].map(async ([gap, renewals]) => ({ renewals, ...await renewalGap(env, id, gap) })))
  if (unlinked.some(g => g.kind !== 'renewals')) reasons.push('visit_unlinked')
  if (uncredited.length) reasons.push('renewal_unattributed')
  if (results.unconfirmed) reasons.push('unconfirmed')
  if (results.outside_window) reasons.push('receipt_outside_window')
  if (!results.purchase_value) reasons.push('no_checkout_payment')
  // A shop that kept its old product's event name has sales, and none of them under the one name this metric reads.
  const [spelled] = !results.purchase_value && !results.unconfirmed_value ? await rows<{ names: string; n: number }>(env,
    "SELECT group_concat(DISTINCT name) AS names,COUNT(*) AS n FROM vane_custom_events WHERE site_id=? AND day>=? AND day<? AND lower(name)='purchase' AND name!='Purchase'", id, from, to) : []
  if (spelled?.n) reasons.push('purchase_named_otherwise')
  const hasHistory = coverage.first &&coverage.first < to && (!coverage.erased || coverage.erased < to) && start < now
  return {
    site_id: id, from, to, time_zone: zone, as_of: new Date(now).toISOString(), filters: filters.map(encodeFilter),
    definition: 'Recorded checkout payments by original order day and currency, net of cumulative refunds. The first retained Purchase receipt identifies the visit. Its first page sets the entry labels. A renewal counts on its own day under the labels of the subscription\'s first order. purchase_value is first_value plus renewal_value. first_value holds every payment not sent as a renewal, so a renewal sent without renewalOf is in it. A tag alone cannot establish who visited, which post they followed or whether they saw a creative. Unconfirmed browser amounts exclude item events and never enter checkout totals. Earlier refund windows are known only from retained approvals. Even a recorded result cannot prove that every refund reached Vane. Collection completeness is unknown.',
    status: !results.purchase_value && !results.unconfirmed_value ? 'no_source' : reasons.length ? 'partial' : 'recorded',
    reasons, coverage: {
      first_collected_day: coverage.first, sample_rate: config.sampleRate, consent: config.consent,
      ...(results.refund_limited_orders || results.refund_history_unknown_orders ? {
        refund_retention: refundCoverage(limits, !!results.refund_limited_orders, !!results.refund_history_unknown_orders),
      } : {}),
    },
    ...(spelled?.n ? { next: `${spelled.n} event(s) named ${spelled.names} arrived. purchase_value reads only payments your shop confirms and events named Purchase, with a capital. For the money of the others ask for dimension source without purchase_value, and add up the revenue of its rows.` } : {}),
    results: { ...results, visits: hasHistory || results.visits ? results.visits : null },
    ...(unlinked.length ? { unattributed: summarize(unlinked) } : {}),
    ...(uncredited.length ? { renewals_unattributed: uncredited } : {}),
    ...(field?.startsWith('utm_') ? { removed_tags: await removedTags(env, id, field, from, to) } : {}),
    ...(field ? { dimension: field, breakdown: [...buckets].map(([value, group]) => ({ value, ...summarize(group) })) } : {}),
  }
}
