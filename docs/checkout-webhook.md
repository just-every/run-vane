# Confirm orders from your checkout

Open your site's **Settings** and select **Enable checkout webhook**. Save the signing key in your checkout server's secret store. Vane shows it once. Rotating or disabling the key stops deliveries signed with the old key. Previously recorded orders stay in the report.

## Send the browser purchase

Give each order a random, opaque ID, such as a UUID. Use that same ID in the purchase event on the receipt page and on the server. It has up to 128 plain characters, without spaces or `@`. Your shop's own order number works too. Vane keeps only a digest, but short numbers are easy to guess, so prefer a random ID. Keep customer names, contact information, payment details and the signing key out of the browser event.

```js
vane('Purchase', { orderId, revenue: { amount: 75, currency: 'USD' } })
```

Vane records one purchase per order ID on a site. Loading the receipt again, on any day or device, adds no second purchase and no revenue. See [Count revenue](getting-started.md#count-revenue).

## Sign checkout deliveries

After payment succeeds, send a purchase to the site-specific webhook URL shown in Settings. Sign the exact UTF-8 JSON bytes with HMAC-SHA256 using the signing key as text. Send the lowercase hex digest as `X-Vane-Signature: sha256=<digest>`. This Node.js example reads the webhook URL and key from the checkout's environment.

```js
import { createHmac } from 'node:crypto'

async function sendCheckoutEvent(event) {
  const body = JSON.stringify(event)
  const digest = createHmac('sha256', process.env.VANE_CHECKOUT_KEY)
    .update(body, 'utf8')
    .digest('hex')
  const response = await fetch(process.env.VANE_CHECKOUT_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Vane-Signature': 'sha256=' + digest,
    },
    body,
  })
  if (response.status === 409 && (await response.json()).error === 'retention') {
    // Stop delivery and reconcile this order in checkout and billing.
    return 'retention'
  }
  if (!response.ok) throw new Error('Vane returned HTTP ' + response.status)
  return 'accepted'
}

const order = { orderId, orderDay: '2026-12-01', currency: 'USD' }
const payment = await sendCheckoutEvent({ ...order, type: 'purchase', amountMinor: 7500 })
// Later, when billing issues a partial refund on the recorded payment
if (payment === 'accepted') {
  await sendCheckoutEvent({ ...order, type: 'refund', amountMinor: 2000 })
}
```

Use the original order's date in the Vane site's time zone and the original currency in both messages. Amounts are whole minor units, such as cents for USD or yen for JPY. For each refund, send the **total refunded so far** for that order. For example, send `3000` after another $10.00 is refunded on the order above. Vane keeps the largest accepted cumulative refund. A refund received before payment is applied when the purchase arrives. Vane returns HTTP 409 for conflicting order dates, currencies or purchase amounts, or refunds above the purchase amount.

## When retention cuts off refunds

On HTTP 409, check the response body. An `error` of `retention` means Vane refused that delivery because the **original order day** was before the site's current cutoff. The cutoff day itself is eligible. With 90 days of history, an order from December 10, 2026 can still receive a refund update on March 10, 2027, but falls outside the window on March 11. Vane uses the site's local calendar. A renewal has its own order day.

The cutoff applies even before the owner runs **Apply retention**. The old payment can still appear with too little refunded and too much net. Vane keeps no record of the refused update. The response tells the sender what happened to that delivery. It says nothing about whether billing issued the refund. Stop delivery on `retention`. Keep the original dates, leave the site's privacy settings in place and never resubmit an expired or erased order.

**Extending history can reopen an order for updates. It cannot recover missed refunds.** The [report](#read-the-report) and [the agent's purchase value answer](agents.md#compare-recorded-purchase-value-with-visits) check the site's approved settings, even on the first read after an extension. For each earlier rule Vane uses the local day just before the next approval, in the outgoing time zone. It checks each payment against the latest cutoff reached then or now. Only payments with positive recorded net can lose more to refunds. A new cumulative refund changes the recorded amount, and a full refund removes that payment from the warning.

A warning shows **risk**. Vane cannot tell when a payment first reached the webhook, whether an update was refused or how much, if anything, is missing. Even zero recorded refunds and a long window today leave those questions open.

An older store can use the same approved proposals. A whole-history archive carries them, but a single-site transfer leaves them behind. If an intervening version is missing, Vane can still use the cutoff when the earlier rule was approved. It cannot tell how long that rule lasted.

Where settings are missing or incomplete, Vane marks remaining payments with **unknown coverage** only if the shortest allowed window (30 days) could have excluded them. It uses the furthest possible local date (UTC+14) at the end of the gap, or at read time if the gap is still open. This bounds uncertainty without assuming a short policy applied. Erasure removes the orders themselves. No warning reconstructs them.

Before ranking campaigns, reconcile the figures with checkout and billing.

1. Match the same orders by their opaque IDs inside your own checkout and billing systems. Vane's aggregate answer omits the IDs. Use the same site, entry filters, original order dates and time zone as Vane, with the end date excluded. Keep orders without a campaign separate.
2. For each currency, compare gross and the cumulative refunds for those orders through the same observation time, including refunds issued after the order period. Subtract the cumulative amount once. A report of refunds processed during the period can include unrelated orders and miss later refunds.
3. Give both campaigns the same time after purchase for refunds to appear. If the windows differ or the orders cannot be matched, leave the ranking open.

## Send subscription renewals

Give each renewal its own new random order ID. In `renewalOf`, name the order ID you sent with the subscription's first payment. Keep that first ID beside the subscription in your own system. Vane refuses customer and subscription IDs.

```js
const renewal = { orderId: renewalOrderId, orderDay: '2027-01-01', currency: 'USD' }
await sendCheckoutEvent({ ...renewal, type: 'purchase', amountMinor: 7500, renewalOf: orderId })
await sendCheckoutEvent({ ...renewal, type: 'refund', amountMinor: 7500 })
```

The renewal counts on its own day and is credited to the campaign of the first order. A refund names the renewal's own `orderId` and lowers the renewal amount. It may omit `renewalOf`. A renewal needs no browser event. A new payment sent without `renewalOf` counts in `first_value`.

An HTTP 202 response to a purchase with `renewalOf` says whether the first order can be credited. Look for `"renewal": {"matched": true}`, or `matched: false` with a `reason` and `detail`. Vane records the reported payment in either case.

| Reason | Meaning |
| --- | --- |
| `original_unknown` | No order or browser purchase with that ID has arrived. Check the ID. The credit appears if it arrives later. |
| `original_unknown_or_erased` | The same, on a site where history was erased. Vane cannot tell an erased ID from an unknown one. |
| `original_outside_retention` | The first purchase is older than the site keeps history. |
| `original_without_receipt` | The first payment arrived, but its browser purchase did not, so its campaign was never known. |
| `original_is_renewal` | The ID belongs to a renewal that arrived after this one. Check the first order ID in billing. |

Once the first receipt falls outside retention, a renewal loses its campaign credit. Its own refund window still follows the renewal's order day. A renewal keeps the first order it was given. Naming a different one returns HTTP 409.

## Read the report

Open **Goals → Confirmed orders and refunds** in the site report. Confirmed means the browser purchase matched a checkout payment for the same site. Unconfirmed means Vane saw a browser purchase and has no matching payment. Server-only means the checkout reported a payment but Vane saw no matching browser purchase. The panel shows net after recorded refunds by checkout currency. Paid orders and their refunds appear under the original order date. Check the [refund warning](#when-retention-cuts-off-refunds) for the selected and compared periods separately.

For each order ID, Vane uses the first retained browser purchase on that site to assign a source and apply traffic filters. A receipt after midnight can confirm the previous day's payment. Opening the receipt again from a different campaign does not move the credit. An unconfirmed order counts once on its first browser purchase date. Server-only payments appear in unfiltered totals and have no campaign.

Renewals have their own table, **Renewals by source**. They are part of checkout revenue and left out of the four order counts and the divergence alert. Agents read first and repeat money by campaign with [`vane.stats.query`](agents.md#compare-recorded-purchase-value-with-visits).

Checkout comparisons use whole order days. Download the tables from **Notes and coverage → Download tables as CSV**. When coverage is limited, checkout revenue, matched sources and renewals include `refundLimitedOrders`, `refundHistoryUnknownOrders` and `refundCoverage` on affected rows. The note includes the dates, time zone and read time. Columns starting with `previousRefund` refer to the compared period. Keep each warning with its figures. Unaffected files keep their original columns.

Vane stores a site-scoped digest of the order ID alongside the currency, date and amounts. For a renewal it also stores the digest of the first order ID, which links the payments of one subscription to each other and to nobody by name. The webhook refuses extra fields and discards the original ID and request body.

Under **Settings → Traffic alerts**, choose **Tracking health: browser and checkout orders diverge** to receive an alert when a daily check finds an unconfirmed or server-only order. The alert includes the four order counts. It sends again after a daily check finds that orders match and a later check finds another gap.

History exports and site transfers carry the recorded orders, refunds and matches. After restoring or transferring a site, enable its checkout webhook and update the checkout server with the new signing key.

## Going back to 0.1.67

Pause rankings and any actions based on exported net. Save the private comparison with its filters, dates, read time, currencies and warnings. Follow the [return instructions](../OPERATIONS.md#before-you-go-back-from-0168-to-0167) and switch the Worker and matching assets together on the same store. This change adds no migration or stored record. Preserve approvals and the erasure journal in both directions.

On 0.1.67 the agent checks only the current cutoff and the panel and CSVs lack these warnings. A previously affected result can say `recorded` again. Both campaign files also lose [the distinct identities](movement.md#check-each-exact-campaign). On return, rerun the same ended periods and reconcile cumulative refunds before resuming decisions. Never restore erased history or replay refused deliveries to correct a comparison.
