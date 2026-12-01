/// <reference types="vite/client" />

import plugin from '../../connectors/wordpress/vane.php?raw'
import commerce from '../../connectors/wordpress/woocommerce.php?raw'
import cart from '../../connectors/wordpress/cart.js?raw'
import { zip } from './zip'

export const wordpressDownload = '/api/vane/wordpress-plugin'

const bundle = zip([
  { name: 'vane-analytics/vane.php', text: plugin },
  { name: 'vane-analytics/woocommerce.php', text: commerce },
  { name: 'vane-analytics/cart.js', text: cart },
], Date.UTC(2026, 11, 1))

export function wordpressPluginResponse(request: Request): Response | null {
  if (new URL(request.url).pathname !== wordpressDownload) return null
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response(null, { status: 405, headers: { allow: 'GET, HEAD' } })
  }
  return new Response(request.method === 'HEAD' ? null : bundle, {
    headers: {
      'content-type': 'application/zip',
      'content-disposition': 'attachment; filename="vane-analytics.zip"',
      'cache-control': 'public, max-age=300',
      'x-content-type-options': 'nosniff',
    },
  })
}
