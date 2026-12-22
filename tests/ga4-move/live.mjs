import { company, random } from './company.mjs'

// Two weeks of visitors that both products see at once, from the morning the Vane tag went live in Tag Manager.
// Lisbon is on UTC in November. Google's property still cuts its days at midnight in Los Angeles, eight hours later.
export const at = local => Date.parse(local + ':00Z')
const HOUR = 3600000, googleDayOf = when => new Date(when - 8 * HOUR).toISOString().slice(0, 10), lisbonDay = when => new Date(when).toISOString().slice(0, 10)
const minutes = n => Math.round(n * 60000)
const desktop = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15'
const mobile = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
const ways = [
  { name: 'Organic Search', share: 0.44, referrer: 'https://www.google.com/' }, { name: 'Direct', share: 0.22 },
  { name: 'Paid Search', share: 0.15, referrer: 'https://www.google.com/', utm: { source: 'google', medium: 'cpc' }, campaign: 'brand' },
  { name: 'Organic Social', share: 0.1, referrer: 'https://www.instagram.com/' }, { name: 'Referral', share: 0.09, referrer: 'https://algarve-guide.example/' }]
const paid = { purchase: 65, gift_card_purchase: 60 }
const doneOn = { purchase: '/thank-you', gift_card_purchase: '/gift-cards/thank-you', generate_lead: '/groups', newsletter_signup: '/', phone_click: '/contact' }

export function visits(from = '2026-11-02', to = '2026-11-14') {
  const next = random(20261102), out = []
  let who = 0
  for (let day = Date.parse(from); day < Date.parse(to); day += 24 * HOUR) {
    const date = lisbonDay(day), weekend = [0, 6].includes(new Date(day).getUTCDay()), count = Math.round((weekend ? 82 : 66) * (0.9 + next() * 0.2))
    const add = (way, hour) => {
      const event = Object.entries({ purchase: 0.03, gift_card_purchase: date >= '2026-11-11' ? 0.03 : 0.004, generate_lead: 0.01, newsletter_signup: 0.012, phone_click: 0.02 }).find(([, rate]) => next() < rate)?.[0]
      const pages = ['/', '/tours/grutas', '/tours/ponta-da-piedade', '/shop'].slice(0, 1 + Math.floor(next() * 3.4))
      if (event && !pages.includes(doneOn[event])) pages.push(doneOn[event])
      out.push({ when: day + hour * HOUR + minutes(next() * 59), who: ++who, way, pages, event, phone: next() < 0.6, declined: next() < 0.14, gap: 1 + next() * 3 })
    }
    for (let n = 0; n < count; n++) {
      let pick = next(), way = ways[0]
      for (const w of ways) { if (pick < w.share) { way = w; break } pick -= w.share }
      // Tour guests plan at night: a good part of the day falls before eight in the morning in Lisbon.
      add(way, next() < 0.14 ? Math.floor(next() * 7) : 8 + Math.floor(next() * 15))
    }
    // The gift-card letter: Duarte tagged one half one way, Farol Digital tagged the other half another.
    if (date === '2026-11-11') for (let n = 0; n < 36; n++) add({ name: 'Email', utm: { source: 'newsletter', medium: 'email' }, campaign: n % 3 ? 'gift_cards_nov' : 'Gift-Cards-Nov' }, 10 + Math.floor(next() * 6))
  }
  // The Vane tag was published at half past eight on the first morning.
  return out.filter(v => v.when >= at('2026-11-02T08:30')).sort((a, b) => a.when - b.when)
}

/** The same visits as Google counted them: its own day, nobody who declined, a session where Vane has a visit. */
export function googleLive(all) {
  const seen = all.filter(v => !v.declined)
  return day => {
    const loads = seen.flatMap(v => v.pages.map((_, i) => v.when + minutes(i * v.gap))).filter(when => googleDayOf(when) === day).length
    const own = seen.filter(v => googleDayOf(v.when) === day), events = {}
    for (const v of own) if (v.event) events[v.event] = (events[v.event] ?? 0) + 1
    return { sessions: own.length, totalUsers: own.length, activeUsers: Math.round(own.length * 0.97), views: loads, events, keyEvents: Object.values(events).reduce((a, b) => a + b, 0), revenue: Object.entries(paid).reduce((n, [event, amount]) => n + (events[event] ?? 0) * amount, 0) }
  }
}

/** Marola's website and its visitors against a running Vane. */
export function website(a, siteId, all) {
  const { origin } = company
  a.fixtureSites[origin] = request => {
    const { pathname } = new URL(request.url)
    if (pathname === '/robots.txt' || pathname === '/sitemap.xml') return new Response('Not found', { status: 404 })
    return new Response(`<!doctype html><title>Marola</title><h1>${pathname}</h1><script defer src="${a.origin}/vane.js" data-site="${siteId}"></script>`, { headers: { 'content-type': 'text/html' } })
  }
  let next = 0
  const send = async (path, body, v) => {
    const response = await a.request(path, { method: 'POST', headers: { origin, 'content-type': 'application/json', 'cf-connecting-ip': `100.64.${v.who >> 8}.${v.who & 255}`, 'user-agent': v.phone ? mobile : desktop }, body: JSON.stringify({ siteId, consent: 'not-required', ...body }) })
    if (response.status !== 202) throw new Error(`${path}: HTTP ${response.status} ${await response.text()}`)
  }
  return {
    async until(local) {
      const end = at(local)
      for (; next < all.length && all[next].when < end; next++) {
        const v = all[next]
        let page
        for (const [i, path] of v.pages.entries()) {
          await a.clock(v.when + minutes(i * v.gap)); page = crypto.randomUUID()
          await send('/api/vane/collect', { id: page, path, source: 'direct', campaign: i ? 'none' : v.way.campaign ?? 'none', width: v.phone ? 390 : 1440, ...(!i && v.way.referrer ? { referrer: v.way.referrer } : {}), ...(!i && v.way.utm ? { utm: v.way.utm } : {}) }, v)
        }
        // A Vane event tag in Tag Manager waits for consent, as Google's does. Page loads are counted without cookies.
        if (v.event && !v.declined) await send('/api/vane/custom', { id: crypto.randomUUID(), page, name: v.event, ...(paid[v.event] ? { revenue: { amount: paid[v.event], currency: company.currency } } : {}) }, v)
      }
      await a.clock(end)
    },
  }
}
