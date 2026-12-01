/// <reference types="vite/client" />
import { ink } from '../base/theme-frame'
import savedBranding from '../branding.json'

interface Profile {
  branding?: { name: string; primaryColor: string; purpose?: string; sitesIntro?: string }
  siteCategory?: { label: string; hint?: string }
  newSiteDefaults?: { excludePaths?: string[] }
}

// The optional profile file belongs to the downstream installation.
const profiles = import.meta.glob<Profile>('../vane.profile.json', { eager: true, import: 'default' })
export const profile = profiles['../vane.profile.json'] ?? {}
export const branding = profile.branding ?? savedBranding
const accent = profile.branding?.primaryColor
if (accent !== undefined && !/^#[0-9a-f]{6}$/i.test(accent)) throw new Error('vane.profile.json primaryColor must be #rrggbb.')

export const installedTheme = accent ? '/vane-profile.css' : '/rer-theme.css'

export function profileTheme(request: Request): Response | undefined {
  if (!accent || new URL(request.url).pathname !== installedTheme || !['GET', 'HEAD'].includes(request.method)) return
  const css = `@import url("/rer-theme.css");\n:root{--rer-accent:${accent};--rer-accent-text:${ink(accent)};--rer-focus:${accent};--rer-link:${accent};--rer-chart:${accent}}\n`
  return new Response(request.method === 'HEAD' ? null : css, {
    headers: { 'content-type': 'text/css; charset=utf-8', 'cache-control': 'no-cache' },
  })
}
