import { isLoopbackHost } from '../../modules/operator-auth/index.mjs'
import { escape } from './html'
import type { ViewData } from './types'

function loopback(origin: string): boolean {
  const host = new URL(origin).hostname.replace(/\.$/, '')
  return isLoopbackHost(host) || /^127(?:\.\d{1,3}){3}$/.test(host)
}

/** A local copy's confirmation. The report adds what the script can reach, because it has the approved site origins. */
export const siteAdded = 'Site added.'

export function siteAddedNotice(origin: string): string {
  return loopback(origin) ? siteAdded : 'Site added. Put the script below on every page of the site; the first visit then shows here.'
}

export function scriptInstall({ origin, site }: ViewData, added = false) {
  const origins: string[] = [site.origin, ...(site.config?.origins ?? [])]
  const local = loopback(origin)
  const targets = local ? origins.filter(loopback) : origins
  const needsHosting = targets.length < origins.length
  const message = local
    ? `<strong>This script works only on this computer.</strong>${needsHosting
      ? ' For real visitors, <a href="https://github.com/just-every/run-vane/blob/main/README.md#deploy">put Vane online first</a>, then use the hosted script from the online copy’s Settings.'
      : ''}`
    : ''
  const guidance = added
    ? `<p role="status">${siteAdded} ${message}</p>`
    : message ? `<p>${message}</p>` : ''
  const instructions = targets.length
    ? `Add this script to the <code>&lt;head&gt;</code> of every page on <strong>${escape(targets.join(', '))}</strong>.`
    : 'To try Vane here, add a local test site using its exact address and copy that site’s script.'
  return { local, needsHosting, guidance, instructions }
}
