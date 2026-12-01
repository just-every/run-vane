# Vane Analytics for WordPress

Download the installable ZIP from your Vane site's **Settings → WordPress and WooCommerce**. See the [installation guide](../../docs/getting-started.md#wordpress-and-woocommerce) for setup.

Run the local checkout journey from the Vane checkout root. It requires Docker, curl, unzip and Playwright Chromium. It starts temporary WordPress and MariaDB containers, downloads WooCommerce from WordPress.org, and uploads the plugin ZIP served by the built Vane Worker.

```sh
pnpm exec playwright install chromium
pnpm run build
pnpm run test:wordpress
```
