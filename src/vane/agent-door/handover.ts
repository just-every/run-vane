import type { Env, Site } from '../core'
import type { InstrumentationReport } from '../instrumentation'
import { pathAllowed, storedPath } from '../paths'
import { trackingSnippet } from '../views/script-copy'

const loopback = (origin: string) => /^(?:localhost|127(?:\.\d+){3}|\[::1\])$/.test(new URL(origin).hostname)
// Vane keeps /news/:number for many addresses, so nobody can open such a path.
const labelled = (page: string) => page.includes('/:')
const listed = (pages: string[]) => pages.slice(0, 5).map(page => labelled(page) ? `the pages Vane stores as ${page}` : page).join(', ') + (pages.length > 5 ? ` and ${pages.length - 5} more` : '')

/** What still keeps a site from being counted, as one message to the people who can change it. The tag belongs to
 * whoever edits the website. Whether visitors must be asked belongs to Vane's owner, so it is explained, never advised. */
export function handover(env: Env, { id, origin, config }: Site, report: InstrumentationReport, crawled: boolean) {
  const { problems, inspectedPages, pageviews, unread, countedLately, taggedElsewhere, lapsedSince, tagManager } = report, vane = new URL(env.AUTH_ORIGIN).origin
  // A page whose tag another script adds needs no second one, which would count every page load twice.
  const bare = problems.flatMap(p => p.kind === 'missing-script' && !taggedElsewhere?.includes(p.page!) ? [p.page!] : [])
  // A page the site leaves out of its count needs no tag. It still shows that a site nobody has counted has none.
  const wanted = bare.filter(page => pathAllowed(config, storedPath(config, page)))
  const untagged = wanted.length || countedLately || bare.length < inspectedPages ? wanted : bare
  // Nobody has seen a page and nothing arrives, so the tag may well be missing.
  const unseen = !inspectedPages && !countedLately
  const consent = problems.some(p => p.kind === 'consent-missing') || unseen && config.consent === 'required' && !config.consentAdapter
  // A whole site often moves at once, and then its robots.txt is the first address that says so.
  const elsewhere = countedLately ? undefined : unread?.find(u => u.to && [origin + '/', origin + '/robots.txt'].includes(u.url))?.to
  const moved = elsewhere && !(config.origins ?? []).includes(elsewhere) ? elsewhere : undefined
  if (!untagged.length && !unseen && !consent && !moved) return undefined

  const editor = `whoever edits ${origin}`, owner = "Vane's owner", steps: { missing: string, who: string, ask: string }[] = []
  if (loopback(vane) && !loopback(origin)) steps.push({ missing: 'public address', who: owner,
    ask: `Vane runs at ${vane}, which only that computer can open, so a tag on the live website reaches nothing. Deploy Vane first. The tag below then changes to the new address.` })
  if (moved) steps.push({ missing: 'allowed origin', who: owner,
    ask: `${origin} sends its visitors on to ${moved}, and Vane refuses page loads from an address it was not told about. If that is the same website, add ${moved} to Extra allowed origins under Settings, or no visit there is counted.` })
  if (untagged.length || unseen) {
    const why = !crawled ? ' (it does so only for a site administrator)' : unread?.[0] ? ` (${unread[0].url} ${unread[0].why})` : ''
    const where = unseen || bare.length === inspectedPages ? 'every page, usually through the shared template,' : listed(untagged)
    // A second tag beside one that comes back in the tag manager would count every page load twice.
    const before = lapsedSince ? `Vane counted these pages until ${lapsedSince}. If a tag manager added the tag, restore it there, check what was last published, and do not add the one below. Otherwise, ` : ''
    steps.push({ missing: 'tag', who: editor, ask: `${before}${unseen ? `Vane did not read a page of the site${why}, so first check whether this tag is already there. If not, add it` : 'unless another script, such as a tag manager, already adds it (two tags count every page load twice), add this tag'} once to ${where} before </head>, replacing any older Vane tag, and publish:
${trackingSnippet(env.AUTH_ORIGIN, { id, config })}
If the website tool has its own Vane setting, enter ${vane} and ${id} there instead. If the site sends a Content Security Policy, allow ${vane} in script-src and connect-src.${tagManager ? `
This site loads Google Tag Manager. If its other tags live there, add Vane there instead, never both ways: import ${vane}/connectors/gtm/template.tpl as a tag template and enter ${vane} and ${id}. Guide: https://github.com/just-every/run-vane/blob/main/docs/google-tag-manager.md.` : ''}` })
  }
  if (consent) steps.push({ missing: 'consent', who: owner, ask: `the site is set to "Consent required"${config.consentRegions?.length ? ` in ${config.consentRegions.join(', ')}` : ''}. Vane then counts a visit only after the page tells it that the visitor agreed. ${unseen ? 'Vane has not seen whether yours does.' : 'No page Vane read does, so the tag alone counts nothing there.'} Whether visitors must be asked is your company's legal choice, so please decide:
- If they must be asked, keep the setting. Then ${editor} has the consent banner set window.vaneConsent = true before the tag runs (Google Consent Mode also works), or you choose your consent manager under More settings.
- If they need not be asked, change Consent to "Consent not required" under Collection settings, select Prepare settings change and approve it in Approvals.
Settings: ${vane}/app/sites/${id}?section=settings` })

  const partly = !unseen && (pageviews.count > 0 || !consent && !moved && bare.length < inspectedPages)
  const open = wanted.find(page => !labelled(page)), page = partly && open || '/', { paths, excludePaths } = config
  // The visit that proves it has to be one this site counts.
  const visit = partly && wanted.length && !open ? 'one of those pages'
    : pathAllowed(config, storedPath(config, page)) ? origin + page
    : `a page of ${origin} that Vane counts (${paths.length ? paths.join(', ') : 'any page'}${excludePaths?.length ? `, except ${excludePaths.join(', ')}` : ''})`
  const sampled = config.sampleRate < 100 ? ` Vane counts only ${config.sampleRate}% of page loads here, so one may be left out. Reload the page a few times.` : ''
  return {
    missing: steps.map(({ missing, who }) => ({ missing, who })),
    request: `${origin} is ${partly ? 'only partly' : 'not being'} counted in Vane. What is missing:

${steps.map(({ who, ask }, index) => `${index + 1}. For ${who}: ${ask}`).join('\n\n')}

Afterwards, open ${visit} once in an ordinary browser without a content blocker${consent ? ', agree if it asks,' : ''} and tell me when.${sampled} That visit has to arrive in Vane before anything counts as working.`,
    check: 'A reply that it is done is no proof. Call vane.tracking.diagnose again for the site day of that visit. It works once pageviews.count is a number and handover is gone.',
  }
}
