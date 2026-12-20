# Confirm orders from your checkout

Open your site's **Settings** and select **Enable checkout webhook**. Save the signing key in your checkout server's secret store. Vane shows it once. Rotating or disabling the key stops deliveries signed with the old key. Previously recorded orders stay in the report.

## Send the browser purchase

Give each order a random, opaque ID, such as a UUID. Use that same ID in the purchase event on the receipt page and on the server. Use only letters, digits, underscores or hyphens, up to 128 characters. Keep customer names, contact information, payment details and the signing key out of the browser event.

```js
vane('Purchase', { orderId, revenue: { amount: 75, currency: 'USD' } })
```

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
  if (!response.ok) throw new Error('Vane returned HTTP ' + response.status)
}

const order = { orderId, orderDay: '2026-12-01', currency: 'USD' }
await sendCheckoutEvent({ ...order, type: 'purchase', amountMinor: 7500 })
await sendCheckoutEvent({ ...order, type: 'refund', amountMinor: 2000 })
```

Use the original order's date in the Vane site's time zone and the original currency in both messages. Amounts are whole minor units, such as cents for USD or yen for JPY. For each refund, send the **total refunded so far** for that order. For example, send `3000` after another $10.00 is refunded on the order above. You can resend a delivery safely. A refund received before payment is applied when the purchase arrives. Vane returns HTTP 409 for conflicting order dates, currencies or purchase amounts, or refunds above the purchase amount.

## Read the report

Open **Goals → Confirmed orders and refunds** in the site report. Confirmed means the browser purchase matched a checkout payment for the same site. Unconfirmed means Vane saw a browser purchase and has no matching payment. Server-only means the checkout reported a payment but Vane saw no matching browser purchase. The panel shows net revenue after refunds by checkout currency. Paid orders and their refunds appear under the original order date.

For each order ID, Vane uses the first retained browser purchase on that site to assign a source and apply traffic filters. A receipt after midnight can confirm the previous day's payment. Opening the receipt again from a different campaign does not move the credit. An unconfirmed order counts once on its first browser purchase date. Server-only payments appear in unfiltered totals and have no campaign.

Checkout comparisons use whole order days. Download order counts, revenue and matched orders by source from **Notes and coverage → Download tables as CSV**.

Vane stores a site-scoped digest of the order ID alongside the currency, date and amounts. The webhook refuses extra fields and discards the original ID and request body.

Under **Settings → Traffic alerts**, choose **Tracking health: browser and checkout orders diverge** to receive an alert when a daily check finds an unconfirmed or server-only order. The alert includes the four order counts. It sends again after a daily check finds that orders match and a later check finds another gap.

History exports and site transfers carry the recorded orders, refunds and matches. After restoring or transferring a site, enable its checkout webhook and update the checkout server with the new signing key.
