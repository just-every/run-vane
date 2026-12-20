import { entryFilters, entryWhere } from '../acquisition'
import { refreshVisitFacts } from '../analytics/visits'
import { dimension } from '../analytics/visits/sql'
import { clock } from '../clock'
import { insist, rows, site, type Env } from '../core'
import { minorDigits } from '../ecommerce'
import { keptValue, redactPath } from '../paths'
import { localMidnight } from '../periods'
import { packedIdSql } from '../raw/schema'
import { MICROS } from '../revenue'
import { encodeFilter } from '../segments'
import { trackingOutagesFor } from '../tracking-outages'

// Pick the receipt before filtering. Replaying an order on another visit or
// day cannot move its credit. A paid order always belongs to its order day.
const firstReceipt = (alias: string) => `SELECT r.id FROM vane_custom_events r
  WHERE r.site_id=?1 AND r.order_key=${alias}.order_key AND r.name='Purchase'
  ORDER BY r.day,r.at,r.id LIMIT 1`

const purchases = `WITH purchases AS (
  SELECT ce.page_id, ce.day, o.currency, o.gross_minor AS amount, o.refunded_minor AS refunds,
    CASE WHEN ce.id IS NULL THEN 'server_only' ELSE 'confirmed' END AS kind
  FROM vane_checkout_orders o LEFT JOIN vane_custom_events ce ON ce.id=(${firstReceipt('o')})
  WHERE o.site_id=?1 AND o.day>=?2 AND o.day<?3 AND o.gross_minor IS NOT NULL
  UNION ALL
  SELECT ce.page_id, ce.day, ce.currency, ce.revenue_micros, NULL,
    CASE WHEN ce.revenue_micros IS NULL THEN 'missing_value'
      WHEN EXISTS (SELECT 1 FROM vane_ecommerce_lines l WHERE l.event_id=ce.id) THEN 'with_items'
      ELSE 'unconfirmed' END
  FROM vane_custom_events ce
  WHERE ce.site_id=?1 AND ce.day>=?2 AND ce.day<?3 AND ce.name='Purchase'
    AND (ce.order_key IS NULL OR ce.id=(${firstReceipt('ce')}))
    AND NOT EXISTS (SELECT 1 FROM vane_checkout_orders o
      WHERE o.site_id=?1 AND o.order_key=ce.order_key AND o.gross_minor IS NOT NULL)
)`

// Visits and orders are independent observations. Joining orders directly to
// the denominator would multiply visits with multiple purchases.
const activity = `${purchases}, activity AS (
  SELECT f.visit, 'visits' AS kind, NULL AS currency, NULL AS amount, NULL AS refunds, 0 AS outside
  FROM vane_visit_facts f JOIN vane_raw_sites s ON s.site=f.site
  WHERE s.site_id=?1 AND f.day>=?2 AND f.day<?3
  UNION ALL
  SELECT g.visit_id, p.kind, p.currency, p.amount, p.refunds, COALESCE(p.day<?2 OR p.day>=?3,0)
  FROM purchases p LEFT JOIN vane_raw_sites s ON s.site_id=?1
  LEFT JOIN vane_raw_occurrences e ON e.site=s.site AND e.token=${packedIdSql('p.page_id','s.site_id')}
  LEFT JOIN vane_raw_groups g ON g.group_id=e.group_id
), entries AS (
  SELECT a.*, f.first_raw,
    ${(['path','campaign','source','device','utm_source','utm_medium'] as const).map(key => `${dimension(key)} AS ${key}`).join(',')}
  FROM activity a LEFT JOIN vane_visit_facts f ON f.visit=a.visit
  LEFT JOIN vane_raw_occurrences e ON e.raw_id=f.first_raw
  LEFT JOIN vane_raw_groups g ON g.group_id=e.group_id
  LEFT JOIN vane_raw_contexts c ON c.context=g.context
)`

interface Group {
  label: string | null
  linked: number
  kind: 'visits' | 'confirmed' | 'server_only' | 'unconfirmed' | 'missing_value' | 'with_items'
  currency: string | null
  n: number
  amount: number
  refunds: number
  outside: number
}

function summarize(groups: Group[]) {
  const counts = { visits: 0, confirmed: 0, server_only: 0, unconfirmed: 0, missing_value: 0, with_items: 0, outside_window: 0 }
  const paid = new Map<string, { orders: number, gross: number, refunds: number }>()
  const browser = new Map<string, { orders: number, micros: number }>()
  for (const g of groups) {
    counts[g.kind] += g.n
    counts.outside_window += g.outside
    if (!g.currency) continue
    if (g.kind === 'confirmed' || g.kind === 'server_only') {
      const row = paid.get(g.currency) ?? { orders: 0, gross: 0, refunds: 0 }
      row.orders += g.n
      row.gross += g.amount
      row.refunds += g.refunds
      paid.set(g.currency, row)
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
    purchase_value: paid.size ? [...paid].map(([currency, { orders, gross, refunds }]) => {
      const unit = 10 ** minorDigits(currency)
      return { currency, orders, gross: gross / unit, refunds: refunds / unit, net: (gross - refunds) / unit }
    }) : null,
    unconfirmed_value: browser.size ? [...browser].map(([currency, { orders, micros }]) =>
      ({ currency, orders, amount: micros / MICROS })) : null,
  }
}

export async function queryPurchaseValue(env: Env, args: Record<string, unknown>) {
  const { from, to, dimension: field } = args
  const valid = (s: unknown): s is string => typeof s === 'string' && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s
  insist(valid(from) && valid(to) && from < to && Date.parse(to) - Date.parse(from) <= 366 * 86400000,
    'window', 'Use from and to as site dates up to 366 days apart, to exclusive.')
  insist(field === undefined || field === 'utm_campaign' || field === 'entry_page',
    'dimension', 'Use utm_campaign or entry_page for purchase_value.')
  insist(Array.isArray(args.metrics) && args.metrics.every(m => m === 'visits' || m === 'purchase_value') &&
    !['period','segment','compare','compare_from','compare_to'].some(k => args[k] !== undefined),
    'metrics', 'Use purchase_value with visits, explicit dates and optional entry filters. Omit segments and comparisons.')

  const value = await site(env, String(args.site_id)), { id, config } = value
  const filters = entryFilters(value, args.filters), where = entryWhere(value, filters, 'a')
  const scope = JSON.stringify([id]), zone = config.timeZone ?? 'UTC', now = clock()
  const start = localMidnight(from, zone), end = localMidnight(to, zone)
  const label = field === 'entry_page' ? 'path' : field === 'utm_campaign' ? "NULLIF(campaign,'none')" : 'NULL'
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
    FROM vane_checkout_orders o JOIN vane_custom_events ce ON ce.site_id=o.site_id AND ce.order_key=o.order_key
    WHERE o.site_id=?1 AND o.day>=?2 AND o.day<?3 AND o.gross_minor IS NOT NULL`, id, from, to)
  await refreshVisitFacts(env, scope, coverage.earliest && coverage.earliest < from ? coverage.earliest : from,
    coverage.until && coverage.until > to ? coverage.until : to)
  const groups = await rows<Group>(env, `${activity}
    SELECT ${label} AS label, first_raw IS NOT NULL AS linked, kind, currency,
      COUNT(*) AS n, SUM(CASE WHEN kind!='with_items' THEN amount END) AS amount, SUM(refunds) AS refunds, SUM(outside) AS outside
    FROM entries a WHERE ${filters.length ? 'first_raw IS NOT NULL AND' : ''} ${where.sql}
    GROUP BY label,linked,kind,currency ORDER BY currency,label`, id, from, to, ...where.params)
  const buckets = new Map<string | null, Group[]>()
  for (const g of groups) {
    if (!field || !g.linked) continue
    const key = field === 'utm_campaign' && g.label && (keptValue(g.label) !== g.label || redactPath(g.label) !== g.label) ? null : g.label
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
  if (unlinked.length) reasons.push('visit_unlinked')
  if (results.unconfirmed) reasons.push('unconfirmed')
  if (results.outside_window) reasons.push('receipt_outside_window')
  if (!results.purchase_value) reasons.push('no_checkout_payment')
  const hasHistory = coverage.first && coverage.first < to && (!coverage.erased || coverage.erased < to) && start < now
  return {
    site_id: id, from, to, time_zone: zone, as_of: new Date(now).toISOString(), filters: filters.map(encodeFilter),
    definition: 'Recorded checkout payments by original order day and currency, net of cumulative refunds. First Purchase receipt sets visit entry. Unconfirmed browser amounts exclude item events and never enter checkout totals. Collection completeness is unknown.',
    status: !results.purchase_value && !results.unconfirmed_value ? 'no_source' : reasons.length ? 'partial' : 'recorded',
    reasons, coverage: { first_collected_day: coverage.first, sample_rate: config.sampleRate, consent: config.consent },
    results: { ...results, visits: hasHistory || results.visits ? results.visits : null },
    ...(unlinked.length ? { unattributed: summarize(unlinked) } : {}),
    ...(field ? { dimension: field, breakdown: [...buckets].map(([value, group]) => ({ value, ...summarize(group) })) } : {}),
  }
}
