import { escape, panel } from './html'
import type { ViewData } from './types'
import { wordpressDownload } from '../wordpress'

export function wordpressSettings(data: ViewData): string {
  const site = data.site
  const origin = data.origin.replace(/\/$/, '')
  return panel('WordPress and WooCommerce', `
    <p><a href="${wordpressDownload}">Download the Vane Analytics plugin</a>. In WordPress, go to Plugins → Add New → Upload Plugin. Activate it and open Settings → Vane Analytics.</p>
    <dl>
      <dt>Tracker URL</dt><dd><code data-wordpress-tracker>${escape(origin)}/vane.js</code></dd>
      <dt>Site token</dt><dd><code data-wordpress-site>${escape(site.id)}</code></dd>
      <dt>Dashboard URL</dt><dd><code data-wordpress-dashboard>${escape(origin)}/app/sites/${escape(site.id)}</code></dd>
    </dl>
    <p>For a first-party proxy, use the tracker URL from its script snippet. To enable outbound links, downloads, 404 pages or form submissions, turn them on in Collection settings.</p>
    <p>The plugin can exclude logged-in WordPress administrators. WooCommerce product activity appears in the Ecommerce funnel and product report.</p>`)
}
