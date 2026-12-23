import { allow, atomic, inScope, insist, rows, site, statement, VaneError, type Actor, type Env } from './core'
import { auditStatement } from './audit'
import { localDate } from './annotations'
import { clock } from './clock'
import { checkoutOrderKey, cleanCurrency, minorDigits, renewalMatch } from './ecommerce'
import { retentionCutoff } from './retention'
import { seal, unseal } from './sealed'
import { localDay } from './visitors'

const PURPOSE = 'vane-checkout-v1'
const utf8 = new TextEncoder()
const hex = (bytes: Uint8Array) => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
const headers = {'cache-control': 'no-store', 'x-content-type-options': 'nosniff'}

export const checkoutPath = (siteId: string) => '/api/vane/checkout/' + encodeURIComponent(siteId)

export async function checkoutEnabled(env: Env, siteId: string) {
 return Boolean(await statement(env, 'SELECT 1 FROM vane_checkout_keys WHERE site_id=?', siteId).first())
}

export async function configureCheckout(env: Env, actor: Actor, siteId: string, enabled: unknown) {
 allow(actor, 'owner')
 inScope(actor, siteId)
 await site(env, siteId)
 insist(enabled === 'on' || enabled === 'off', 'checkout_setting', 'Choose on or off.')
 if (enabled === 'off') {
  await atomic(env, actor, [
   statement(env, 'DELETE FROM vane_checkout_keys WHERE site_id=?', siteId),
   auditStatement(env, actor.id, 'checkout.disable', siteId, 'Checkout signing key revoked'),
  ])
  return undefined
 }
 const key = 'vane_co_' + hex(crypto.getRandomValues(new Uint8Array(32)))
 await atomic(env, actor, [
  statement(env, 'INSERT INTO vane_checkout_keys(site_id,sealed_key) VALUES(?,?) ON CONFLICT(site_id) DO UPDATE SET sealed_key=excluded.sealed_key', siteId, await seal(env, PURPOSE, siteId, key)),
  auditStatement(env, actor.id, 'checkout.enable', siteId, 'Checkout signing key created; any previous key was revoked'),
 ])
 return key
}

async function signedBytes(request: Request) {
 const body = new Uint8Array(2048)
 const reader = request.body?.getReader()
 let size = 0
 if (reader) for (;;) {
  const part = await reader.read()
  if (part.done) break
  if (size + part.value.length > body.length) {
   await reader.cancel()
   throw new VaneError('body', 'Send at most 2048 bytes.', 413)
  }
  body.set(part.value, size)
  size += part.value.length
 }
 return body.subarray(0, size)
}

export async function checkoutWebhook(request: Request, env: Env): Promise<Response | null> {
 const match = new URL(request.url).pathname.match(/^\/api\/vane\/checkout\/([a-f0-9-]{36})$/)
 if (!match) return null
 try {
  insist(request.method === 'POST', 'method', 'POST required.', 405)
  const siteId = match[1]!
  const signature = request.headers.get('x-vane-signature')?.match(/^sha256=([0-9a-f]{64})$/)?.[1]
  const [stored] = await rows<{sealed_key: string}>(env, 'SELECT sealed_key FROM vane_checkout_keys WHERE site_id=?', siteId)
  insist(signature && stored, 'unauthorized', 'Sign with this site’s current checkout key.', 401)
  const body = await signedBytes(request)
  const key = await unseal(env, PURPOSE, siteId, stored.sealed_key).catch(() => {
   throw new VaneError('checkout_key', 'Nothing was recorded: this site’s checkout key cannot be opened with this installation’s SESSION_SECRET. Keep this delivery and send it again once the owner has put back that secret or turned the checkout webhook on again.', 503)
  })
  const verifier = await crypto.subtle.importKey('raw', utf8.encode(key), {name: 'HMAC', hash: 'SHA-256'}, false, ['verify'])
  const mac = Uint8Array.from(signature.match(/../g)!, byte => parseInt(byte, 16))
  insist(await crypto.subtle.verify('HMAC', verifier, mac, body), 'unauthorized', 'Sign with this site’s current checkout key.', 401)

  let payload
  try {
   payload = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(body))
  } catch {
   throw new VaneError('invalid_delivery', 'Send valid UTF-8 JSON.')
  }
  insist(payload && typeof payload === 'object' && !Array.isArray(payload) &&
   Object.keys(payload).every(key => ['type', 'orderId', 'orderDay', 'currency', 'amountMinor', 'renewalOf'].includes(key)),
   'fields', 'Send only type, orderId, orderDay, currency and amountMinor, and for a renewal renewalOf, the random orderId of the first order. Never send a customer or subscription ID.')
  const {type, orderId, orderDay, currency: inputCurrency, amountMinor, renewalOf} = payload
  insist(type === 'purchase' || type === 'refund', 'type', 'Choose purchase or refund.')
  const orderKey = await checkoutOrderKey(siteId, orderId)
  // A renewal's key is its own digest, a colon and the first order's digest, so the link needs no other field.
  // Naming a known renewal links to that renewal's first order.
  let linked: string | null = null, named: string | null = null, first: string | null = null
  if (renewalOf !== undefined) {
   const given = await checkoutOrderKey(siteId, renewalOf)
   const [known] = await rows<{first: string}>(env, `SELECT substr(order_key,66) AS first FROM vane_checkout_orders
    WHERE site_id=?1 AND order_key>=?2||':' AND order_key<?2||';'`, siteId, given)
   first = known?.first ?? given
   insist(first !== orderKey && given !== orderKey, 'renewal', 'An order cannot renew itself. Give the renewal its own random orderId and name the first order in renewalOf.')
   linked = orderKey + ':' + first
   named = orderKey + ':' + given
  }
  insist(typeof orderDay === 'string' && typeof inputCurrency === 'string', 'fields', 'Send orderDay and currency as strings.')
  const day = localDate(orderDay), currency = cleanCurrency(inputCurrency)
  insist(Number.isSafeInteger(amountMinor) && amountMinor >= 0 && amountMinor <= 1e9 * 10 ** minorDigits(currency),
   'amount', 'Send a non-negative whole amount in the currency’s minor units.')
  const value = await site(env, siteId)
  const today = localDay(clock(), value.config.timeZone ?? 'UTC')
  const cutoff = retentionCutoff(value.config, today)
  insist(day <= today, 'day', 'An order cannot be dated in the future.')
  insist(!cutoff || day >= cutoff, 'retention', 'This order is outside site retention.', 409)

  // Guard the write against a concurrent key rotation, settings change or erasure.
  // Cumulative refunds converge even when a retry arrives after a later refund.
  const result = await statement(env, `
   INSERT INTO vane_checkout_orders(site_id,order_key,day,currency,gross_minor,refunded_minor)
   SELECT ?1,COALESCE((SELECT order_key FROM vane_checkout_orders WHERE site_id=?1 AND order_key>=?2 AND order_key<?2||';'),?9,?2),?3,?4,?5,?6
   WHERE EXISTS (SELECT 1 FROM vane_checkout_keys WHERE site_id=?1 AND sealed_key=?7)
     AND EXISTS (SELECT 1 FROM vane_sites WHERE id=?1 AND version=?8)
     AND NOT EXISTS (SELECT 1 FROM vane_deletions WHERE site_id=?1 AND before_day>?3)
   ON CONFLICT(site_id,order_key) DO UPDATE SET
     order_key=COALESCE(?9,vane_checkout_orders.order_key),
     gross_minor=COALESCE(vane_checkout_orders.gross_minor,excluded.gross_minor),
     refunded_minor=MAX(vane_checkout_orders.refunded_minor,excluded.refunded_minor)
   WHERE (?9 IS NULL OR vane_checkout_orders.order_key IN (?2,?9,?10))
     AND vane_checkout_orders.day=excluded.day AND vane_checkout_orders.currency=excluded.currency
     AND (excluded.gross_minor IS NULL OR vane_checkout_orders.gross_minor IS NULL OR vane_checkout_orders.gross_minor=excluded.gross_minor)
     AND COALESCE(vane_checkout_orders.gross_minor,excluded.gross_minor,MAX(vane_checkout_orders.refunded_minor,excluded.refunded_minor))
         >= MAX(vane_checkout_orders.refunded_minor,excluded.refunded_minor)
  `, siteId, orderKey, day, currency, type === 'purchase' ? amountMinor : null, type === 'refund' ? amountMinor : 0,
  stored.sealed_key, value.version, linked, named).run()
  insist(result.meta.changes === 1, 'conflict', 'The delivery conflicts with the order, the first order it already renews or the site settings, or the order date was erased.', 409)
  // The sender alone can correct a wrong first order, so say at once whether this one can be credited.
  return Response.json({accepted: true, ...(first ? {renewal: await renewalMatch(env, value, first)} : {})}, {status: 202, headers})
 } catch (error) {
  const failure = error instanceof VaneError ? error : new VaneError('checkout_unavailable', 'The checkout delivery could not be processed. Retry later.', 500)
  return Response.json({error: failure.code, message: failure.message}, {status: failure.status, headers})
 }
}
