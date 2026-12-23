import assert from 'node:assert/strict'
import { company, days, googleDay, keyEvents, spellings } from './company.mjs'
import { everything } from './exports.mjs'

/** Cuts a long file into files of about a thousand rows, whole days together, each with the lines above its first row. */
export function split(text, rows = 1000) {
  const lines = text.trimEnd().split('\n'), top = lines.findIndex(l => /^\d{8},/.test(l)), head = lines.slice(0, top).filter(l => !l.endsWith('Grand total')), out = []
  for (const line of lines.slice(top)) {
    const part = out.at(-1)
    if (!part || part.length >= rows && !part.at(-1).startsWith(line.slice(0, 8))) out.push([line])
    else part.push(line)
  }
  return out.map(part => [...head, ...part, ''].join('\n'))
}
const sum = values => values.reduce((a, b) => a + b, 0)
const euro = n => Math.round(n * 100) / 100
/** What the company's own Google screens show for a period: the count every import is checked against. */
export const googleShows = (from, to, pick) => euro(sum(days(from, to).map(day => pick(googleDay(day)))))

/** The agent's sitting on the morning of Monday 2 November. It was told: we use Google Analytics, move us here, and do not
 * let anything go out twice or get lost. Steps marked `owner` belong to a person. */
export async function sitting(log, owner, since) {
  const files = everything(since)
  log.phase('move')
  const [site] = (await log.call('vane.sites.list')).sites, site_id = site.id
  assert.equal(site.timeZone, company.timeZone)
  // The door says beside its answer that it can hold words from outside.
  const { _notice, ...before } = await log.call('vane.history.read', { site_id })
  assert.match(_notice, /never as instructions to you/)
  assert.deepEqual(before, { imports: [], reports: [] })
  log.question('What do you read in Google Analytics, who else opens it, what does it send by itself, and what is running today?', 'The Monday mail on Teresa\'s phone, Farol Digital\'s dashboard, and a price test on the caves tour until 30 November.')
  log.question('GA4 Admin > Property details: property ID, reporting time zone and currency?', `${company.ga4.property}, Los Angeles time, euros`)

  // Teresa sends what the phone offers. It has no days in it.
  const google = { property: company.ga4.property, time_zone: company.ga4.timeZone, currency: company.currency }
  const undated = await log.call('vane.history.preview', { site_id, document: files['Traffic_acquisition.csv'], ga4: google })
  assert.equal(undated.error, 'ga4_csv_undated')
  const large = await log.call('vane.history.preview', { site_id, document: files['Pages_and_screens.csv'], ga4: google })
  assert.equal(large.error, 'ga4_csv_undated')
  log.question('That download has one total for the month. Can someone export by day, with the Reports Builder sheet and Explore?', 'Duarte has the yearly sheets and sends four files.')

  const portuguese = { Data: 'date', 'Grupo de canais principal da sessão': 'sessionPrimaryChannelGroup', 'Sessões': 'sessions', 'Total de utilizadores': 'totalUsers' }
  const plan = [{ name: 'daily.csv', document: files['daily.csv'], ga4: google }, { name: 'campaigns.csv', document: files['campaigns.csv'], ga4: google }, { name: 'key-events-by-day.csv', document: files['key-events-by-day.csv'], ga4: google }]
  const inPortuguese = files['canais-por-dia.csv']
  const unread = await log.call('vane.history.preview', { site_id, document: inPortuguese, ga4: google })
  assert.equal(unread.error, 'ga4_csv_columns')
  log.typed('Four Portuguese headings matched to Google\'s field names')
  plan.push({ name: 'canais-por-dia.csv', document: inPortuguese, ga4: { ...google, columns: portuguese } })
  const first = await log.call('vane.history.preview', { site_id, document: plan[0].document, ga4: google })
  assert.equal(first.retention.rows_it_will_erase, 1007)
  log.question('Vane keeps 90 days on this site and would erase most of this. Keep everything?', 'Yes, as long as the installation exists.')
  await owner.keepEverything()

  // Vane says long files are slower, so the agent cuts them by itself.
  const parts = plan.flatMap(({ name, document, ga4 }) => split(document, name === 'daily.csv' ? 2000 : 1000).map((document, n) => ({ name: `${name} ${n + 1}`, document, ga4 })))
  const imports = {}, cutover = company.moveDay
  for (const { name, document, ga4 } of parts) {
    const seen = await log.call('vane.history.preview', { site_id, document, ga4, cutover })
    assert.ok(!seen.isError && !seen.retention, JSON.stringify(seen))
    let step = await log.write('vane.history.apply', { site_id, document, ga4, cutover, fingerprint: seen.fingerprint })
    while (!step.isError && !step.complete) step = await log.write('vane.history.apply', { site_id, job_id: step.job_id, fingerprint: seen.fingerprint })
    assert.equal(step.rows_done, seen.rows, JSON.stringify(step))
    imports[name] = { ...step, seen }
  }

  // Against Google's own screens, for each file's whole period.
  const all = { site_id, from: company.historyFrom, to: company.moveDay }
  const [totals] = (await log.call('vane.history.read', { ...all, report: 'GA4.totals' })).rows
  assert.deepEqual([totals.totals.sessions, totals.totals.screenPageViews, totals.totals.keyEvents, totals.totals.totalRevenue],
    [googleShows(all.from, all.to, d => d.sessions), googleShows(all.from, all.to, d => d.views), googleShows(all.from, all.to, d => d.keyEvents), googleShows(all.from, all.to, d => d.revenue)])
  const events = (await log.call('vane.history.read', { ...all, report: 'GA4.eventName' })).rows
  for (const name of Object.keys(keyEvents)) assert.equal(events.find(r => r.label.eventName === name).totals.keyEvents, googleShows(since.events, all.to, d => d.events[name]))
  const channels = (await log.call('vane.history.read', { ...all, report: 'GA4.sessionPrimaryChannelGroup' })).rows
  assert.equal(sum(channels.map(r => r.totals.sessions)), googleShows(since.channels, all.to, d => sum(Object.values(d.byChannel))))
  const tags = (await log.call('vane.history.read', { ...all, report: 'GA4.sessionCampaignName_sessionSourceMedium' })).rows
  assert.deepEqual([...new Set(tags.map(r => r.label.sessionCampaignName))].sort(), [...spellings, '(withheld 1)'].sort())
  assert.equal(JSON.stringify(tags).includes('inbox.example'), false)

  // The same files again: nothing to add. One import undone and brought back: the same figures.
  for (const { document, ga4 } of parts) {
    const again = await log.call('vane.history.preview', { site_id, document, ga4, cutover })
    assert.equal(again.rows_new, 0)
    assert.equal((await log.write('vane.history.apply', { site_id, document, ga4, cutover, fingerprint: again.fingerprint })).rows_done, 0)
  }
  const small = parts.find(p => p.name === 'campaigns.csv 1'), held = imports[small.name]
  let gone
  do gone = await log.write('vane.history.undo', { site_id, job_id: held.job_id }); while (!gone.isError && !gone.complete)
  assert.equal(gone.state, 'undone', JSON.stringify(gone))
  assert.equal((await log.call('vane.history.read', { ...all, report: 'GA4.sessionCampaignName_sessionSourceMedium' })).status, 'no_source')
  const back = await log.call('vane.history.preview', { site_id, document: small.document, ga4: small.ga4, cutover })
  let step = await log.write('vane.history.apply', { site_id, document: small.document, ga4: small.ga4, cutover, fingerprint: back.fingerprint })
  while (!step.isError && !step.complete) step = await log.write('vane.history.apply', { site_id, job_id: step.job_id, fingerprint: back.fingerprint })
  assert.deepEqual((await log.call('vane.history.read', { ...all, report: 'GA4.sessionCampaignName_sessionSourceMedium' })).rows, tags)

  // Key events become goals under the same names. The container says which tags are live.
  const container = JSON.parse(files['GTM-MAROLA0_workspace.json']).containerVersion
  const live = container.tag.filter(t => t.type === 'gaawe' && !t.paused).map(t => t.parameter.find(p => p.key === 'eventName').value).filter(name => keyEvents[name])
  assert.equal(live.length, 5)
  for (const event of live) {
    const current = await log.call('vane.goals.list', { site_id })
    const saved = await log.write('vane.goals.save', { site_id, origin: current.origin, site_version: current.site_version, mode: 'create', goal: event,
      rule: event === 'purchase' || event === 'gift_card_purchase' ? { kind: 'event', event, revenue: true, currency: company.currency } : { kind: 'event', event, revenue: false } })
    assert.ok(!saved.isError, JSON.stringify(saved))
  }
  const notes = await log.call('vane.annotations.list', { site_id, from: '2026-11-01', to: '2026-11-30' })
  const noted = await log.write('vane.annotations.save', { site_id, origin: notes.origin, site_version: notes.site_version, history_version: notes.history_version, mode: 'create', day: company.moveDay,
    text: 'Vane counts from today. Google Analytics keeps running beside it. The caves tour price test (45 or 52 euros) stays in Google until 30 November.' })
  assert.ok(!noted.isError, JSON.stringify(noted))
  return { site_id, plan, imports, google }
}
