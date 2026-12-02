import branding from '../branding.json'
import { ink } from '../base/theme-frame'

const { name: productName, primaryColor: accentColor } = branding
const seedTheme = '/rer-theme.css'
const brandTheme = '/vane-brand.css'
if (!/^#[0-9a-f]{6}$/i.test(accentColor)) throw new Error('The brand primaryColor must be #rrggbb.')

export const installedTheme = { href: accentColor.toLowerCase() === '#1d58f0' ? seedTheme : brandTheme, productName, accentColor }

export function brandCssResponse(request: Request): Response | null {
  if (installedTheme.href !== brandTheme || new URL(request.url).pathname !== brandTheme) return null
  if (request.method !== 'GET' && request.method !== 'HEAD') return null
  const css = `@import url('${seedTheme}');\n:root{--rer-accent:${accentColor};--rer-accent-text:${ink(accentColor)};--rer-focus:${accentColor};--rer-chart:${accentColor};--rer-tint:color-mix(in srgb, ${accentColor} 10%, white)}`
  return new Response(request.method === 'HEAD' ? null : css, {
    headers: { 'content-type': 'text/css; charset=utf-8', 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff' },
  })
}
