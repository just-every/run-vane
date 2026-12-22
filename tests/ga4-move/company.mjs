// Marola, an invented kayak-tour and shop business in Lagos, Portugal, on the day it leaves Google Analytics 4.
// Everybody and every number here is made up. See README.md for the people, their habits and the open work.
export const company = {
  name: 'Marola', origin: 'https://marola.example', timeZone: 'Europe/Lisbon', currency: 'EUR',
  // Whoever opened the property years ago left the reporting time zone on Google's default.
  ga4: { property: 'properties/412908771', timeZone: 'America/Los_Angeles' },
  historyFrom: '2023-11-01', moveDay: '2026-11-02', // Google's last whole day before the move is Sunday 1 November
  people: { owner: 'Teresa Vaz', office: 'Duarte Pinto', web: 'Inês Mourato', agency: 'Farol Digital (Kofi Brandt)' },
}
export const keyEvents = {
  purchase: 'A tour or shop order is paid', generate_lead: 'Group enquiry form sent', newsletter_signup: 'Newsletter form sent',
  phone_click: 'Tap on the phone number', gift_card_purchase: 'Gift card paid', whatsapp_click: 'Tap on WhatsApp. The button left the site in March 2026',
}
export const channels = { 'Organic Search': 0.42, Direct: 0.21, 'Paid Search': 0.15, 'Organic Social': 0.09, Referral: 0.06, Email: 0.05, 'Paid Social': 0.02 }
// One summer sale, tagged by three people in three spellings. One newsletter carried a customer's address in its tag.
export const spellings = ['summer_sale', 'Summer-Sale', 'summersale']
export const personalTag = 'reply-to-guest@inbox.example'

export const shift = (day, by) => new Date(Date.parse(day) + by * 86400000).toISOString().slice(0, 10)
export const days = (from, to) => { const out = []; for (let day = from; day < to; day = shift(day, 1)) out.push(day); return out }
export function random(seed) { return () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 } }
const seedOf = text => [...text].reduce((n, c) => Math.imul(n, 31) + c.charCodeAt(0) | 0, 7)

/** What Google recorded for one day of history. Every file cuts from the same day, so their totals agree. */
export function googleDay(day) {
  const next = random(seedOf(day)), month = Number(day.slice(5, 7)), year = Number(day.slice(0, 4)), weekend = [0, 6].includes(new Date(day).getUTCDay())
  const season = [0.4, 0.45, 0.6, 0.85, 1.1, 1.6, 2.2, 2.4, 1.5, 0.9, 0.5, 0.55][month - 1]
  const sessions = Math.round(95 * season * (1 + (year - 2023) * 0.12) * (weekend ? 1.25 : 1) * (0.85 + next() * 0.3))
  const byChannel = {}
  let left = sessions
  for (const [name, share] of Object.entries(channels)) { const n = name === 'Paid Social' ? left : Math.min(left, Math.round(sessions * share * (0.8 + next() * 0.4))); if (n) byChannel[name] = n; left -= n }
  const few = rate => { let n = 0; for (let i = 0; i < sessions; i++) if (next() < rate) n++; return n }
  const events = { purchase: few(0.021), generate_lead: few(0.006), newsletter_signup: few(0.008), phone_click: few(0.012), gift_card_purchase: month === 12 ? few(0.02) : few(0.001), whatsapp_click: day < '2026-03-09' ? few(0.004) : 0 }
  const revenue = Math.round((events.purchase * (48 + next() * 40) + events.gift_card_purchase * 60) * 100) / 100
  const users = Math.round(sessions * 0.84), campaigns = []
  if (month >= 6 && month <= 8) spellings.forEach((name, i) => { const n = Math.round(sessions * [0.07, 0.03, 0.02][i] * next() * 2); if (n) campaigns.push({ name, medium: i === 2 ? 'newsletter / email' : 'instagram / social', sessions: n, keyEvents: few(0.002) }) })
  if (day === '2025-07-14') campaigns.push({ name: personalTag, medium: 'newsletter / email', sessions: 3, keyEvents: 1 })
  return { day, sessions, totalUsers: users, activeUsers: Math.round(users * 0.96), views: Math.round(sessions * (2.4 + next() * 0.6)), byChannel, events, keyEvents: Object.values(events).reduce((a, b) => a + b, 0), revenue, campaigns }
}
