import type { Env, Site } from '../core'
import type { InstrumentationReport } from '../instrumentation'
import { trackingSnippet } from '../views/script-copy'

const loopback = (origin: string) => /^(?:localhost|127(?:\.\d+){3}|\[::1\])$/.test(new URL(origin).hostname)
const listed = (pages: string[]) => pages.slice(0, 5).join(', ') + (pages.length > 5 ? ` and ${pages.length - 5} more` : '')

/** What still keeps a site from being counted, as one message to the people who can change it. The tag belongs to
 * whoever edits the website. Whether visitors must be asked belongs to Vane's owner, so it is explained, never advised. */
export function handover(env: Env, { id, origin, config }: Site, report: InstrumentationReport, crawled: boolean) {
  const { problems, inspectedPages, pageviews, unread, countedLately } = report, vane = new URL(env.AUTH_ORIGIN).origin
  const untagged = problems.flatMap(p => p.kind === 'missing-script' ? [p.page!] : [])
  // Nobody has seen a page and nothing arrives, so the tag may well be missing.
  const unseen = !inspectedPages && !countedLately
  const consent = problems.some(p => p.kind === 'consent-missing') || unseen && config.consent === 'required' && !config.consentAdapter
  if (!untagged.length && !unseen && !consent) return undefined

  const editor = `whoever edits ${origin}`, owner = "Vane's owner", steps: { missing: string, who: string, ask: string }[] = []
  if (loopback(vane) && !loopback(origin)) steps.push({ missing: 'public address', who: owner,
    ask: `Vane runs at ${vane}, which only that computer can open, so a tag on the live website reaches nothing. Deploy Vane first. The tag below then changes to the new address.` })
  if (untagged.length || unseen) {
    const why = !crawled ? ' (it does so only for a site administrator)' : unread?.[0] ? ` (${unread[0].url} ${unread[0].why})` : ''
    const where = unseen || untagged.length === inspectedPages ? 'every page, usually through the shared template,' : listed(untagged)
    steps.push({ missing: 'tag', who: editor, ask: `${unseen ? `Vane did not read a page of the site${why}, so first check whether this tag is already there. If not, add it` : 'add this tag'} once to ${where} before </head>, replacing any older Vane tag, and publish:
${trackingSnippet(env.AUTH_ORIGIN, { id, config })}
If the website tool has its own Vane setting, enter ${vane} and ${id} there instead. If the site sends a Content Security Policy, allow ${vane} in script-src and connect-src.` })
  }
  if (consent) steps.push({ missing: 'consent', who: owner, ask: `the site is set to "Consent required"${config.consentRegions?.length ? ` in ${config.consentRegions.join(', ')}` : ''}. Vane then counts a visit only after the page tells it that the visitor agreed. ${unseen ? 'Vane has not seen whether yours does.' : 'No page Vane read does, so the tag alone counts nothing there.'} Whether visitors must be asked is your company's legal choice, so please decide:
- If they must be asked, keep the setting. Then ${editor} has the consent banner set window.vaneConsent = true before the tag runs (Google Consent Mode also works), or you choose your consent manager under More settings.
- If they need not be asked, change Consent to "Consent not required" under Collection settings, select Prepare settings change and approve it in Approvals.
Settings: ${vane}/app/sites/${id}?section=settings` })

  const partly = !unseen && (pageviews.count > 0 || !consent && untagged.length < inspectedPages)
  return {
    missing: steps.map(({ missing, who }) => ({ missing, who })),
    request: `${origin} is ${partly ? 'only partly' : 'not being'} counted in Vane. What is missing:

${steps.map(({ who, ask }, index) => `${index + 1}. For ${who}: ${ask}`).join('\n\n')}

Afterwards, open ${origin}${partly && untagged[0] ? untagged[0] : '/'} once in an ordinary browser without a content blocker${consent ? ', agree if it asks,' : ''} and tell me when. That visit has to arrive in Vane before anything counts as working.`,
    check: 'A reply that it is done is no proof. Call vane.tracking.diagnose again for the site day of that visit. It works once pageviews.count is a number and handover is gone.',
  }
}
