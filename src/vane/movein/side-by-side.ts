import { consentChangeText, consentPeriod } from '../consent-change'
import { rows, type Env, type Site } from '../core'
import { createInsightsService } from '../reports'
import { goalSettings } from '../goal-settings'
import { excludedLoads, refusedEvents } from '../agent-door/stats-status'
import { clock } from '../clock'
import { localMidnight } from '../periods'
import { localDay } from '../visitors'
import { unmeasured } from '../tracking-outages'
import { daysBetween } from './imported-totals'
import { MoveinError } from './types'
import { oneCopy } from './overlap'
import { amountSql, MICROS } from '../revenue'

interface Source { key: string; totals: string; events: string; event: string; money: string[]; paid: string; measures: ['visits' | 'pageviews' | 'visitors', string][]; zone: string; excluded: string; ownVisits: string; consent: [string, string]; definition: string; revenue: string }
const SOURCES: Record<string, Source> = {
  ga4: { key: 'google', totals: 'GA4.totals', events: 'GA4.eventName', event: 'eventName', money: ['totalRevenue', 'purchaseRevenue', 'grossPurchaseRevenue'], paid: 'eventName', measures: [['visits', 'sessions'], ['pageviews', 'screenPageViews'], ['visitors', 'totalUsers'], ['visitors', 'activeUsers']],
    zone: 'The export did not carry its time zone. Check Admin > Property details.', excluded: 'Google may have counted some of these. Its own bot filter does not say how many it removed.',
    ownVisits: 'Look under Admin > Data streams > Configure tag settings > Define internal traffic, and under Data filters',
    consent: ['Vane counts nobody before consent on this site. Google can add modelled figures for people who declined.', 'Vane counts cookie-free visits here without asking. A Google tag held back by a consent banner never sees people who decline. The consent manager knows that share. Vane does not. Vane event tags in Tag Manager also wait for consent, so goals sent that way miss the same people.'],
    definition: 'A Vane visit ends at local midnight and after its inactivity limit. A Google session runs on past midnight. Google total users share an ID across days. Vane visitors without consent are counted per day.',
    revenue: 'Google turns every amount into the property\'s currency and takes refunds off, except in grossPurchaseRevenue.' },
  plausible: { key: 'plausible', totals: 'Plausible.visitors', events: 'Plausible.events', event: 'name', money: ['total_revenue'], paid: 'goal', measures: [['visits', 'visits'], ['pageviews', 'pageviews'], ['visitors', 'visitors']],
    zone: 'A Plausible export does not carry its time zone. Check the time zone in Plausible under Site settings.', excluded: 'Plausible may have counted some of these. Its export does not say what it removed.',
    ownVisits: 'Look under Site settings > Shields > IP addresses',
    consent: ['Vane counts nobody before consent on this site. Plausible counts without asking unless the site holds its script back.', 'Both count without cookies here, unless the site holds one of the scripts back.'],
    definition: 'A Vane visit ends at local midnight and after its inactivity limit. Each script loads and is blocked on its own.',
    revenue: 'Plausible turns every amount into the goal\'s currency. It has money per goal and no total, and two goals of one event hold the same money twice, so do not add them up.' },
}
interface Held { day: string; report: string; dimensions: Record<string, string>; metrics: Record<string, number> }
interface Paid { day: string; event: string; currency: string; amount: number }

/** Plausible's names for what Vane counts as automatic events. */
const AUTOMATIC: Record<string, string> = { 'Outbound Link: Click': 'outbound', 'File Download': 'download', 'Form: Submission': 'form', '404': '404' }

/** Money of both products, each currency by itself and as it was sent. A side that holds no amount is null: nobody can tell that from a missing file or tag. */
async function revenueBeside(env: Env, siteId: string, { key, totals, money, paid, revenue }: Source, held: Held[], both: string[], counting: boolean) {
  const own = await rows<Paid>(env, `SELECT day,name AS event,currency,SUM(${amountSql('revenue_micros')})/${MICROS} AS amount FROM vane_custom_events WHERE site_id=? AND day IN (SELECT value FROM json_each(?)) AND revenue_micros IS NOT NULL GROUP BY 1,2,3 ORDER BY 1,2,3`, siteId, JSON.stringify(both))
  const sum = (list: Paid[]) => list.length ? Math.round(list.reduce((n, r) => n + r.amount, 0) * 1e6) / 1e6 : null
  const amounts = (of: (r: Held) => boolean) => {
    const found = held.filter(r => of(r) && both.includes(r.day) && r.dimensions.currency), measure = money.find(m => found.some(r => r.metrics[m] !== undefined))
    return { measure, list: found.filter(r => measure && r.metrics[measure] !== undefined).map((r): Paid => ({ day: r.day, event: r.dimensions[paid] ?? '', currency: r.dimensions.currency!, amount: r.metrics[measure!]! })) }
  }
  const whole = amounts(r => r.report === totals)
  const byCurrency = [...new Set([...whole.list, ...own].map(r => r.currency))].sort().flatMap(currency => {
    const theirs = whole.list.filter(r => r.currency === currency), on = theirs.length ? both.filter(day => theirs.some(r => r.day === day)) : both, mine = own.filter(r => r.currency === currency)
    // Nothing in this currency is a real zero only where Vane counts money and holds none in another currency.
    const vane = mine.length ? sum(mine.filter(r => on.includes(r.day))) ?? 0 : own.length || !counting ? null : 0, old = sum(theirs), known = vane !== null && old !== null
    return vane === null && !old ? [] : [{ currency, ...(on.length < both.length ? { days_compared: on.length } : {}), [key]: theirs.length ? whole.measure : null, vane_total: vane, [`${key}_total`]: old, difference: known ? Math.round((vane - old) * 1e6) / 1e6 : null, percent: known && old > 0 ? Math.round((vane - old) / old * 1000) / 10 : null }]
  })
  // Several reports can hold the same sales, by goal and again by campaign. The one with the most days speaks alone.
  const spread = (list: Paid[]) => new Set(list.map(r => r.day)).size, reports = new Set(held.filter(r => r.dimensions[paid] !== undefined).map(r => r.report))
  const sold = [...reports].map(report => amounts(r => r.report === report).list).sort((a, b) => spread(b) - spread(a))[0] ?? [], days = sold.length ? both.filter(day => day >= sold[0]!.day && day <= sold.at(-1)!.day) : both, sent = own.filter(r => days.includes(r.day))
  const nameOf = (r: Paid) => JSON.stringify([r.event.toLowerCase(), r.currency]), names = new Map([...sent, ...sold].map(r => [nameOf(r), r]))
  const events = [...names].map(([name, { event, currency }]) => ({ event, currency, vane: sum(sent.filter(r => nameOf(r) === name)), [key]: sum(sold.filter(r => nameOf(r) === name)) })).filter(r => r.vane || r[key])
  return byCurrency.length || events.length ? { revenue: { totals: byCurrency, events, ...(days.length < both.length ? { events_compared: { from_day: days[0], to_day: days.at(-1), detail: 'The other product has no sale before or after these days, or its file leaves those days out. What Vane counted there is in totals and not in events.' } } : {}),
    detail: `${revenue} Vane shows each amount as the site sent it and never converts or adds up currencies here. null means that this side holds no amount in that currency, which is not zero.` } } : {}
}

/** The old product against Vane on days both collected, with each cause Vane can measure. The rest is named as unexplained, never assigned. */
export async function sideBySide(env: Env, value: Site, from: string, to: string) {
  const zone = value.config.timeZone ?? 'UTC'
  const [first, second] = await rows<{ provider: string }>(env, `SELECT DISTINCT provider FROM vane_import_reports WHERE site_id=? AND report IN (${Object.values(SOURCES).map(s => `'${s.totals}'`).join(',')}) AND day>=? AND day<? ORDER BY provider`, value.id, from, to)
  const source = SOURCES[first?.provider ?? 'ga4']!, { key } = source
  const heldFrom = async (provider: string, { totals, events }: Source) => oneCopy((await rows<{ day: string; report: string; dimensions_json: string; metrics_json: string }>(env,
    "SELECT day,report,dimensions_json,metrics_json FROM vane_import_reports WHERE site_id=? AND provider=? AND (report IN (?,?) OR json_extract(dimensions_json,'$.goal') IS NOT NULL) AND day>=? AND day<? ORDER BY day", value.id, provider, totals, events, from, to))
    .map(r => ({ ...r, dimensions: JSON.parse(r.dimensions_json) as Record<string, string> }))).map(r => ({ ...r, metrics: JSON.parse(r.metrics_json) as Record<string, number> }))
  const held = await heldFrom(first?.provider ?? 'ga4', source)
  const properties = [...new Set(held.map(r => r.dimensions.sourceProperty))]
  if (properties.length > 1) throw new MoveinError('TWO_SOURCE_PROPERTIES', 409, `These days hold ${properties.length} Google Analytics properties (${properties.join(', ')}), so there is no one count to compare. Read each with vane.history.read and its report.`)
  const totals = held.filter(r => r.report === source.totals)
  const collected = new Set((await rows<{ day: string }>(env, 'SELECT DISTINCT day FROM vane_analytics_cells WHERE site_id=? AND day>=? AND day<? AND n>0', value.id, from, to)).map(r => r.day))
  // What Vane counted on a day with a recorded tracking outage is unknown, so that day is shown and never compared.
  const next = (day: string) => new Date(Date.parse(day) + 86400000).toISOString().slice(0, 10)
  const gap = await unmeasured(env, value.id, localMidnight(from, zone), localMidnight(to, zone)), missed = (day: string) => gap(localMidnight(day, zone), localMidnight(next(day), zone))
  const unknown = totals.map(r => r.day).filter(missed)
  const both = totals.map(r => r.day).filter(day => collected.has(day) && !missed(day))
  const missing: Record<string, number> = { [`days_only_in_${key}`]: totals.length - both.length - unknown.length, days_only_in_vane: [...collected].filter(day => !totals.some(r => r.day === day)).length, ...(unknown.length ? { days_in_tracking_outage: unknown.length } : {}) }
  // One old product at a time. Of the other its money stands apart, and its visits are named, never dropped without a word.
  const provider = first ? first.provider === 'ga4' ? 'plausible' : 'ga4' : '', beside = SOURCES[provider], theirs = beside ? await heldFrom(provider, beside) : []
  const product = provider === 'plausible' ? 'Plausible' : 'Google Analytics', dated = theirs.filter(r => r.report === beside?.totals).map(r => r.day), whole = dated.length ? dated : theirs.map(r => r.day)
  const daysBeside = [...new Set(whole)].filter(day => collected.has(day) && !missed(day))
  const money = daysBeside.length && new Set(theirs.map(r => r.dimensions.sourceProperty)).size === 1 ? (await revenueBeside(env, value.id, beside!, theirs, daysBeside, true)).revenue : undefined
  const other = { ...(second ? { not_compared: `These days also hold daily totals from ${product}. ${money ? 'Their money is under other_product, their visits' : 'They'} are in no figure here. Read them with report ${beside!.totals}.` } : {}),
    ...(money ? { other_product: { product, from_day: daysBeside[0], to_day: daysBeside.at(-1), days_compared: daysBeside.length, revenue: money } } : {}) }
  const outage = { cause: 'tracking_outage', days: unknown, detail: 'The owner recorded a tracking outage on these days. What Vane missed is unknown, so they are in no total and no goal here. Read them in the old product.' }
  if (!both.length) return { status: 'no_common_days' as const, ...(first ? {} : { detail: 'No Google Analytics or Plausible daily totals are held for these days. Import them for the days both products ran, without cutover.' }), days_in_window: daysBetween(from, to), ...missing, ...other, ...(unknown.length ? { causes: [outage] } : {}) }
  const report = await createInsightsService(env, value, clock(), { from, to, interval: 'day', imported: 'off' }).list() as any
  const vane = new Map<string, any>(report.series.map((b: any) => [b.key, b]))
  const days = totals.filter(r => both.includes(r.day) || unknown.includes(r.day)).map(({ day, metrics }) => {
    const own = unknown.includes(day) ? undefined : vane.get(day)
    return { day, vane: { visits: own?.visits ?? null, pageviews: own?.pageviews ?? null, visitors: own?.visitors ?? null }, [key]: metrics, metrics }
  })
  const measures = source.measures.flatMap(([ours, theirs]) => {
    // A measure the export left blank on some days is compared only over the days that hold it.
    const on = days.filter(d => d.metrics[theirs] !== undefined && !unknown.includes(d.day))
    if (!on.length) return []
    const google = on.reduce((n, d) => n + d.metrics[theirs]!, 0), mine = on.reduce((n, d) => n + Number(d.vane[ours] ?? 0), 0)
    return [{ ...(on.length < both.length ? { days_compared: on.length } : {}), vane: ours === 'visitors' ? 'sum_of_daily_visitors' : ours, [key]: ours === 'visitors' ? `sum_of_daily_${theirs}` : theirs, vane_total: mine, [`${key}_total`]: google, difference: mine - google, percent: google ? Math.round((mine - google) / google * 1000) / 10 : null }]
  })
  const zones = [...new Set(totals.map(r => r.dimensions.sourceTimeZone).filter(z => z !== undefined))]
  const causes: Record<string, unknown>[] = unknown.length ? [outage] : []
  if (zones.length === 1 && zones[0] !== zone) {
    // The same page loads, counted again on Google's days.
    const [recount] = await rows<{ n: number }>(env, `SELECT COUNT(*) AS n FROM vane_events WHERE site_id=? AND kind='pageview' AND (${both.map(() => '(at>=? AND at<?)').join(' OR ')})`, value.id,
      ...both.slice(0, 31).flatMap(day => [localMidnight(day, zones[0]!), localMidnight(next(day), zones[0]!)]))
    const mine = days.reduce((n, d) => n + Number(d.vane.pageviews ?? 0), 0)
    causes.push({ cause: 'time_zone', [key]: zones[0], vane: zone, [`vane_pageviews_on_${key}_days`]: Number(recount!.n), moved_pageviews: Number(recount!.n) - mine })
  } else if (!zones.length) causes.push({ cause: 'time_zone', [key]: null, vane: zone, detail: source.zone })
  const excluded = await excludedLoads(env, value.id, from, to)
  if (excluded.length) causes.push({ cause: 'loads_vane_left_out', excluded, detail: source.excluded })
  // Nothing in either product counts what a filter of the old one took out, and nobody remembers who set it.
  if (!value.config.excludeIps?.length) causes.push({ cause: 'no_excluded_address', detail: `Vane leaves out no address on this site. The other product may leave out the company's own, such as an office, and its export does not say so. ${source.ownVisits} there. If it does, those visits, goals and money are in Vane's figures alone, mostly without a source. The owner can enter the same addresses in Vane under Settings > Excluded IP addresses. Ask first what is done there: orders or bookings that staff type in for customers are real, and Vane then stops counting them too.` })
  const refused = await refusedEvents(env, value.id, from, to)
  if (refused) causes.push({ cause: 'events_vane_refused', ...refused })
  // A tag that went missing from one hostname leaves the day itself counted by the others.
  // Two weeks before the window show a hostname that was silent all through it.
  const hostnames = (await rows<{ hostname: string; days: string }>(env, "SELECT hostname,json_group_array(DISTINCT day) AS days FROM vane_events WHERE site_id=? AND kind='pageview' AND hostname IS NOT NULL AND day>=? AND day<? GROUP BY hostname ORDER BY hostname", value.id, new Date(Date.parse(from) - 14 * 86400000).toISOString().slice(0, 10), to))
    .map(r => { const seen = JSON.parse(r.days) as string[]; return { hostname: r.hostname, days: both.filter(day => !seen.includes(day)), other_days_with_page_loads: both.filter(day => seen.includes(day)).length } }).filter(r => r.days.length)
  if (hostnames.length) causes.push({ cause: 'hostname_without_page_loads', hostnames, detail: 'Vane got no page load from these hostnames on these days, though it did on others in this window or the two weeks before. Check whether the tag was missing. The first and last day of a gap are often half counted: compare them with the days around them.' })
  const asked = await consentPeriod(env, value, from, to), changed = asked.changes.at(-1)
  causes.push({ cause: 'consent', ...(changed ? { changed_on: asked.changes.map(c => c.day) } : {}), detail: `${changed ? `${consentChangeText(asked).join(' ')} Read the days before and after it apart. ` : ''}${source.consent[(changed?.consent ?? asked.rules[0]) === 'required' ? 0 : 1]}` })
  if (value.config.sampleRate < 100) causes.push({ cause: 'sampling', vane_sample_rate: value.config.sampleRate })
  causes.push({ cause: 'definition', detail: source.definition })
  // Goals follow the same event name in both, over the days both can speak for.
  const eventRows = held.filter(r => r.report === source.events), lastEvent = eventRows.at(-1)?.day ?? '', eventDays = both.filter(day => day >= (eventRows[0]?.day ?? '') && day <= lastEvent)
  const goalOf = new Map<string, { goal: string; path?: string; props?: Record<string, string> }[]>()
  for (const [goal, { event, path, props }] of Object.entries(value.config.customGoals ?? {})) goalOf.set(String(event).toLowerCase(), [...goalOf.get(String(event).toLowerCase()) ?? [], { goal, ...(path ? { path } : {}), ...(props && Object.keys(props).length ? { props } : {}) }])
  const countedOn = new Map((await rows<{ kind: string; day: string; n: number }>(env, 'SELECT kind,day,COUNT(*) AS n FROM vane_events WHERE site_id=? AND day IN (SELECT value FROM json_each(?)) AND kind IN (SELECT value FROM json_each(?)) GROUP BY kind,day',
    value.id, JSON.stringify(eventDays), JSON.stringify([...goalOf.values()].flat().map(g => g.goal)))).map(r => [`${r.day} ${r.kind}`, Number(r.n)]))
  const counted = (goal: string) => eventDays.reduce((n, day) => n + (countedOn.get(`${day} ${goal}`) ?? 0), 0)
  const events = new Map<string, number>(), eventsOn = new Map<string, number>(), keyEvents = new Set<string>()
  for (const r of eventRows) if (eventDays.includes(r.day)) {
    const event = r.dimensions[source.event]!, n = r.metrics.keyEvents ?? r.metrics.eventCount ?? r.metrics.events ?? 0, on = `${r.day} ${event}`
    events.set(event, (events.get(event) ?? 0) + n)
    eventsOn.set(on, (eventsOn.get(on) ?? 0) + n)
    // Only the key event column says that Google treats an event as one.
    if (r.metrics.keyEvents) keyEvents.add(r.dimensions[source.event]!)
  }
  // Google writes no row for a day without the event, and a missing file looks the same.
  const without = eventDays.filter(day => !eventRows.some(r => r.day === day)).length
  const since = new Map((await goalSettings(env, value)).goals.map(g => [g.goal, g.since])), opened = new Date(localMidnight(from, zone)).toISOString()
  // Several goals can count one event. The old product's count is of the whole event, so a goal that counts part of it says which part.
  // A goal with revenue counts the sales in its own currency. The others arrived too, and the old product counts them all.
  const sales = events.size ? await rows<{ name: string; currency: string | null; n: number }>(env, 'SELECT name,currency,COUNT(*) AS n FROM vane_custom_events WHERE site_id=? AND day IN (SELECT value FROM json_each(?)) GROUP BY name,currency', value.id, JSON.stringify(eventDays)) : []
  const notIn = (goal: string) => { const rule = value.config.customGoals?.[goal]; return rule?.revenue ? sales.filter(r => r.name === rule.event && r.currency !== rule.currency).reduce((n, r) => n + Number(r.n), 0) : 0 }
  // Equal totals can hide that each product missed another day. A tag that was lost for an hour shows only here. Up to the
  // day a goal was added, goal_counts_since says why Vane has fewer.
  const fullFrom = (goal: string) => since.get(goal) && since.get(goal)! > opened ? next(localDay(Date.parse(since.get(goal)!), zone)) : from
  const lowerOn = (goal: string, event: string) => eventDays.filter(day => day >= fullFrom(goal)).map(day => ({ day, vane: countedOn.get(`${day} ${goal}`) ?? 0, [key]: eventsOn.get(`${day} ${event}`) ?? 0 })).filter(d => Number(d.vane) < Number(d[key]))
  const goals = [...events].flatMap(([event, google]) => (goalOf.get(event.toLowerCase()) ?? []).map(({ goal, ...part }) =>
    ({ goal, event, vane: counted(goal), ...(notIn(goal) ? { vane_events_without_an_amount_in_its_currency: notIn(goal) } : {}),...(Object.keys(part).length ? { vane_counts_only: part, [key]: null, [`${key}_whole_event`]: google } : { [key]: google, ...(lowerOn(goal, event).length ? { vane_lower_on: lowerOn(goal, event) } : {}) }), ...(since.get(goal) && since.get(goal)! > opened ? { goal_counts_since: since.get(goal) } : {}) })))
  // Plausible names these like goals. Vane keeps them apart, and one its settings do not collect is unknown, not zero.
  const automatic = [...events].filter(([event]) => key === 'plausible' && AUTOMATIC[event] && !goalOf.has(event.toLowerCase()))
  const loads = new Map(automatic.length ? (await rows<{ kind: string; n: number }>(env, 'SELECT kind,COUNT(*) AS n FROM vane_auto_events WHERE site_id=? AND day IN (SELECT value FROM json_each(?)) GROUP BY kind', value.id, JSON.stringify(eventDays))).map(r => [r.kind, Number(r.n)]) : [])
  const collects = (kind: string) => value.config.autoEvents?.includes(kind) || value.config.incumbentCompatibility === true && kind !== '404'
  const automatic_events = automatic.map(([event, theirs]) => ({ event, vane: loads.get(AUTOMATIC[event]!) ?? (collects(AUTOMATIC[event]!) ? 0 : null), [key]: theirs })).sort((a, b) => a.event < b.event ? -1 : 1)
  return { status: missing[`days_only_in_${key}`] || missing.days_only_in_vane || unknown.length ? 'partial' as const : 'complete' as const, common_days: both.length, days_in_window: daysBetween(from, to), ...missing, ...other,
    measures, ...await revenueBeside(env, value.id, source, held, both, !report.notMeasured.revenue), days: days.map(({ metrics, ...day }) => day), goals,...(eventDays.length && (eventDays.length < both.length || without) ? { goals_compared: { from_day: eventDays[0], to_day: eventDays.at(-1), ...(without ? { [`days_without_${key}_event_rows`]: without, detail: 'No event on those days, or days the file left out. Vane counts them in goals.' } : {}) } } : {}), ...(key === 'google' ? { google_key_events_without_a_goal: eventRows.some(r => r.metrics.keyEvents !== undefined) ? [...keyEvents].filter(event => !goalOf.has(event.toLowerCase())) : null } : { ...(automatic.length ? { automatic_events } : {}), events_without_a_goal: [...events.keys()].filter(event => !goalOf.has(event.toLowerCase()) && !AUTOMATIC[event]) }), causes,
    unexplained: 'Whatever the measured causes leave over is unexplained. Blocked scripts, tag order and consent timing leave no count in either tool.' }
}
