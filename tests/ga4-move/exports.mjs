import { company, days, googleDay, shift } from './company.mjs'

// The files Marola's people really hand over. Layouts:
//   Reports Builder sheets use Data API field names: https://developers.google.com/analytics/devguides/reporting/data/v1/sheets-addon/usage (2026-12-10)
//   Dates are YYYYMMDD: https://developers.google.com/analytics/devguides/reporting/data/v1/api-schema (2026-12-10)
//   Standard report columns: https://developers.google.com/analytics/devguides/reporting/data/v1/predefined-reports (2026-12-16)
//   Explorations reach back 14 months at most: https://support.google.com/analytics/answer/7667196 (read 2026-12-22)
// Google does not document the comment lines, the blank lines or where a totals row sits. Those are assumed here, and the
// Portuguese headings too. Put a real export in their place when you have one.
const compact = day => day.replaceAll('-', '')
const csv = rows => rows.map(cells => cells.map(c => /[",\n]/.test(String(c)) ? `"${String(c).replaceAll('"', '""')}"` : c).join(',')).join('\n') + '\n'
const banner = (...lines) => ['# ----------------------------------------', ...lines.map(l => `# ${l}`), '# ----------------------------------------', ''].join('\n')
const last = shift(company.moveDay, -1)

/** Three yearly sheets Duarte pasted under one another: a second heading row, and New Year's Day 2025 in twice. */
export function daily(from = company.historyFrom, to = company.moveDay, read = googleDay) {
  const heading = ['date', 'sessions', 'totalUsers', 'activeUsers', 'screenPageViews', 'keyEvents', 'conversions', 'totalRevenue'], rows = [heading]
  for (const day of days(from, to)) {
    const d = read(day), row = [compact(day), d.sessions, d.totalUsers, d.activeUsers, d.views, d.keyEvents, d.keyEvents, d.revenue]
    if (day === '2025-01-01') rows.push(heading, row)
    rows.push(row)
  }
  return csv(rows)
}
/** The last fourteen months by channel, out of Explore, from an account set to Portuguese. */
export function channelsInPortuguese(from = '2025-09-01') {
  const rows = []
  for (const day of days(from, company.moveDay)) for (const [name, sessions] of Object.entries(googleDay(day).byChannel)) rows.push([compact(day), name, sessions, Math.max(1, Math.round(sessions * 0.86))])
  const sum = at => rows.reduce((n, r) => n + r[at], 0)
  return banner('Canais por dia', 'Forma livre 1', `${compact(from)}-${compact(last)}`) + '\n' + csv([['Data', 'Grupo de canais principal da sessão', 'Sessões', 'Total de utilizadores'], ['', '', sum(2), sum(3), 'Grand total'], ...rows])
}
export function campaigns(from = company.historyFrom) {
  const rows = [['date', 'sessionCampaignName', 'sessionSourceMedium', 'sessions', 'keyEvents']]
  for (const day of days(from, company.moveDay)) for (const c of googleDay(day).campaigns) rows.push([compact(day), c.name, c.medium, c.sessions, c.keyEvents])
  return csv(rows)
}
/** Key events by day. A day without one has no row, as Google leaves empty combinations out. */
export function events(from = company.historyFrom, to = company.moveDay, read = googleDay) {
  const rows = [['date', 'eventName', 'eventCount', 'keyEvents']]
  for (const day of days(from, to)) for (const [name, n] of Object.entries(read(day).events)) if (n) rows.push([compact(day), name, n, n])
  return csv(rows)
}
/** Teresa's own download from a phone: October as one total per channel, with no day anywhere. */
export function acquisitionReport() {
  const totals = {}
  for (const day of days('2026-10-01', '2026-11-01')) for (const [name, n] of Object.entries(googleDay(day).byChannel)) totals[name] = (totals[name] ?? 0) + n
  return banner('Traffic acquisition: Session primary channel group (Default Channel Group)', 'Account: Marola', 'Property: Marola - site novo') + '#\n# All Users\n# Start date: 20261001\n# End date: 20261031\n'
    + csv([['Session primary channel group (Default Channel Group)', 'Active users', 'Sessions', 'Engaged sessions', 'Average engagement time per session', 'Engagement rate', 'Event count', 'Key events', 'Total revenue'],
      ...Object.entries(totals).map(([name, n]) => [name, Math.round(n * 0.8), n, Math.round(n * 0.6), 48.2132, 0.6, n * 9, Math.round(n * 0.05), (n * 1.7).toFixed(2)])])
}
/** Every page address Google ever saw, 60,000 of them, mostly the same few with a tracking query. No day here either. */
export function pagesReport() {
  const rows = [['Page path and screen class', 'Views', 'Active users', 'Event count', 'Key events', 'Total revenue']]
  for (let n = 0; n < 60000; n++) rows.push([`/tours/${n % 40}?fbclid=IwAR${(n * 7919).toString(36)}`, 1 + 60000 % (n + 1) % 9, 1, 4, 0, 0])
  return banner('Pages and screens: Page path and screen class', 'Account: Marola', 'Property: Marola - site novo') + '#\n# All Users\n# Start date: 20231101\n# End date: 20261101\n' + csv(rows)
}
const trigger = (triggerId, name, event) => ({ triggerId, name, type: 'CUSTOM_EVENT', customEventFilter: [{ type: 'EQUALS', parameter: [{ type: 'TEMPLATE', key: 'arg0', value: '{{_event}}' }, { type: 'TEMPLATE', key: 'arg1', value: event }] }] })
const tag = (tagId, name, eventName, fires, extra = {}) => ({ tagId, name, type: 'gaawe', parameter: [{ type: 'TEMPLATE', key: 'eventName', value: eventName }], firingTriggerId: [fires], tagFiringOption: 'ONCE_PER_EVENT', ...extra })
/** Admin > Export Container. Event tags as in https://support.google.com/tagmanager/answer/6106997 (read 2026-12-22). */
export const container = () => JSON.stringify({ exportFormatVersion: 2, exportTime: '2026-11-02 08:40:11', containerVersion: { container: { publicId: 'GTM-MAROLA0', usageContext: ['WEB'] },
  tag: [{ tagId: '3', name: 'Google tag', type: 'googtag', parameter: [{ type: 'TEMPLATE', key: 'tagId', value: 'G-MAROLA0000' }], firingTriggerId: ['2147479573'] },
    tag('11', 'GA4 - purchase', 'purchase', '21'), tag('12', 'GA4 - group enquiry', 'generate_lead', '22'), tag('13', 'GA4 - newsletter', 'newsletter_signup', '23'), tag('14', 'GA4 - phone', 'phone_click', '24'),
    tag('15', 'GA4 - gift card', 'gift_card_purchase', '25'), tag('16', 'GA4 - whatsapp OLD do not delete', 'whatsapp_click', '26', { paused: true }), tag('17', 'GA4 - price test', 'experience_impression', '27')],
  trigger: [trigger('21', 'dl purchase', 'purchase'), trigger('22', 'dl enquiry', 'group_enquiry_sent'), trigger('23', 'dl newsletter', 'newsletter_ok'), trigger('24', 'dl phone', 'phone_tap'), trigger('25', 'dl gift card', 'gift_card_paid'), trigger('26', 'dl whatsapp', 'whatsapp_tap'), trigger('27', 'dl price test', 'price_test_seen')] } }, null, 1)

/** All seven files. `since` cuts the three breakdowns shorter; the daily totals always hold the three years. */
export const everything = (since = {}) => ({ 'daily.csv': daily(), 'canais-por-dia.csv': channelsInPortuguese(since.channels), 'campaigns.csv': campaigns(since.campaigns), 'key-events-by-day.csv': events(since.events),
  'Traffic_acquisition.csv': acquisitionReport(), 'Pages_and_screens.csv': pagesReport(), 'GTM-MAROLA0_workspace.json': container() })
