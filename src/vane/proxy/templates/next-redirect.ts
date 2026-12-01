import { redirectPath } from '../redirect-path'
import { file, settings, type ProxySetupInput } from './common'

export function nextRedirectFile(input: ProxySetupInput) {
 return file('proxy.js',`import { NextResponse } from 'next/server';

const settings = ${settings(input)};
const redirectPath = ${redirectPath.toString()};

// Merge this into an existing Next.js proxy if the site already has one.
export async function proxy(request) {
 const credential = process.env.VANE_PROXY_CREDENTIAL;
 const path = request.nextUrl.pathname;
 if (!credential || !['GET', 'HEAD'].includes(request.method) || path === '/' || !redirectPath(path, settings.publicPrefix)) return;
 // Only serve the registered public hostname. Use the configured origin for Location,
 // since Next can see the private listener as the request URL behind an ingress.
 if (!new Set([new URL(settings.siteOrigin).host, new URL(settings.siteOrigin).hostname]).has(request.headers.get('host'))) return;
 try {
  const response = await fetch(settings.installationOrigin + '/api/vane/proxy/' + settings.connectionId + '/redirects', {
   headers: { authorization: 'Bearer ' + credential },
   cache: 'no-store', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(1500)
  });
  if (!response.ok) return;
  const rules = await response.json();
  const rule = rules.find(rule => rule.source === path);
  if (!rule || rule.destination === path || !redirectPath(rule.destination, settings.publicPrefix)) return;
  return NextResponse.redirect(new URL(rule.destination, settings.siteOrigin), {
   status: 307, headers: { 'cache-control': 'no-store' }
  });
 } catch {
  // A missing connection or unavailable Vane leaves ordinary Next routing in place.
  return;
 }
}
`)
}
