import { consentedIdentity } from '../consented'
import { insist, VaneError, type Site } from '../core'
import type { TrafficReason } from '../traffic'
import { pageProps } from '../properties'
import { webmail } from '../channels'
import { keptTag, keptValue, pathAllowed, redactPath, visitSource } from '../paths'
import { paymentReferrer } from '../revenue'
import { searchTerm } from '../search'
import { validationContext } from './validation-context'
import { rawToken } from '../raw/codec'

export class CollectionRefusal extends VaneError {
 constructor(code: string, message: string, status: number, public reason: 'excluded-path' | TrafficReason) { super(code, message, status) }
}

// The browser, not the site, writes the referrer. One that is neither a web page nor an Android app is left out and the
// page view counts by its source, else as direct. Only the hostname and path are read, and no path of an overlong one.
function referringPage(input: unknown) {
 let page: URL
 try { page = new URL(typeof input === 'string' ? input : '') } catch { return null }
 if (!['http:','https:','android-app:'].includes(page.protocol)) return null
 return String(input).length > 1100 ? new URL('/', page) : page
}

// Validation has no storage side effects. A batch completes this for every
// record before creating salts or preparing any admission writes.
export async function validatePageview(request: Request, value: Site, origin: string, payload: any, now: number, context = validationContext(request, now)) {
 insist(payload && typeof payload === 'object' && !Array.isArray(payload) && Object.keys(payload).every(key => ['id','siteId','path','source','referrer','campaign','utm','ref','click','query','consent','width','search','props','consented'].includes(key)), 'fields', 'Only the declared anonymous fields are accepted.')
 insist(request.headers.get('dnt') !== '1' && request.headers.get('sec-gpc') !== '1', 'privacy_signal', 'Privacy signals stop pageview collection; an enabled counter accepts only its separate field-free request.', 403)
 const utm = payload.utm ?? {}, query = payload.query ?? {}
 insist(utm && typeof utm === 'object' && !Array.isArray(utm) && Object.keys(utm).every(key => ['source','medium','term','content'].includes(key)), 'utm', 'UTM fields are source, medium, term and content; the campaign is its own field.')
 insist(query && typeof query === 'object' && !Array.isArray(query) && Object.keys(query).every(key => (value.config.queryKeys ?? []).includes(key)), 'query', 'Only the query parameters this site keeps are accepted.')
 insist(payload.click === undefined || payload.click === true, 'click', 'The paid-click flag is true or absent.')
 insist(typeof payload.path === 'string' && /^\/[^?#\s]{0,1023}$/.test(payload.path), 'path', 'Send the page path without its query or fragment.')
 insist(payload.search === undefined || Boolean(value.config.searchParam) && typeof payload.search === 'string' && payload.search.trim().length > 0 && payload.search.length <= 100, 'search', 'Search terms are accepted only for a named site-search parameter, up to 100 characters.')
 insist(payload.width === undefined || Number.isInteger(payload.width) && payload.width >= 0 && payload.width <= 10000, 'width', 'The viewport width is a whole number of CSS pixels.')
 insist(typeof payload.id === 'string' && /^[a-f0-9-]{36}$/.test(payload.id), 'event_id', 'A fresh UUID identifies each page load.')
 const path = context.path(value, payload.path), utmSource = keptTag(utm.source)
 if (!pathAllowed(value.config, path)) throw new CollectionRefusal('path', 'This path is not collected for this site.', 403, 'excluded-path')
 const referrer = referringPage(payload.referrer)
 const own = context.ownHosts(value)
 const refHost = referrer ? (referrer.protocol === 'android-app:' ? 'android-app://' : '') + referrer.hostname.toLowerCase() : payload.source
 const mail = typeof refHost === 'string' && webmail(refHost), kept = Object.keys(query).sort().flatMap(key => { const v = keptValue(query[key]); return v === null ? [] : [key + '=' + v] })
 const excluded = context.excluded(value, typeof refHost === 'string' && !refHost.startsWith('android-app://') ? refHost : null)
 if (excluded) throw new CollectionRefusal('excluded', `This traffic is excluded from collection (${excluded}).`, 403, excluded)
 insist(context.consent(value, payload.consent), 'consent', 'Consent is required for collection.', 403)
 const event = { hostname: context.hostname(origin), path, source: mail && !utmSource && !keptTag(payload.ref) ? 'webmail' : visitSource(utmSource, keptTag(payload.ref), refHost, own), referrer: referrer && referrer.protocol !== 'android-app:' && !mail && !own.includes(referrer.hostname.toLowerCase()) ? referrer.hostname.toLowerCase() + redactPath(referrer.pathname || '/') : null, campaign: keptTag(payload.campaign) ?? 'none', utmSource, utmMedium: keptTag(utm.medium), utmTerm: keptTag(utm.term), utmContent: keptTag(utm.content), paidClick: payload.click ? 1 : 0, query: kept.length ? kept.join('&') : null }
 const payment = !utmSource && !keptTag(payload.ref) && paymentReferrer(refHost)
 // A return from a payment page keeps the tags of the page load before it, so its own are neither used nor counted.
 const removedTags = payment ? [] : Object.entries({ utm_source: utm.source, utm_medium: utm.medium, utm_campaign: payload.campaign, utm_term: utm.term, utm_content: utm.content, ref: payload.ref })
  .filter(([, tag]) => typeof tag === 'string' && tag.trim() && keptTag(tag) === null).map(([field]) => field)
 const identity = await consentedIdentity(value, request, payload, now)
 const eventId=value.id+':'+payload.id
 return { value, payload, event, identity, now, today: context.today(value), eventId, rawToken:rawToken(value.id,eventId),
  props: pageProps(payload.props), device: context.device(payload.width), geo: context.location(), search: payload.search === undefined ? null : searchTerm(payload.search),
  removedTags, payment, channel: context.channel(event.source, event.utmMedium, event.paidClick === 1) }
}
export type ValidatedPageview = Awaited<ReturnType<typeof validatePageview>>
export function samePageview(prior: { path: string; source: string; campaign: string }, current: ValidatedPageview) {
 return prior.path === current.event.path && (current.payment || prior.source === current.event.source) && prior.campaign === current.event.campaign
}
