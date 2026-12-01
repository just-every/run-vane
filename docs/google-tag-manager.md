# Install with Google Tag Manager

## Import the template

1. Open your site in Vane and go to **Settings → Install the script**. Choose **Download GTM template** and copy your site ID and Vane installation origin. You can also download the [template from the repository](../connectors/gtm/template.tpl).
2. In your GTM web container, open **Templates → Tag Templates → New**. Use the three-dot menu to **Import** the downloaded file.
3. In the Template Editor, open **Permissions → Injects scripts** and replace `https://analytics.example.com/vane.js*` with the same pattern on your own Vane origin. Keep the `/vane.js*` suffix. Save the template.
4. Create a Vane tag with **Install and track pageviews**, your Vane installation origin (HTTPS, with no path), and your site ID. Choose **Initialization – All Pages**. The GTM tag takes the place of the Vane script snippet.

Set your consent manager's default for `analytics_storage` during **Consent Initialization**, before the Vane tag fires. Use `denied` wherever analytics requires opt-in, and have your consent manager update the state to `granted` after opt-in. Restore returning visitors' saved choice before the Vane tag fires. If your consent manager restores it asynchronously, use its ready event to trigger the install tag and fire event tags after that.

Leave the tag's **Additional consent checks** setting at **Not set** so Vane receives GTM's consent state. GTM treats an unset consent signal as granted. Vane uses the page's initial GTM consent state, so a new grant takes effect on the next page load. Revoking consent stops mapped events immediately.

If you have a Content Security Policy, allow your Vane installation's origin in `script-src` and `connect-src`.

## Map a purchase event

1. In GTM, create Version 2 **Data Layer Variables** for the fields you want to map. For the sample below, use `ecommerce.currency` and `ecommerce.value`.
2. Create a second Vane tag with the same origin and site ID. Choose **Send a custom event**, enter `Purchase` as the event name and add the rows below.
3. Attach a **Custom Event** trigger for `purchase`. Use **Preview** to test the container, then publish your container when it works.

| Vane property | Value or Data Layer Variable |
| --- | --- |
| `currency` | the variable for `ecommerce.currency` |
| `order_value` | the variable for `ecommerce.value` |

```js
window.dataLayer = window.dataLayer || [];
window.dataLayer.push({
  event: 'purchase',
  ecommerce: { currency: 'USD', value: 42 }
});
```

Choose up to 30 properties with names of 1–40 lowercase letters, digits, hyphens or underscores. Map short, non-personal strings or finite numbers. Skip fields such as email addresses, phone numbers and customer identifiers.

## Check the report

With analytics consent granted, reload the website and trigger the purchase. In Vane, look for **Purchase** under **Custom events** and `USD` and `42` under **Event properties**. Try the same action in a fresh browser session with analytics consent denied and confirm that the Purchase count stays the same.

**Verify installation** in Vane checks the site's HTML for a script snippet. Use GTM Preview and the Vane report to check this installation.
