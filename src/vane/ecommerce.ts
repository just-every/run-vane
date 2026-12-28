import { digest, insist, rows, statement, type Env, type Site } from './core'
import type { Funnel } from './funnels'
import { clock } from './clock'
import { nativePageJoinSql } from './raw/page-joins'
import { checkoutCutoff, refundCounts, refundCoverage, refundLimits, refundRisk, type RefundCounts } from './refund-retention'
import { amountSql } from './revenue'
import { sourceNameSql } from './sources'
// CONV-007: the standard ecommerce events are custom events (CONV-002) with these names. Each may carry up to 50
// product lines (items) with one ISO 4217 currency for the event: a line is a SKU (1 to 64 characters), a name
// (1 to 100), an optional category (1 to 100), a whole quantity from 1 to 10,000 and a unit price from 0 to
// 1,000,000,000, kept in the currency's minor units (rounded half up, so 19.999 USD is 20.00). Text is plain (no
// control characters or < >); a line with an email address refuses the event, as a property does. Other events
// carry no lines. WooCommerce (INSTALL-002), Shopify (INSTALL-003) and Stall (INSTALL-004) send these same events.
export const ECOMMERCE=['Product view','Add to cart','Begin checkout','Purchase'] as const
// The ready-made funnel over them, within one visit (CONV-005), shown on a site that sent any of them.
export const ECOMMERCE_FUNNEL:Funnel={name:'Ecommerce',steps:ECOMMERCE.map(name=>'event:'+name)}
const EMAIL=/[^\s@]+@[^\s@]+\.[^\s@]+/
export interface Line { sku:string; name:string; category:string|null; quantity:number; priceMinor:number }
// A currency's minor-unit digits (USD 2, JPY 0), from the runtime's ISO 4217 data.
export const minorDigits=(currency:string)=>new Intl.NumberFormat('en',{style:'currency',currency}).resolvedOptions().maximumFractionDigits??2
export function cleanCurrency(input:unknown):string {
 const code=String(input??'').toUpperCase();
 insist(/^[A-Z]{3}$/.test(code)&&Intl.supportedValuesOf('currency').includes(code),'currency','Send an ISO 4217 currency code such as USD.');
 return code;
}
export const toMinor=(amount:number,currency:string)=>Math.round(amount*10**minorDigits(currency))
const text=(value:unknown,max:number,label:string)=>{const s=String(value??'').trim();insist(typeof value==='string'||typeof value==='number','items',`Each product line needs a ${label}.`);insist(s.length>0&&s.length<=max&&!/[\u0000-\u001f\u007f<>]/.test(s),'items',`A product ${label} has 1 to ${max} characters of plain text.`);insist(!EMAIL.test(s),'personal','An event carrying an email address is refused.');return s}
export function cleanLines(name:string,items:unknown,currency:unknown):{lines:Line[],currency:string|null} {
 if(items===undefined){insist(currency===undefined,'currency','A currency comes with product lines.');return {lines:[],currency:null}}
 insist((ECOMMERCE as readonly string[]).includes(name),'items',`Only the ${ECOMMERCE.join(', ')} events carry product lines.`);
 insist(Array.isArray(items)&&items.length>=1&&items.length<=50,'items','Send 1 to 50 product lines.');
 const code=cleanCurrency(currency);
 const lines=(items as any[]).map(item=>{
  insist(item&&typeof item==='object'&&Object.keys(item).every(k=>['sku','name','category','quantity','price'].includes(k)),'items','A product line has only sku, name, category, quantity and price.');
  const quantity=item.quantity===undefined?1:item.quantity,price=item.price;
  insist(Number.isInteger(quantity)&&quantity>=1&&quantity<=10000,'items','A quantity is a whole number from 1 to 10,000.');
  insist(typeof price==='number'&&Number.isFinite(price)&&price>=0&&price<=1e9,'items','A price is a number from 0 to 1,000,000,000.');
  return {sku:text(item.sku,64,'SKU'),name:text(item.name,100,'name'),category:item.category===undefined?null:text(item.category,100,'category'),quantity,priceMinor:toMinor(price,code)};
 });
 return {lines,currency:code};
}
export const lineStatements=(env:Env,eventId:string,siteId:string,day:string,lines:Line[],currency:string|null)=>lines.map((l,i)=>statement(env,'INSERT OR IGNORE INTO vane_ecommerce_lines(event_id,site_id,day,line,sku,name,category,quantity,price_minor,currency) VALUES(?,?,?,?,?,?,?,?,?,?)',eventId,siteId,day,i,l.sku,l.name,l.category,l.quantity,l.priceMinor,currency))
// The product report: one row per SKU, name, category and currency as sent, over the report's (possibly filtered)
// page loads: product views (lines on Product view events), quantities added to cart, checked out and purchased,
// and revenue (purchased quantity times unit price) in the currency the event sent, never converted.
export async function productReport(env:Env,scope:string,from:string,to:string,events:string) {
 const pageJoin=events==='vane_events'?nativePageJoinSql('ce.page_id'):`JOIN (SELECT id FROM ${events} WHERE kind='pageview' AND site_id IN (SELECT value FROM json_each(?1)) AND day>=?2 AND day<?3) p ON p.id=ce.page_id`
 const result=await env.DB.prepare(`SELECT l.sku,l.name,l.category,l.currency,SUM(CASE WHEN ce.name='Product view' THEN 1 ELSE 0 END) AS views,SUM(CASE WHEN ce.name='Add to cart' THEN l.quantity ELSE 0 END) AS added,SUM(CASE WHEN ce.name='Begin checkout' THEN l.quantity ELSE 0 END) AS checkouts,SUM(CASE WHEN ce.name='Purchase' THEN l.quantity ELSE 0 END) AS purchased,SUM(CASE WHEN ce.name='Purchase' THEN ${amountSql('l.quantity*l.price_minor')} ELSE 0 END) AS revenue_minor FROM vane_ecommerce_lines l JOIN vane_custom_events ce ON ce.id=l.event_id ${pageJoin} GROUP BY 1,2,3,4 ORDER BY purchased DESC,revenue_minor DESC,views DESC,l.sku`).bind(scope,from,to).all<any>()
 return result.results.map(r=>({sku:r.sku,name:r.name,category:r.category,currency:r.currency,views:Number(r.views),added:Number(r.added),checkouts:Number(r.checkouts),purchased:Number(r.purchased),revenue:Number(r.revenue_minor)/10**minorDigits(r.currency)}))
}

// The checkout sends the same opaque ID through the browser and the signed door.
// The site-scoped digest is enough to match them. Neither door stores the raw ID.
// A shop's own order number, such as #1001 or 1001, is as good a name as a random ID. An email address is none.
export function checkoutOrderKey(siteId: string, id: unknown) {
 const name = Number.isSafeInteger(id) ? String(id) : id
 insist(typeof name === 'string' && /^[!-?A-~]{1,128}$/.test(name),
  'order_id', 'Send an order ID of 1 to 128 plain characters, without spaces or @.')
 return digest(JSON.stringify(['vane-checkout-order-v1', siteId, name]))
}

// A renewal's order_key is OWN:FIRST, the digests of its own order ID and of the subscription's first order. It is
// credited to the first order's receipt; every other order to its own. A digest is 64 hexadecimal digits, so the
// keys of one order ID, linked or not, are the range from OWN up to OWN; (the character after the colon).
export const renewedOrder = `NULLIF(substr(o.order_key,66),'')`
export const creditKey = `COALESCE(${renewedOrder},o.order_key)`
export const paymentOf = (key: string) => `SELECT 1 FROM vane_checkout_orders o WHERE o.site_id=?1
  AND o.order_key>=${key} AND o.order_key<${key}||';' AND o.gross_minor IS NOT NULL`
// Why a renewal has no receipt to take credit from, when its first order has none.
export const uncreditedRenewal = (first: string) => `CASE
  WHEN EXISTS (SELECT 1 FROM vane_custom_events r WHERE r.site_id=?1 AND r.order_key=${first} AND r.name='Purchase') THEN 'original_outside_retention'
  WHEN EXISTS (SELECT 1 FROM vane_checkout_orders f WHERE f.site_id=?1 AND f.order_key>=${first}||':' AND f.order_key<${first}||';') THEN 'original_is_renewal'
  WHEN EXISTS (SELECT 1 FROM vane_checkout_orders f WHERE f.site_id=?1 AND f.order_key=${first}) THEN 'original_without_receipt'
  ELSE 'original_unknown' END`
/** First eligible day for checkout updates and renewal credit, even before the owner applies retention. */
export const creditedFrom = (site: Site, now = clock()) => checkoutCutoff(site.config, now)
export type RenewalGap = 'original_unknown' | 'original_outside_retention' | 'original_is_renewal' | 'original_without_receipt' | 'visit_unlinked'

/** Explains a gap. Erasure removes the digest too, so once history was erased an unknown order may be an erased one. */
export async function renewalGap(env: Env, siteId: string, gap: RenewalGap) {
 if (gap === 'visit_unlinked') return {reason: gap, detail: 'The first order was seen in a browser, but its page load is not linked to a visit.'}
 if (gap === 'original_is_renewal') return {reason: gap, detail: 'renewalOf names another renewal. Check the first order ID in billing.'}
 if (gap === 'original_without_receipt') return {reason: gap, detail: 'The first order is recorded, but no browser Purchase event with its order ID is kept, so its campaign is unknown.'}
 if (gap === 'original_outside_retention') return {reason: gap, detail: 'The browser purchase of the first order is older than this site keeps history, so it no longer credits a campaign.'}
 const [erased] = await rows<{before_day: string}>(env, 'SELECT before_day FROM vane_deletions WHERE site_id=? ORDER BY before_day DESC LIMIT 1', siteId)
 return erased
  ? {reason: 'original_unknown_or_erased' as const, detail: `No order or browser purchase with this ID is kept. History before ${erased.before_day} was erased or passed the retention limit, so it may have been removed with it. Otherwise the ID is wrong or not yet received.`}
  : {reason: gap, detail: 'No order or browser purchase with this ID has been received for this site. Check that renewalOf is the orderId sent with the first payment.'}
}

export async function renewalMatch(env: Env, site: Site, first: string) {
 const [found] = await rows<{gap: RenewalGap | null}>(env, `SELECT CASE WHEN (SELECT MIN(r.day) FROM vane_custom_events r
  WHERE r.site_id=?1 AND r.order_key=?2 AND r.name='Purchase')>=?3 THEN NULL ELSE ${uncreditedRenewal('?2')} END AS gap`, site.id, first, creditedFrom(site))
 return found!.gap ? {matched: false, ...await renewalGap(env, site.id, found!.gap)} : {matched: true}
}

// Pick the receipt before filtering. Replaying an order on another visit or
// day cannot move its credit. A paid order always belongs to its order day.
export const firstReceipt = (alias: 'o' | 'ce') => `SELECT r.id FROM vane_custom_events r
  WHERE r.site_id=${alias}.site_id AND r.order_key=${alias === 'o' ? creditKey : 'ce.order_key'} AND r.name='Purchase'
  ORDER BY r.day,r.at,r.id LIMIT 1`

// A filtered report needs the whole visits behind both periods' payments,
// including visits outside the usual traffic and comparison dates.
export async function checkoutVisitRange(env: Env, siteId: string, from: string, to: string, previousFrom: string, previousTo: string) {
 const [range] = await rows<{first: string | null, until: string | null}>(env, `
  SELECT MIN(ce.day) AS first, date(MAX(ce.day),'+1 day') AS until
  FROM vane_checkout_orders o JOIN vane_custom_events ce ON ce.id=(${firstReceipt('o')})
  WHERE o.site_id=?1 AND o.gross_minor IS NOT NULL
   AND ((o.day>=?2 AND o.day<?3) OR (o.day>=?4 AND o.day<?5))`, siteId, from, to, previousFrom, previousTo)
 return range
}

interface CheckoutOutcome extends RefundCounts {
 status: 'confirmed' | 'serverOnly' | 'unconfirmed' | 'renewal'
 currency: string | null
 source: string | null
 orders: number
 gross: number
 refunded: number
}

function exposure({refund_limited, refund_unknown}: RefundCounts) {
 return {
  ...(refund_limited ? {refundLimitedOrders: refund_limited} : {}),
  ...(refund_unknown ? {refundHistoryUnknownOrders: refund_unknown} : {}),
 }
}
type Exposure = ReturnType<typeof exposure>

export async function checkoutReport(env: Env, site: Site, from: string, to: string, events: string) {
 const active = await statement(env, `SELECT 1 FROM vane_checkout_keys WHERE site_id=?1
  UNION ALL SELECT 1 FROM vane_checkout_orders WHERE site_id=?1
  UNION ALL SELECT 1 FROM vane_custom_events WHERE site_id=?1 AND order_key IS NOT NULL AND name='Purchase'
  LIMIT 1`, site.id).first()
 if (!active) return null

 const now = clock(), limits = await refundLimits(env, site, from, now)
 const wholeSite = events === 'vane_events'
 const pageJoin = wholeSite
  ? nativePageJoinSql('ce.page_id', false)
  : `JOIN (SELECT id,source FROM ${events} WHERE kind='pageview' AND site_id=?4) p ON p.id=ce.page_id`
 // Paid orders belong to the checkout's order day. Look up matching browser
 // purchases across days so, for example, a return after midnight still matches.
 // With traffic filters, require a matching page load in the filtered set.
 const outcomes = await rows<CheckoutOutcome>(env, `
  WITH paid AS (
   SELECT o.site_id, o.order_key, ${creditKey} AS credit_key, ${renewedOrder} IS NOT NULL AS renewal,
    o.currency, o.gross_minor, o.refunded_minor, ${refundRisk('?7', '?8')} AS refund_risk FROM vane_checkout_orders o
   WHERE o.site_id=?4 AND o.day>=?2 AND o.day<?3 AND o.gross_minor IS NOT NULL
  ), candidates AS (
   SELECT ce.id, ce.page_id, ce.order_key, ce.day, 1 AS inside FROM vane_custom_events ce
   WHERE ce.site_id=?4 AND ce.day>=?2 AND ce.day<?3 AND ce.name='Purchase'
    AND (ce.order_key IS NULL OR ce.id=(${firstReceipt('ce')}))
   UNION
   SELECT ce.id, ce.page_id, ce.order_key, ce.day, 0 FROM paid o
   JOIN vane_custom_events ce ON ce.id=(${firstReceipt('o')})
   WHERE ce.day<?2 OR ce.day>=?3
  ), browser AS (
   SELECT ce.id, ce.order_key, ce.day, ce.inside, ${sourceNameSql(site.config.sourceRules, 'p.source')} AS source
   FROM candidates ce ${pageJoin}
  ), outcomes AS (
   SELECT CASE WHEN o.renewal THEN 'renewal' WHEN b.id IS NULL THEN 'serverOnly' ELSE 'confirmed' END AS status,
    o.currency, b.source, o.gross_minor, o.refunded_minor, o.refund_risk
   FROM paid o LEFT JOIN browser b ON b.order_key=o.credit_key AND (NOT o.renewal OR b.day>=?6)
   WHERE ?5=1 OR b.id IS NOT NULL
   UNION ALL
   SELECT 'unconfirmed', NULL, NULL, 0, 0, NULL FROM browser b
   WHERE b.inside AND NOT EXISTS (${paymentOf('b.order_key').replace('?1', '?4')})
  )
  SELECT status,currency,source,COUNT(*) AS orders,SUM(gross_minor) AS gross,SUM(refunded_minor) AS refunded, ${refundCounts}
  FROM outcomes GROUP BY status,currency,source ORDER BY currency,source
 `, JSON.stringify([site.id]), from, to, site.id, Number(wholeSite), limits.current, limits.limitedBefore, limits.unknownBefore)

 const totals = {browserReported: 0, confirmed: 0, unconfirmed: 0, serverOnly: 0}
 const byCurrency = new Map<string, RefundCounts & {currency: string; gross: number; refunds: number}>()
 const sources: (Exposure & {source: string; currency: string; orders: number; net: number})[] = []
 const renewals = {orders: 0, uncredited: 0, sources: [] as (Exposure & {source: string | null; currency: string; renewals: number; net: number})[]}
 for (const outcome of outcomes) {
  if (outcome.status !== 'renewal') totals[outcome.status] += outcome.orders
  if (!outcome.currency) continue
  const {currency, gross, refunded} = outcome
  const row = byCurrency.get(currency) ?? {currency, gross: 0, refunds: 0, refund_limited: 0, refund_unknown: 0}
  row.gross += gross
  row.refunds += refunded
  row.refund_limited += outcome.refund_limited
  row.refund_unknown += outcome.refund_unknown
  byCurrency.set(currency, row)
  if (outcome.status === 'renewal') {
   renewals.orders += outcome.orders
   if (outcome.source === null) renewals.uncredited += outcome.orders
   renewals.sources.push({source: outcome.source, currency, renewals: outcome.orders, net: (gross - refunded) / 10 ** minorDigits(currency), ...exposure(outcome)})
  } else if (outcome.source !== null) {
   sources.push({source: outcome.source, currency, orders: outcome.orders, net: (gross - refunded) / 10 ** minorDigits(currency), ...exposure(outcome)})
  }
 }
 totals.browserReported = totals.confirmed + totals.unconfirmed
 const revenue = [...byCurrency.values()].map(({currency, gross, refunds, ...counts}) => {
  const divisor = 10 ** minorDigits(currency)
  return {currency, gross: gross / divisor, refunds: refunds / divisor, net: (gross - refunds) / divisor, ...exposure(counts)}
 })
 const limited = revenue.some(row => row.refundLimitedOrders), unknown = revenue.some(row => row.refundHistoryUnknownOrders)
 const refundRetention = limited || unknown ? {
  from, to, timeZone: site.config.timeZone ?? 'UTC', asOf: new Date(now).toISOString(),
  detail: refundCoverage(limits, limited, unknown).detail,
 } : null
 return {totals, revenue, sources, ...(renewals.orders ? {renewals} : {}), ...(refundRetention ? {refundRetention} : {})}
}

type CheckoutReport = NonNullable<Awaited<ReturnType<typeof checkoutReport>>>
export type CheckoutComparison = CheckoutReport & {previous: CheckoutReport | null}

function compareRows<T>(current: T[], previous: T[], key: (row: T) => string) {
 const now = new Map(current.map(row => [key(row), row]))
 const then = new Map(previous.map(row => [key(row), row]))
 return [...new Set([...now.keys(), ...then.keys()])].map(key => [now.get(key), then.get(key)] as const)
}

export function checkoutTables(report: CheckoutComparison) {
 const {totals, revenue, sources, previous} = report
 // A downloaded net can travel without the panel. Keep each warning beside
 // the affected amount and leave ordinary exports unchanged.
 const note = (period: CheckoutComparison['previous']) => {
  const r = period?.refundRetention
  return r && `Order dates from ${r.from} to ${r.to} (exclusive) in ${r.timeZone}, as of ${r.asOf}. ${r.detail}`
 }
 const coverage = (now?: Exposure, then?: Exposure) => ({
  ...(now?.refundLimitedOrders || now?.refundHistoryUnknownOrders ? {
   refundLimitedOrders: now.refundLimitedOrders ?? 0, refundHistoryUnknownOrders: now.refundHistoryUnknownOrders ?? 0, refundCoverage: note(report),
  } : {}),
  ...(then?.refundLimitedOrders || then?.refundHistoryUnknownOrders ? {
   previousRefundLimitedOrders: then.refundLimitedOrders ?? 0, previousRefundHistoryUnknownOrders: then.refundHistoryUnknownOrders ?? 0, previousRefundCoverage: note(previous),
  } : {}),
 })
 const checkoutCounts = (Object.keys(totals) as (keyof typeof totals)[]).map(status => ({
  status, orders: totals[status], previousOrders: previous?.totals[status] ?? 0,
 }))
 const checkoutRevenue = compareRows(revenue, previous?.revenue ?? [], row => row.currency).map(([now, then]) => ({
  currency: (now ?? then)!.currency, gross: now?.gross ?? 0, refunds: now?.refunds ?? 0, net: now?.net ?? 0,
  previousGross: then?.gross ?? 0, previousRefunds: then?.refunds ?? 0, previousNet: then?.net ?? 0,
  ...coverage(now, then),
 }))
 const checkoutSources = compareRows(sources, previous?.sources ?? [], row => JSON.stringify([row.source, row.currency]))
  .map(([now, then]) => ({
   source: (now ?? then)!.source, currency: (now ?? then)!.currency, orders: now?.orders ?? 0, net: now?.net ?? 0,
   previousOrders: then?.orders ?? 0, previousNet: then?.net ?? 0, ...coverage(now, then),
  }))
 const checkoutRenewals = compareRows(report.renewals?.sources ?? [], previous?.renewals?.sources ?? [], row => JSON.stringify([row.source, row.currency]))
  .map(([now, then]) => ({
   source: (now ?? then)!.source, currency: (now ?? then)!.currency, renewals: now?.renewals ?? 0, net: now?.net ?? 0,
   previousRenewals: then?.renewals ?? 0, previousNet: then?.net ?? 0, ...coverage(now, then),
  }))
 return {checkoutCounts, checkoutRevenue, checkoutSources, checkoutRenewals}
}
