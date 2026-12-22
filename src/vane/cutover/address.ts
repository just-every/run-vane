import type { Config, Site } from '../core'
import type { Rule } from '../goal-outcome'
import { pathAllowed } from '../paths'
import { robots } from './robots'
import { body, named, reason, Unread } from './scan'

/** What the website answers at a goal's address. `looks_like` is null while that is unknown. */
export interface GoalAddress { path: string; looks_like: ('home page' | 'invented address')[] | null; detail: string }

const LIMIT = 10
const slug = () => 'vane-check-' + crypto.randomUUID().slice(0, 8)

// What a person would tell two pages apart by: the title and text, and the scripts that draw the rest.
function looks(html: string) {
  const scripts = [...html.matchAll(/<script\b[^>]*?\ssrc\s*=\s*["']?([^"'\s>]+)/gi)].map(m => m[1])
  const text = html.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<(script|style|template)\b[\s\S]*?<\/\1\s*>/gi, ' ').replace(/<[^>]*>/g, ' ')
  return { text, scripts: JSON.stringify(scripts) }
}
type Look = ReturnType<typeof looks>

// A counter, a date or an address repeated in the text is no difference. Both addresses leave both texts, so a word
// that one page only happens to share with the other's address cannot tell them apart.
function alike(a: Look, b: Look, paths: string[]) {
  const names = paths.flatMap(path => path === '/' ? [] : [path, path.slice(1)]).sort((x, y) => y.length - x.length)
  const plain = ({ text }: Look) => names.reduce((rest, name) => rest.replaceAll(name, ' '), text).replace(/\d+/g, '0').replace(/\s+/g, ' ').trim()
  return a.scripts === b.scripts && plain(a) === plain(b)
}

/** Compare each goal's own address with the home page and with an address nobody made. Many sites answer every address
 * with the same page, and there a goal on /thanks counts anybody who opens it. This informs and never refuses. */
export async function goalAddresses(value: Pick<Site, 'origin'> & { config: Config }, goals: { name: string; rule: Rule | null }[], beforeFetch?: () => Promise<void>) {
  const answers = new Map<string, GoalAddress>(), asked = new Map<string, string[]>(), origin = new URL(value.origin).origin
  for (const { name, rule } of goals) {
    if (!rule || rule.kind === 'event') continue
    const { path } = rule, unknown = (detail: string) => { answers.set(name, { path, looks_like: null, detail }) }
    if (path.includes('*')) unknown('The rule covers more than one address, so none was opened.')
    else if (path.includes('/:') || value.config.rewrites?.some(r => r.to === path)) unknown('Vane stores several addresses under this path, so none was opened.')
    else if (!pathAllowed(value.config, path)) unknown('The site leaves this path out of its count, so the goal cannot record. Its address was not opened.')
    else if (!asked.has(path) && asked.size >= LIMIT) unknown(`Only the first ${LIMIT} goal addresses are opened.`)
    else asked.set(path, [...asked.get(path) ?? [], name])
  }
  if (!asked.size) return answers

  const load = async (path: string) => {
    const url = new URL(path, origin)
    // No browser cookies, authorization or redirect are followed, as in the page scan.
    const r = await fetch(url.href, { redirect: 'manual', credentials: 'omit', headers: { accept: 'text/html', 'user-agent': 'Vane' }, signal: AbortSignal.timeout(5000) })
    if (r.status >= 300 && r.status < 400) {
      await r.body?.cancel()
      throw new Unread(`redirects to ${named(r.headers.get('location') ?? '', url.href)}, which this check does not follow`)
    }
    return { ok: r.ok, status: r.status, html: await body(r) }
  }
  type Page = { ok: boolean; status: number; path: string; look: Look } | { why: string }
  let policy: ReturnType<typeof robots> | undefined, closed = ''
  await beforeFetch?.()
  try {
    const answer = await load('/robots.txt')
    if (!answer.ok && answer.status !== 404) throw new Unread(`answered HTTP ${answer.status}`)
    policy = robots(answer.ok ? answer.html : '')
  } catch (e) { closed = `/robots.txt ${reason(e)}` }
  const read = async (path: string): Promise<Page> => {
    if (!policy) return { why: `was not opened, because ${closed}` }
    if (!policy.allows(new URL(path, origin))) return { why: 'is closed to crawlers by robots.txt' }
    try {
      const { ok, status, html } = await load(path)
      return { ok, status, path, look: looks(html) }
    } catch (e) { return { why: reason(e) } }
  }
  await beforeFetch?.()
  const [home, invented, ...pages] = await Promise.all([read('/'), read('/' + slug()), ...[...asked.keys()].map(read)])
  ;[...asked].forEach(([path, names], index) => {
    const page = pages[index]!, answer = (): Omit<GoalAddress, 'path'> => {
      if ('why' in page) return { looks_like: null, detail: `${path} ${page.why}.` }
      if (!page.ok) return { looks_like: null, detail: `${path} answered HTTP ${page.status}, so nobody may be able to reach this goal.` }
      const same = (other: Page | undefined) => !!other && 'look' in other && alike(other.look, page.look, [path, other.path])
      const looks_like: ('home page' | 'invented address')[] = [...(path !== '/' && same(home) ? ['home page' as const] : []), ...(same(invented) ? ['invented address' as const] : [])]
      if (looks_like.length) return { looks_like, detail: `${path} answers with the same page as ${looks_like.map(l => l === 'home page' ? 'the home page' : 'an address made up for this check').join(' and ')}. So it may not exist, and the goal counts anybody who opens it. A site that draws its pages in the browser looks the same here: open ${path} once yourself. If it is not a page only a finished step reaches, use an event goal.` }
      const unread = [['The home page', path === '/' ? undefined : home], ['An address made up for this check', invented]].flatMap(([label, other]) => other && typeof other === 'object' && 'why' in other ? [`${label} ${other.why}`] : [])
      return unread.length ? { looks_like: null, detail: `${path} answers, but could not be compared fully. ${unread.join('. ')}.` }
        : { looks_like, detail: `${path} answers with a page of its own.` }
    }
    for (const name of names) answers.set(name, { path, ...answer() })
  })
  return answers
}
