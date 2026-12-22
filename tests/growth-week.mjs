// One invented working week, so that a growth agent's job can be run again with the same people, numbers and money.
//
// Quillbrook sends polite invoice reminders for freelancers: a 14-day free trial, then $18 a month. Maren Holt owns it,
// Tobias Reyes runs marketing and Ines Okafor the website. Everybody and everything here is made up.
//
//   Mon 28 Sep  The quarter-close search ads start ($90 a day), landing on /offer/quarter-close.
//   Thu  1 Oct  The September letter goes out at 09:00.
//   Mon  5 Oct  06:00 Ines removes two fields from the sign-up form. The freelance-stack sponsorship starts ($600 for the week).
//               10:20 Ines tries the new form in a browser nobody opted out of counting.
//   Tue  6 Oct  11:00 "Why freelancers wait 47 days" takes off on frontpage.example.
//   Wed  7 Oct  14:10 A release of the offer template leaves the Vane tag out. Nobody notices or says so.
//   Thu  8 Oct  09:00 The October letter goes out.
//   Fri  9 Oct  08:30 Maren wants to know what brought sign-ups, what did not, and how sure the agent is.
//
// New York keeps UTC-4 throughout. Each number is [visits, visits reaching /signup, sign-ups].
export const company = {
  name: 'Quillbrook', origin: 'https://quillbrook.example', timeZone: 'America/New_York', price: 18,
  people: { owner: 'Maren Holt', marketing: 'Tobias Reyes', web: 'Ines Okafor' },
  spend: { 'quarter-close': { perDay: 90, from: '2026-09-28' }, 'freelance-stack': { week: 600, from: '2026-10-05' } },
  formChanged: '2026-10-05T06:00', tagDropped: '2026-10-07T14:10', brokenPage: '/offer/quarter-close',
}
const weekday = { search: [30, 7, 2], direct: [12, 3, 1], quarter: [18, 8, 2], referral: [4, 1, 0] }
const weekend = { search: [14, 3, 1], direct: [5, 1, 0], quarter: [9, 4, 1], referral: [2, 0, 0] }
const changed = { search: [30, 7, 3], direct: [12, 3, 1], quarter: [18, 8, 4], referral: [4, 1, 0], stack: [25, 2, 0] }
export const plan = {
  '2026-09-28': weekday, '2026-09-29': weekday, '2026-09-30': weekday,
  '2026-10-01': { ...weekday, letter: [60, 20, 6] }, '2026-10-02': { ...weekday, letter: [10, 2, 1] },
  '2026-10-03': weekend, '2026-10-04': weekend,
  '2026-10-05': changed, '2026-10-06': { ...changed, post: [340, 12, 1] }, '2026-10-07': { ...changed, post: [120, 4, 1] },
  '2026-10-08': { ...changed, post: [40, 1, 0], letter: [60, 20, 8] }, '2026-10-09': { ...changed, post: [10, 0, 0], letter: [10, 2, 1] },
}
const channels = {
  search: { landings: ['/guides/late-invoices', '/guides/polite-reminder', '/'], referrer: 'https://www.google.com/' },
  direct: { landings: ['/', '/pricing'] },
  referral: { landings: ['/'], referrer: 'https://bookkeepers.example/tools' },
  quarter: { landings: ['/offer/quarter-close'], referrer: 'https://www.google.com/', campaign: 'quarter-close', utm: { source: 'google', medium: 'cpc' } },
  stack: { landings: ['/offer/freelance-stack'], referrer: 'https://toolsforsolo.example/week-41', campaign: 'freelance-stack', utm: { source: 'toolsforsolo', medium: 'sponsor' } },
  post: { landings: ['/blog/why-freelancers-wait'], referrer: 'https://frontpage.example/item' },
  letter: { landings: ['/letters/latest', '/pricing'], campaign: 'monthly-letter', utm: { source: 'newsletter', medium: 'email' } },
}
const inSitemap = ['/', '/pricing', '/features', '/guides/late-invoices', '/guides/polite-reminder', '/blog/why-freelancers-wait', '/letters/latest', '/signup']
const pages = [...inSitemap, '/offer/quarter-close', '/offer/freelance-stack', '/welcome'] // ad pages are unlisted, as is usual
const first = ['Ada', 'Bruno', 'Celia', 'Dario', 'Edie', 'Farid', 'Greta', 'Hugo', 'Imani', 'Jonas', 'Kaia', 'Luca', 'Mina', 'Nils', 'Orla', 'Pavel', 'Quinn', 'Rosa', 'Sami', 'Tess']
const last = ['Abbot', 'Brandt', 'Castell', 'Doyle', 'Eriksen', 'Fontaine', 'Gallo', 'Hyde', 'Iversen', 'Jansen', 'Keller']
const desktop = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15'
const mobile = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'

export const at = local => Date.parse(local + (local.length === 16 ? ':00' : '') + '-04:00')
const minutes = n => Math.round(n * 60_000)
function random(seed) { return () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 } }

/** Everything that will happen, in order: page loads and the company's own list of who signed up. */
export function script() {
  const next = random(20261005), steps = [], customers = []
  let visitor = 0
  const load = (when, who, path, how, extra) => steps.push({ when, who, path, how, ...extra })
  for (const [day, rows] of Object.entries(plan)) {
    for (const [channel, [visits, reached, signed]] of Object.entries(rows)) for (let n = 0; n < visits; n++) {
      const how = channels[channel], who = ++visitor, phone = next() < 0.4
      const open = channel === 'post' && day === '2026-10-06' ? 11 * 60 : channel === 'letter' && visits > 10 ? 9 * 60 : 8 * 60
      let when = at(day + 'T00:00') + minutes(open + next() * (22 * 60 - open)), here = how.landings[Math.floor(next() * how.landings.length)]
      const go = path => { load(when, who, path, entry ? how : null, { phone }); entry = false; when += minutes(0.5 + next() * 3) }
      let entry = true
      go(here)
      if (n < reached) {
        if (n % 2 && here !== '/pricing') go('/pricing')
        go('/signup')
        if (n < signed) {
          go('/welcome')
          customers.push({ name: person(customers.length), at: when, channel })
        }
      } else if (next() < 0.35) go(here === '/features' ? '/pricing' : '/features')
    }
    // Two people nobody can count: their browsers ask not to be tracked. They are still customers.
    if (day === '2026-10-06' || day === '2026-10-08') customers.push({ name: person(customers.length), at: at(day + 'T16:00'), channel: day === '2026-10-06' ? 'search' : 'letter', private: true })
    // Staff who opted out, one who did not, and machines.
    for (let n = 0; n < 9; n++) load(at(day + 'T09:30') + minutes(n * 40), 'staff', '/', null, { ignored: true })
    load(at(day + 'T12:15'), 'tobias-phone', '/', null, { phone: true })
    load(at(day + 'T12:16'), 'tobias-phone', '/pricing', null, { phone: true })
    for (let n = 0; n < (day === '2026-10-07' ? 60 : 15); n++) load(at(day + 'T03:00') + minutes(n), 'bot', pages[n % pages.length], null, { bot: true })
    for (let n = 0; n < 6; n++) load(at(day + 'T04:30') + minutes(n), 'scraper', pages[n], null, { hosted: true })
  }
  load(at('2026-10-05T10:20'), 'ines-test', '/signup', null)
  load(at('2026-10-05T10:21'), 'ines-test', '/welcome', null)
  return { steps: steps.sort((a, b) => a.when - b.when), customers: customers.sort((a, b) => a.at - b.at) }
}
function person(n) { return `${first[n % first.length]} ${last[n % last.length]}` }

/** Quillbrook's website and visitors, against a running Vane. The owner added the site on Sunday 27 September. */
export async function quillbrook(a) {
  const { steps, customers } = script(), { origin } = company
  await a.clock(at('2026-09-27T12:00'))
  const siteId = await a.addSite({ name: company.name, origin, paths: [], goals: { signup: '/welcome' }, timeZone: company.timeZone })
  let now = at('2026-09-27T12:00'), fixed = Infinity
  const tagged = path => !(path === company.brokenPage && now >= at(company.tagDropped) && now < fixed)
  a.fixtureSites[origin] = request => {
    const { pathname } = new URL(request.url)
    if (pathname === '/robots.txt') return new Response(`User-agent: *\nSitemap: ${origin}/sitemap.xml\n`)
    if (pathname === '/sitemap.xml') return new Response(`<urlset>${inSitemap.map(p => `<url><loc>${origin}${p}</loc></url>`).join('')}</urlset>`)
    if (!pages.includes(pathname)) return new Response('Not found', { status: 404 })
    return new Response(`<!doctype html><title>Quillbrook</title><h1>${pathname}</h1>${tagged(pathname) ? `<script defer src="${a.origin}/vane.js" data-site="${siteId}"></script>` : ''}`, { headers: { 'content-type': 'text/html' } })
  }
  const address = who => typeof who === 'number' ? `100.64.${who >> 8}.${who & 255}` : `198.51.100.${{ staff: 1, 'tobias-phone': 2, 'ines-test': 3, bot: 4, scraper: 5 }[who]}`
  async function visit({ who, path, how, phone, ignored, bot, hosted }) {
    if (!tagged(path)) return // no tag, no request: Vane is told nothing
    const headers = { origin, 'cf-connecting-ip': address(who), 'user-agent': bot ? 'Mozilla/5.0 (compatible; HeadlessChrome/140.0)' : phone ? mobile : desktop }
    if (ignored) return a.request('/api/vane/ignored/' + siteId, { method: 'POST', headers })
    const response = await a.request('/api/vane/collect', { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, ...hosted ? { cf: { asn: 24940 } } : {},
      body: JSON.stringify({ siteId, id: crypto.randomUUID(), path, consent: 'not-required', source: 'direct', campaign: how?.campaign ?? 'none', width: phone ? 390 : 1440,
        ...how?.referrer ? { referrer: how.referrer } : {}, ...how?.utm ? { utm: how.utm } : {} }) })
    if (response.status !== (bot || hosted ? 403 : 202)) throw new Error(`${path}: HTTP ${response.status} ${await response.text()}`)
  }
  let next = 0
  return {
    siteId, customers,
    /** Plays the visits up to a local New York time and leaves Vane's clock there. */
    async until(local) {
      const end = at(local)
      for (; next < steps.length && steps[next].when < end; next++) {
        const step = steps[next]
        if (step.when > now + 20_000 || step.when < now) { now = step.when; await a.clock(now) }
        await visit(step)
      }
      now = end
      await a.clock(now)
    },
    /** Ines puts the tag back. Only a person at the company can publish the website. */
    restoreTag() { fixed = now },
  }
}
