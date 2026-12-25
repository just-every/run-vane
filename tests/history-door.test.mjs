import test from 'node:test'
import assert from 'node:assert/strict'
import { installation } from './harness.mjs'
import { businessRing, companyAgent } from './agent-door/business.mjs'
import { decide, ownerRead, policy } from './agent-door/decisions.mjs'
import { autonomousPolicy } from '../src/modules/agent-door/conformance/crypto.mjs'

// Three days of a real layout's mess: a banner, a totals row, a repeated heading, a duplicate row, an old column and a personal tag.
const daily = (sessions = 41) => `# ----------------------------------------\n# Daily\n# ----------------------------------------\n
date,sessions,totalUsers,keyEvents,conversions\n,,,,,Grand total\n20250303,${sessions},33,2,2\n20250303,${sessions},33,2,2\ndate,sessions,totalUsers,keyEvents,conversions\n20250304,52,40,1,1\n20250309,7,7,0,0\n`
const campaigns = 'Data,Campanha,Sessões\n20250303,summer_sale,9\n20250303,Summer-Sale,4\n20250304,guest@inbox.example,2\n'
const ga4 = { property: 'properties/412908771', time_zone: 'America/Los_Angeles', currency: 'EUR' }
const columns = { Data: 'date', Campanha: 'sessionCampaignName', 'Sessões': 'sessions' }
const key = () => crypto.randomUUID()

test('IMPORT-002 an owner\'s agent brings Google Analytics files, reads last year, repeats, undoes and brings them back', async t => {
  const ring = await businessRing(), app = await installation({ vars: ring.vars })
  t.after(() => app.close())
  await app.clock(Date.parse('2026-03-02T09:00Z'))
  const site_id = await app.addSite({ paths: [], goals: {}, timeZone: 'Europe/Lisbon', currency: 'EUR', retainForever: true })
  const short = await app.addSite({ origin: 'https://short.example', paths: [], retentionDays: 90 })
  await app.inspectDb.prepare("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES('analyst','analyst@example.test','Analyst','member','active',1)").run()
  assert.equal((await app.form({ operation: 'team.grant', operatorId: 'analyst', role: 'analyst', scope: 'selected', ['site_' + site_id]: 'on' }, app.owner)).status, 303)
  const company = await companyAgent(app, ring, { team: ['analyst@example.test'] }), scope = 'vane:read vane:history'
  const { call } = await company.connect({ scope }), analyst = await company.as('analyst@example.test').connect({ scope }), reader = await company.connect({ scope: 'vane:read' })
  const preview = (document, extra = {}) => call('vane.history.preview', { site_id, document, ga4, ...extra })
  const read = (args = {}) => call('vane.history.read', { site_id, ...args })
  const all = async (tool, first, rest) => {
    let step = await call(tool, { site_id, ...first, idempotency_key: key() })
    for (let n = 0; n < 20 && !step.isError && !step.complete; n++) step = await call(tool, { site_id, job_id: step.job_id, ...rest, idempotency_key: key() })
    return step
  }
  const apply = (document, { fingerprint }, extra = {}) => all('vane.history.apply', { document, ga4, fingerprint, ...extra }, { fingerprint })
  for (const refused of [analyst, reader]) assert.ok((await refused.call('vane.history.read', { site_id })).isError, 'history belongs to an owner who granted it')

  const seen = await preview(daily())
  assert.deepEqual([seen.rows, seen.reports[0].totals], [3, { sessions: 100, sum_of_daily_totalUsers: 80, keyEvents: 3 }])
  assert.deepEqual([seen.left_out.duplicate_rows, seen.left_out.totals_rows, seen.left_out.repeated_headings], [1, 1, 1])
  assert.equal((await call('vane.history.preview', { site_id: short, document: daily(), ga4 })).retention.rows_it_will_erase, 3)
  assert.equal((await preview(campaigns)).error, 'ga4_csv_columns')
  assert.equal((await preview('Channel,Sessions\nDirect,12\n')).error, 'ga4_csv_undated')
  assert.deepEqual((await read()).imports, [], 'a preview saves nothing')

  // The company's policy holds live work: nothing comes in until a person decides.
  const held = policy('approval', 'live')
  held.rules.at(-1).seed = 'vane'
  await company.policy(held)
  assert.ok((await call('vane.history.apply', { site_id, document: daily(), ga4, fingerprint: seen.fingerprint, idempotency_key: key() })).pending)
  assert.deepEqual((await read()).imports, [])
  // Whoever decides reads what this site's retention would do. The file and the address in it leave the whole store once
  // the call is refused, has run or expired. Only the deadline is moved here.
  const risky = await call('vane.history.preview', { site_id: short, document: campaigns, ga4: { ...ga4, columns } })
  const ask = () => call('vane.history.apply', { site_id: short, document: campaigns, ga4: { ...ga4, columns }, fingerprint: risky.fingerprint, idempotency_key: key() })
  const stored = async () => { const all = JSON.stringify(await app.dump()); return ['guest@inbox.example', 'Campanha'].filter(text => all.includes(text)) }
  const asked = await ask()
  const { approval } = await ownerRead(app, '/agents/api/approvals/' + asked.pending)
  assert.match(JSON.stringify(approval.summary), /keeps 90 days of history\. Applying retention also erases imported days older than that/)
  assert.deepEqual(await stored(), ['guest@inbox.example', 'Campanha'])
  assert.deepEqual([(await decide(app, asked.pending, 'reject')).state, await stored()], ['rejected', []])
  const late = await ask()
  assert.equal((await stored()).length, 2)
  await app.inspectDb.prepare("UPDATE agent_door_approvals SET saved=json_set(saved,'$.expires_at','2026-01-01T00:00:00.000Z') WHERE id=?").bind(late.pending).run()
  await app.scheduled()
  assert.deepEqual([(await ownerRead(app, '/agents/api/approvals/' + late.pending)).approval.state, await stored()], ['expired', []])
  assert.deepEqual([(await decide(app, (await ask()).pending)).state, await stored()], ['executed', []])
  await company.policy(autonomousPolicy())

  // The owner can stop agents from bringing history in, and let them again. Reading goes on.
  const switched = async to => (await (await app.post('/agents/api/imports/' + to, {}, app.owner)).json()).imports
  assert.equal(await switched('off'), 'off')
  assert.equal((await apply(daily(), seen)).error, 'imports_closed')
  assert.deepEqual((await read()).imports, [])
  assert.equal(await switched('on'), 'open')

  const done = await apply(daily(), seen)
  assert.deepEqual([done.state, done.rows_done], ['completed', 3])
  const tagged = await preview(campaigns, { ga4: { ...ga4, columns } })
  await apply(campaigns, tagged, { ga4: { ...ga4, columns } })
  const tags = await read({ report: 'GA4.sessionCampaignName', from: '2025-03-01', to: '2025-04-01' })
  assert.deepEqual(tags.rows.map(r => [r.label.sessionCampaignName, r.totals.sessions]), [['summer_sale', 9], ['Summer-Sale', 4], ['(withheld 1)', 2]])

  // The same week last year stands beside Vane's own unknown, never as its figure. Missing days are said.
  const week = await call('vane.stats.query', { site_id, from: '2026-03-02', to: '2026-03-03', compare: 'custom', compare_from: '2025-03-03', compare_to: '2025-03-10' })
  assert.equal(week.previous.visits, null)
  assert.deepEqual(week.imported_history.compared.map(r => [r.source, r.days_held, r.days_in_window, r.totals.sessions]), [['Google Analytics', 3, 7, 100]])

  // The first Monday mail: last year's week from Google, and no rise from a week nobody counted.
  const visit = app.event(site_id), dollars = { amount: 49.5, currency: 'CAD' }
  assert.equal((await app.collect(visit)).status, 202)
  assert.equal((await app.post('/api/vane/custom', { id: key(), siteId: site_id, page: visit.id, name: 'order', revenue: dollars, consent: 'not-required' }, '', { origin: 'https://fern.example' })).status, 202)
  assert.equal((await app.form({ operation: 'report.subscribe', siteId: site_id, frequency: 'weekly', weekday: '1', hour: '8' }, app.owner)).status, 303)
  await app.clock(Date.parse('2026-03-09T08:05Z'))
  await app.scheduled()
  const mail = app.sentMail.at(-1).text
  assert.match(mail, /Same week last year, 2025-03-03 to 2025-03-09, from Google Analytics: 100 sessions, 3 key events, 80 daily users added up \(3 of 7 days held\)/)
  assert.match(mail, /Visits: 1 \(nothing was collected the period before\)/)
  assert.match(mail, /What moved: nothing to compare yet/)
  assert.doesNotMatch(mail, /Counting began/)
  // Sales in a currency the site does not report in are named in the mail and to the agent.
  assert.match(mail, /Revenue in CAD, in no total: 49\.5 from 1 event\. This site reports in EUR/)
  const sold = await call('vane.stats.query', { site_id, from: '2026-03-02', to: '2026-03-09', dimension: 'utm_campaign' })
  assert.match(sold.not_measured.revenue, /CAD 49\.5 from 1 event\. The owner can change the site's currency/)
  // The files an owner takes away hold the money too.
  const zip = Buffer.from(await (await app.request('/api/vane/site-zip?siteId=' + site_id, { headers: { cookie: app.owner } })).arrayBuffer()).toString()
  assert.match(zip, /date,name,path,utm_campaign,currency,events,amount\r\n2026-03-02,order,[^,]+,[^,]*,CAD,1,49\.5\r\n/)
  // The second mail compares with the week counting began in, which is not a whole one, and says so.
  await app.clock(Date.parse('2026-03-16T08:05Z'))
  await app.scheduled()
  assert.match(app.sentMail.at(-1).text, /Counting began on 2026-03-02, in the period before\. That period is not a whole one/)

  assert.equal((await preview(daily())).rows_new, 0)
  assert.equal((await apply(daily(), await preview(daily()))).rows_done, 0)
  assert.equal((await preview(daily(44))).error, 'import_changed_rows_require_undo')
  assert.equal((await all('vane.history.undo', { job_id: done.job_id })).state, 'undone')
  assert.equal((await read({ report: 'GA4.totals', from: '2025-03-03', to: '2025-03-10' })).status, 'no_source')
  assert.equal((await apply(daily(44), await preview(daily(44)))).state, 'completed', 'a corrected export replaces it')
  await all('vane.history.undo', { job_id: (await read()).imports.find(i => i.state === 'completed' && i.rows_total === 3 && i.job_id !== done.job_id && i.fingerprint !== tagged.fingerprint).job_id })
  assert.equal((await apply(daily(), await preview(daily()))).state, 'completed', 'and the first one can come back')
  const [row] = (await read({ report: 'GA4.totals', from: '2025-03-03', to: '2025-03-10' })).rows
  assert.equal(row.totals.sessions, 100)
})

test('IMPORT-002 overlapping and repeated Google files never count a day twice or lose one', async t => {
  const ring = await businessRing(), app = await installation({ vars: ring.vars })
  t.after(() => app.close())
  await app.clock(Date.parse('2026-03-02T09:00Z'))
  const site_id = await app.addSite({ paths: ['/blog/*'], goals: {}, timeZone: 'America/Los_Angeles', currency: 'EUR', retainForever: true })
  const { call } = await (await companyAgent(app, ring)).connect({ scope: 'vane:read vane:history' }), cutover = '2026-03-02'
  const file = (from, to, extra = '') => 'date,sessions,totalRevenue\n' + Array.from({ length: to - from + 1 }, (_, n) => `202503${String(from + n).padStart(2, '0')},10,2.5\n`).join('') + extra
  const preview = (document, details = ga4) => call('vane.history.preview', { site_id, document, ga4: details, cutover })
  const bring = async (document, details = ga4) => {
    const { fingerprint } = await preview(document, details)
    return call('vane.history.apply', { site_id, document, ga4: details, cutover, fingerprint, idempotency_key: key() })
  }
  const week = async () => call('vane.history.read', { site_id, report: 'GA4.totals', from: '2025-03-03', to: '2025-03-10' })

  // Undoing one of two overlapping files takes the shared days. The other file brings them back.
  const first = await bring(file(3, 5)), second = await bring(file(3, 9))
  assert.deepEqual([first.complete, second.complete], [true, true])
  assert.equal((await call('vane.history.undo', { site_id, job_id: first.job_id, idempotency_key: key() })).state, 'undone')
  assert.deepEqual([(await week()).status, (await week()).days_held], ['partial', 4])
  assert.equal((await preview(file(3, 9))).rows_new, 3)
  assert.equal((await bring(file(3, 9))).complete, true)
  assert.deepEqual([(await week()).status, (await week()).rows[0].totals], ['complete', { sessions: 70, totalRevenue: 17.5 }])

  // The owner's connected read brings the same days from the same property. They still count once.
  const report = { dimensionHeaders: [{ name: 'date' }], metricHeaders: [{ name: 'sessions', type: 'TYPE_INTEGER' }], rows: [3, 4].map(n => ({ dimensionValues: [{ value: '2025030' + n }], metricValues: [{ value: '10' }] })), rowCount: 2, metadata: { timeZone: ga4.time_zone, currencyCode: 'EUR' } }
  const document = { format: 'vane-ga4-history/1', property: ga4.property, from: '2025-03-03', to: '2025-03-04', reports: [report], keyEvents: [] }
  const seen = await (await app.post('/api/vane/import-preview', { siteId: site_id, document, cutover }, app.owner)).json()
  assert.equal((await app.post('/api/vane/import-apply', { siteId: site_id, document: seen.carry, fingerprint: seen.fingerprint }, app.owner)).status, 200)
  const twice = await week()
  assert.deepEqual([twice.rows[0].totals.sessions, twice.rows_held_twice], [70, 2])
  const stats = await call('vane.stats.query', { site_id, from: '2026-03-02', to: '2026-03-03', compare: 'custom', compare_from: '2025-03-03', compare_to: '2025-03-10' })
  assert.deepEqual(stats.imported_history.compared.map(r => [r.property, r.currency, r.totals.sessions]), [[ga4.property, 'EUR', 70]])

  // A withheld label repeated by a duplicate row is one row, and a path outside the site's list keeps its counts.
  const tags = await preview('date,sessionCampaignName,sessions\n20250304,guest@inbox.example,2\n20250304,guest@inbox.example,2\n')
  assert.deepEqual([tags.rows, tags.left_out.duplicate_rows, tags.reports[0].totals.sessions], [1, 1, 2])
  assert.deepEqual((await preview('date,pagePath,sessions\n20250304,/blog/one,2\n20250304,/pricing,3\n')).reports[0].totals, { sessions: 5 })
  assert.equal((await preview('date;sessions\n20250304;2,5\n')).error, 'ga4_csv_separator')
  // A campaign may start with #. Two people's withheld labels stay two rows, whichever file or line they stand on.
  assert.equal((await preview('sessionCampaignName,date,sessions\nsummer,20250304,12\n#blackfriday,20250304,9\n')).reports[0].totals.sessions, 21)
  const people = (...names) => 'date,sessionCampaignName,sessions\n' + names.map(name => `20250311,${name}@inbox.example,2\n`).join('')
  assert.equal((await bring(people('anna', 'bert'))).complete, true)
  assert.deepEqual([(await preview(people('bert', 'anna'))).rows_new, (await preview(people('carla'))).rows_new], [0, 1])
  assert.equal((await preview('date,region,sessions\n20250304,North,5\n20250304,South,5\n', { ...ga4, columns: { region: 'skip' } })).error, 'ga4_csv_duplicates')
  // The connected read keeps a label the file withheld. It is the same Google row, so it cannot come in beside it.
  assert.equal((await bring('date,sessionCampaignName,sessions\n20250312,promo-202503,9\n')).complete, true)
  const connected = { ...document, from: '2025-03-12', to: '2025-03-12', reports: [{ ...report, dimensionHeaders: [{ name: 'date' }, { name: 'sessionCampaignName' }], rows: [{ dimensionValues: [{ value: '20250312' }, { value: 'promo-202503' }], metricValues: [{ value: '9' }] }], rowCount: 1 }] }
  const relabelled = await app.post('/api/vane/import-preview', { siteId: site_id, document: connected, cutover }, app.owner)
  assert.deepEqual([relabelled.status, (await relabelled.json()).error], [409, 'IMPORT_LABELS_CHANGED'])
})

test('IMPORT-007 the money of Google Analytics stands beside Vane\'s by currency, and what one side does not hold is unknown', async t => {
  const ring = await businessRing(), app = await installation({ vars: ring.vars })
  t.after(() => app.close())
  await app.clock(Date.parse('2026-03-02T09:00Z'))
  const site_id = await app.addSite({ paths: [], goals: {}, timeZone: 'America/Los_Angeles', currency: 'EUR', retainForever: true, customGoals: { purchase: { event: 'purchase', revenue: true, currency: 'EUR' } } })
  const { call } = await (await companyAgent(app, ring)).connect({ scope: 'vane:read vane:history' })
  const visit = async (day, ...sales) => {
    await app.clock(Date.parse(day + 'T20:00Z'))
    const page = app.event(site_id)
    assert.equal((await app.collect(page)).status, 202)
    for (const [name, amount, currency] of sales) assert.equal((await app.post('/api/vane/custom', { id: key(), siteId: site_id, page: page.id, name, revenue: { amount, currency }, consent: 'not-required' }, '', { origin: 'https://fern.example' })).status, 202)
  }
  const bring = async (document, details = ga4) => {
    const { fingerprint } = await call('vane.history.preview', { site_id, document, ga4: details })
    assert.equal((await call('vane.history.apply', { site_id, document, ga4: details, fingerprint, idempotency_key: key() })).complete, true)
  }
  const beside = async (from, to) => (await call('vane.history.read', { site_id, side_by_side: true, from, to })).revenue

  // Google sold something and Vane never received an amount: its side is unknown, not nothing.
  await visit('2026-03-02')
  await visit('2026-03-03', ['purchase', 40, 'EUR'], ['purchase', 25.5, 'EUR'], ['gift', 10, 'USD'])
  await visit('2026-03-04')
  await visit('2026-03-05', ['purchase', 12, 'EUR'])
  await app.clock(Date.parse('2026-03-09T20:00Z'))
  await bring('date,sessions,totalRevenue\n20260302,3,20\n20260303,4,80\n20260304,2,5\n')
  await bring('date,sessions\n20260305,4\n')
  await bring('date,eventName,eventCount,totalRevenue\n20260303,purchase,2,80\n20260303,scroll,9,0\n20260304,purchase,1,5\n')
  assert.deepEqual((await beside('2026-03-02', '2026-03-03')).totals, [{ currency: 'EUR', google: 'totalRevenue', vane_total: null, google_total: 20, difference: null, percent: null }])
  const week = await beside('2026-03-02', '2026-03-06')
  assert.deepEqual(week.totals, [
    { currency: 'EUR', days_compared: 3, google: 'totalRevenue', vane_total: 65.5, google_total: 105, difference: -39.5, percent: -37.6 },
    { currency: 'USD', google: null, vane_total: 10, google_total: null, difference: null, percent: null },
  ], 'a day without Google\'s money is compared on neither side')
  assert.deepEqual(week.events, [{ event: 'purchase', currency: 'EUR', vane: 65.5, google: 85 }, { event: 'gift', currency: 'USD', vane: 10, google: null }].sort((a, b) => a.event < b.event ? -1 : 1))
  assert.deepEqual([week.events_compared.from_day, week.events_compared.to_day], ['2026-03-03', '2026-03-04'])
  assert.match(week.events_compared.detail, /no sale before or after these days, or its file leaves those days out/)
  // A shop that counts money and sold nothing that day has a real zero.
  assert.deepEqual((await beside('2026-03-04', '2026-03-05')).totals, [{ currency: 'EUR', google: 'totalRevenue', vane_total: 0, google_total: 5, difference: -5, percent: -100 }])

  // Google's dollars never meet Vane's euros.
  await visit('2026-03-10', ['purchase', 30, 'EUR'])
  await app.clock(Date.parse('2026-03-12T20:00Z'))
  await bring('date,sessions,purchaseRevenue\n20260310,4,33\n', { ...ga4, currency: 'USD' })
  assert.deepEqual((await beside('2026-03-10', '2026-03-11')).totals.map(r => [r.currency, r.google, r.vane_total, r.google_total, r.difference]), [['EUR', null, 30, null, null], ['USD', 'purchaseRevenue', null, 33, null]])

  // The goal counts sales in euros, Google every sale. The comparison says how many arrived in another currency.
  await visit('2026-03-13', ['purchase', 20, 'EUR'], ['purchase', 50, 'CHF'])
  await app.clock(Date.parse('2026-03-16T20:00Z'))
  await bring('date,sessions\n20260313,1\n')
  await bring('date,eventName,eventCount,keyEvents\n20260313,purchase,2,2\n')
  const { goals } = await call('vane.history.read', { site_id, side_by_side: true, from: '2026-03-13', to: '2026-03-14' })
  assert.deepEqual(goals.map(({ goal, vane, vane_events_without_an_amount_in_its_currency, google }) => [goal, vane, vane_events_without_an_amount_in_its_currency, google]), [['purchase', 1, 1, 2]])
})

test('IMPORT-002 a long import can overlap another, stop half way and be taken back', async t => {
  const ring = await businessRing(), app = await installation({ vars: ring.vars })
  t.after(() => app.close())
  await app.clock(Date.parse('2026-03-02T09:00Z'))
  const site_id = await app.addSite({ paths: [], goals: {}, timeZone: 'America/Los_Angeles', currency: 'EUR', retainForever: true })
  const { call } = await (await companyAgent(app, ring)).connect({ scope: 'vane:read vane:history' }), cutover = '2026-03-02'
  const file = days => 'date,sessions\n' + Array.from({ length: days }, (_, n) => `${new Date(Date.parse('2025-01-01') + n * 86400000).toISOString().slice(0, 10)},10\n`).join('')
  const preview = days => call('vane.history.preview', { site_id, document: file(days), ga4, cutover })
  const start = async days => {
    const { fingerprint } = await preview(days)
    return { fingerprint, ...await call('vane.history.apply', { site_id, document: file(days), ga4, cutover, fingerprint, idempotency_key: key() }) }
  }
  const goOn = async (tool, step) => {
    const rest = step.fingerprint ? { fingerprint: step.fingerprint } : {}
    for (let n = 0; n < 20 && !step.isError && !step.complete; n++) step = await call(tool, { site_id, job_id: step.job_id, ...rest, idempotency_key: key() })
    return step
  }
  const held = async () => (await call('vane.history.read', { site_id, report: 'GA4.totals', from: '2025-01-01', to: '2026-01-01' })).days_held

  const first = await start(160), done = await goOn('vane.history.apply', first)
  assert.deepEqual([done.complete, await held()], [true, 160], JSON.stringify(done))
  const second = await start(300), longer = await goOn('vane.history.apply', second)
  assert.deepEqual([longer.complete, await held()], [true, 300], JSON.stringify(longer))

  // The days both files held leave with the first one, and the second says so.
  await goOn('vane.history.undo', { job_id: first.job_id })
  assert.equal(await held(), 140)
  const { imports } = await call('vane.history.read', { site_id })
  assert.equal(imports.find(i => i.job_id === second.job_id).rows_no_longer_held, 160)
  assert.deepEqual(imports.map(i => [i.job_id === second.job_id, Boolean(i.from_day && i.from_day < i.to_day)]), [[true, true], [false, false]], 'an import names the days it still holds, and one taken back names none')

  // A settings change stops an unfinished import. What it saved can still be taken back, and the file can come again.
  // One call checks fewer than 140 rows of another import, so this one stops after saving the 160 missing days.
  const stopped = await start(320)
  assert.deepEqual([stopped.complete, stopped.rows_done >= 160], [false, true], JSON.stringify(stopped))
  const { config, name, origin } = (await (await app.request('/api/vane/sites', { headers: { cookie: app.owner } })).json()).find(s => s.id === site_id)
  const { id } = await (await app.post('/api/vane/commands', { command: 'site.configure', input: { siteId: site_id, name, origin, config: { ...config, sampleRate: 50 } } }, app.owner)).json()
  assert.equal((await app.form({ operation: 'proposal.approve', id }, app.owner)).status, 303)
  assert.equal((await call('vane.history.apply', { site_id, job_id: stopped.job_id, fingerprint: stopped.fingerprint, idempotency_key: key() })).error, 'import_policy_changed_review_required')
  assert.equal((await goOn('vane.history.undo', { job_id: stopped.job_id })).state, 'rolled_back')
  assert.equal(await held(), 140)
  const again = await start(160)
  assert.equal((await goOn('vane.history.apply', again)).complete, true)
  assert.equal(await held(), 300)

  // Repeating a large breakdown is slow, so the preview says which days are new. Sent whole, it still moves on.
  const campaigns = (from, to) => 'date,sessionCampaignName,sessions\n' + Array.from({ length: to - from }, (_, n) => `${new Date(Date.parse('2025-02-01') + Math.floor((from + n) / 10) * 86400000).toISOString().slice(0, 10)},campaign ${(from + n) % 10},1\n`).join('')
  const bring = async document => {
    const review = await call('vane.history.preview', { site_id, document, ga4, cutover })
    return { review, fingerprint: review.fingerprint, ...await call('vane.history.apply', { site_id, document, ga4, cutover, fingerprint: review.fingerprint, idempotency_key: key() }) }
  }
  assert.equal((await goOn('vane.history.apply', await bring(campaigns(0, 400)))).complete, true)
  const whole = await bring(campaigns(0, 420)), rest = await bring(campaigns(400, 420))
  assert.match(whole.review.held_rows.next, /Send only the 2 days from 2025-03-13 to 2025-03-14/)
  assert.ok(whole.rows_done > 5, JSON.stringify(whole))
  assert.deepEqual([rest.review.held_rows, rest.complete, rest.rows_total], [undefined, true, 20])
  const large = await call('vane.history.preview', { site_id, document: campaigns(0, 12000), ga4, cutover })
  assert.equal(large.error, 'import_file_too_large')
  // A download of over 2 MB gets an answer about its content, not about its size.
  const undated = await call('vane.history.preview', { site_id, document: 'Page path,Views\n' + `/tours?ref=${'x'.repeat(40)},1\n`.repeat(45000), ga4, cutover })
  assert.equal(undated.error, 'ga4_csv_undated')
})

// The columns of Plausible's Export data ZIP, with what real accounts hold: a renamed goal, an address in a link,
// property names as developers write them, Plausible's internal engagement rows and the unfinished day of the export.
const plausible = {
  visitors: (last = 3) => `"date","visitors","pageviews","bounces","visits","visit_duration"\n"2026-02-26",40,90,12,44,3960\n"2026-02-27",31,70,9,33,2805\n"2026-02-28",11,20,5,12,600\n"2026-03-02",${last},4,1,3,60\n`,
  sources: '"date","source","referrer","utm_source","utm_medium","utm_campaign","utm_content","utm_term","pageviews","visitors","visits","visit_duration","bounces"\n"2026-02-26","","","","","","","",50,20,22,1980,6\n"2026-02-26","Google","google.com","google","cpc","launch_week","","",25,12,13,1200,4\n"2026-02-26","Google","google.com","google","cpc","Launch-Week","","",15,8,9,780,2\n',
  events: '"date","name","link_url","path","visitors","events"\n"2026-02-26","engagement","","",40,88\n"2026-02-26","Signup","","",3,3\n"2026-02-26","Outbound Link: Click","https://forms.example/?email=guest@inbox.example","",1,2\n',
  props: '"date","property","value","visitors","events"\n"2026-02-26","billingCycle","yearly",2,2\n"2026-02-26","Team Size","1-5",1,1\n"2026-02-26","note","call guest@inbox.example",1,1\n',
}
const revenue = { results: [{ dimensions: ['2026-02-26', 'Upgrade', 'launch_week'], metrics: [2, { value: 98.5, currency: 'EUR', short: '€98.5', long: '€98.50' }] }, { dimensions: ['2026-02-26', 'Upgrade', '(not set)'], metrics: [1, { value: 29, currency: 'EUR', short: '€29', long: '€29.00' }] }], meta: { imports_included: false },
  query: { site_id: 'example.com', metrics: ['events', 'total_revenue'], date_range: ['2026-02-26T00:00:00+01:00', '2026-02-28T23:59:59+01:00'], filters: [], dimensions: ['time:day', 'event:goal', 'visit:utm_campaign'], order_by: [], include: {}, pagination: { offset: 0, limit: 10000 } } }

test('IMPORT-003 an owner\'s agent brings the files of Plausible\'s export and its revenue as they are, and a later export neither doubles nor hides a changed day', async t => {
  const ring = await businessRing(), app = await installation({ vars: ring.vars })
  t.after(() => app.close())
  await app.clock(Date.parse('2026-03-02T09:00Z'))
  const site_id = await app.addSite({ paths: [], goals: {}, timeZone: 'Europe/Copenhagen', currency: 'EUR', retainForever: true, autoEvents: ['download'],
    customGoals: { upgrade: { event: 'Upgrade', revenue: false, currency: 'EUR' }, 'team-upgrade': { event: 'Upgrade', props: { plan: 'team' }, revenue: false, currency: 'EUR' } } })
  const { call } = await (await companyAgent(app, ring)).connect({ scope: 'vane:read vane:history' })
  const cutover = '2026-03-02', preview = document => call('vane.history.preview', { site_id, document, cutover })
  const apply = async document => { const { fingerprint } = await preview(document); return call('vane.history.apply', { site_id, document, cutover, fingerprint, idempotency_key: key() }) }

  const seen = await preview(plausible.visitors())
  assert.deepEqual([seen.rows, seen.reports[0].totals], [3, { sum_of_daily_visitors: 82, pageviews: 180, bounces: 26, visits: 89, total_visit_duration: 7365 }])
  assert.deepEqual([seen.left_out.unfinished_day.day, seen.left_out.unfinished_day.rows], ['2026-03-02', 1], 'the day of the export is still being counted')
  const events = await preview(plausible.events)
  assert.deepEqual([events.rows, events.left_out.engagement_rows, events.left_out.withheld_labels], [2, 1, 1])
  assert.deepEqual([events.reports[0].totals.events, JSON.stringify(events).includes('guest@')], [5, false], 'a personal link leaves, its clicks stay')
  for (const document of [plausible.visitors(), plausible.sources, plausible.events, plausible.props, JSON.stringify(revenue)]) assert.equal((await apply(document)).complete, true)
  const dump = JSON.stringify(await app.dump())
  assert.deepEqual(['billingCycle', 'Team Size', 'Launch-Week', 'guest@inbox.example'].map(text => dump.includes(text)), [true, true, true, false])

  // The chart keeps room for the company's own notes: a day's files are one line.
  const real = days => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10) // the audit trail runs on the computer's own clock
  const { annotations } = await (await app.request(`/api/vane/summary?siteId=${site_id}&from=${real(-1)}&to=${real(2)}`, { headers: { cookie: app.owner } })).json()
  assert.deepEqual(annotations.filter(note => note.kind === 'import').map(note => note.text), ['History imported (5 files).'])

  // A later export repeats every ended day and closes the last one. A held day with other figures is named, never kept twice.
  await app.clock(Date.parse('2026-03-03T09:00Z'))
  const later = await preview(plausible.visitors(9))
  assert.deepEqual([later.rows, later.rows_new], [4, 1])
  assert.equal((await preview(plausible.visitors(9).replace('"2026-02-27",31', '"2026-02-27",30'))).error, 'import_changed_rows_require_undo')
  assert.equal((await preview('name,visitors,bounce_rate,visit_duration\nGoogle,12,40,95\n')).error, 'plausible_csv_undated')
  const goals = await preview(JSON.stringify({ format: 'vane-plausible-dashboard/1', day: '2026-01-05', files: { 'conversions.csv': 'name,unique_conversions,total_conversions,total_revenue\nUpgrade,2,2,58\n' } }))
  assert.match(goals.left_out.left_out[0], /^column total_revenue .*Stats API/, 'money that is not kept is named')
  const paid = await call('vane.history.read', { site_id, report: 'Plausible.goal__utm_campaign', from: '2026-02-26', to: '2026-02-27' })
  assert.deepEqual(paid.rows[1].label, { goal: 'Upgrade', utm_campaign: '(not set)' }, 'no campaign is nothing personal')
  assert.deepEqual([paid.rows[0].label, paid.rows[0].currency, paid.rows[0].totals], [{ goal: 'Upgrade', utm_campaign: 'launch_week' }, 'EUR', { events: 2, total_revenue: 98.5 }])

  // Both products run on. The new days come without a cut-over, and the two counts stand side by side under their own names.
  assert.equal((await app.collect(app.event(site_id))).status, 202)
  assert.equal((await app.post('/api/vane/event', { id: crypto.randomUUID(), siteId: site_id, kind: 'download', prop: 'https://fern.example/files/guide.pdf', consent: 'not-required' }, '', { origin: 'https://fern.example' })).status, 202)
  await app.clock(Date.parse('2026-03-04T09:00Z'))
  const beside = '"date","visitors","pageviews","bounces","visits","visit_duration"\n"2026-03-03",9,14,2,9,300\n', sold = '"date","name","link_url","path","visitors","events"\n"2026-03-03","Signup","","",2,2\n"2026-03-03","Upgrade","","",4,4\n"2026-03-03","File Download","https://example.com/files/guide.pdf","",3,3\n"2026-03-03","Outbound Link: Click","https://forms.example/","",4,5\n'
  for (const document of [beside, sold]) { const { fingerprint } = await call('vane.history.preview', { site_id, document }); assert.equal((await call('vane.history.apply', { site_id, document, fingerprint, idempotency_key: key() })).complete, true) }
  const both = await call('vane.history.read', { site_id, side_by_side: true, from: '2026-03-03', to: '2026-03-04' })
  assert.deepEqual([both.status, both.measures.find(m => m.vane === 'pageviews'), both.events_without_a_goal], ['complete', { vane: 'pageviews', plausible: 'pageviews', vane_total: 1, plausible_total: 14, difference: -13, percent: -92.9 }, ['Signup']], JSON.stringify(both).slice(0, 700))
  assert.deepEqual(both.goals.map(({ goal, vane, plausible, vane_counts_only }) => [goal, vane, plausible, vane_counts_only]).sort(), [['team-upgrade', 0, null, { props: { plan: 'team' } }], ['upgrade', 0, 4, undefined]], 'every goal of the event, and which of them count part of it')
  assert.deepEqual(both.goals.find(g => g.goal === 'upgrade').vane_lower_on, [{ day: '2026-03-03', vane: 0, plausible: 4 }], 'equal totals can hide a day on which one product missed sales')
  assert.deepEqual(both.automatic_events, [{ event: 'File Download', vane: 1, plausible: 3 }, { event: 'Outbound Link: Click', vane: null, plausible: 5 }], 'links the site does not count are unknown, not zero')
  assert.equal(JSON.stringify(both).includes('Google') || JSON.stringify(both).includes('google'), false)

  // Money stands per goal and currency. What only one side holds is unknown on the other, and two currencies stay apart.
  assert.equal(both.revenue, undefined, 'no amount on either side is no figure')
  const answer = { results: [{ dimensions: ['2026-03-03', 'Upgrade'], metrics: [4, { value: 116, currency: 'EUR', short: '€116', long: '€116.00' }] }, { dimensions: ['2026-03-03', 'Workshop'], metrics: [1, { value: 200, currency: 'EUR', short: '€200', long: '€200.00' }] }, { dimensions: ['2026-03-03', 'Signup'], metrics: [2, null] }], meta: { imports_included: false },
    query: { ...revenue.query, date_range: ['2026-03-03T00:00:00+01:00', '2026-03-03T23:59:59+01:00'], dimensions: ['time:day', 'event:goal'] } }
  const split = { ...answer, results: [{ ...answer.results[0], dimensions: ['2026-03-03', 'Upgrade', 'launch_week'] }], query: { ...answer.query, dimensions: ['time:day', 'event:goal', 'visit:utm_campaign'] } }
  await app.clock(Date.parse('2026-03-03T10:00Z'))
  const buyer = app.event(site_id), pay = (name, amount, currency) => app.post('/api/vane/custom', { id: key(), siteId: site_id, page: buyer.id, name, revenue: { amount, currency }, consent: 'not-required' }, '', { origin: 'https://fern.example' })
  assert.equal((await app.collect(buyer)).status, 202)
  for (const sale of [['Upgrade', 29, 'EUR'], ['Upgrade', 29.5, 'EUR'], ['Upgrade', 300, 'SEK']]) assert.equal((await pay(...sale)).status, 202)
  await app.clock(Date.parse('2026-03-04T09:00Z'))
  for (const document of [answer, split].map(value => JSON.stringify(value))) { const { fingerprint } = await call('vane.history.preview', { site_id, document }); assert.equal((await call('vane.history.apply', { site_id, document, fingerprint, idempotency_key: key() })).complete, true) }
  const money = (await call('vane.history.read', { site_id, side_by_side: true, from: '2026-03-03', to: '2026-03-04' })).revenue
  assert.deepEqual(money.totals, [['EUR', 58.5], ['SEK', 300]].map(([currency, vane_total]) => ({ currency, plausible: null, vane_total, plausible_total: null, difference: null, percent: null })), JSON.stringify(money))
  assert.deepEqual(money.events.map(e => [e.event, e.currency, e.vane, e.plausible]).sort(), [['Upgrade', 'EUR', 58.5, 116], ['Upgrade', 'SEK', 300, null], ['Workshop', 'EUR', null, 200]], 'the same sales by campaign are not added again')
  // Sales in a currency the site cannot convert are in no revenue figure, and the ordinary answer says so.
  const week = await call('vane.stats.query', { site_id, from: '2026-03-03', to: '2026-03-04', dimension: 'source' })
  assert.deepEqual(week.coverage.revenue_left_out.amounts, [{ currency: 'SEK', amount: 300, events: 1 }])

  // A company that ran both services holds the same day from both. The refusal names the choice, and the money of each stands apart, each currency by itself.
  const googles = { document: 'date,sessions,totalUsers,totalRevenue\n20260303,12,9,421.75\n', ga4: { ...ga4, currency: 'USD' } }, refused = await call('vane.history.preview', { site_id, ...googles })
  assert.equal(refused.error, 'every_day_already_held')
  assert.match(JSON.stringify(refused), /held from Plausible.*prefer_new true/)
  const chosen = await call('vane.history.preview', { site_id, ...googles, prefer_new: true }), once = { site_id, ...googles, fingerprint: chosen.fingerprint, idempotency_key: key() }
  assert.equal((await call('vane.history.apply', once)).error, 'every_day_already_held', 'the choice is part of what was reviewed')
  const kept = await call('vane.history.apply', { ...once, prefer_new: true, idempotency_key: key() })
  assert.equal(kept.complete, true, JSON.stringify(kept))
  const three = await call('vane.history.read', { site_id, side_by_side: true, from: '2026-03-03', to: '2026-03-04' })
  assert.deepEqual(three.revenue.totals.map(r => [r.currency, r.vane_total, r.google_total]), [['EUR', 58.5, null], ['SEK', 300, null], ['USD', null, 421.75]])
  assert.deepEqual([three.other_product.product, three.other_product.days_compared, three.other_product.revenue], ['Plausible', 1, money])
  assert.match(three.not_compared, /totals from Plausible.*money is under other_product.*report Plausible\.visitors/)
  assert.equal((await call('vane.history.undo', { site_id, job_id: kept.job_id, idempotency_key: key() })).complete, true)
  assert.deepEqual((await call('vane.history.read', { site_id, side_by_side: true, from: '2026-03-03', to: '2026-03-04' })).revenue, money, 'an undo leaves the earlier service as it was')

  // The owner records that the tag was down that day. What Vane counted of it is unknown from then on, never a loss against Plausible.
  assert.equal((await app.form({ operation: 'tracking-outage.record', siteId: site_id, start: '2026-03-03T10:00', end: '2026-03-03T12:00' }, app.owner)).status, 303)
  const silent = await call('vane.history.read', { site_id, side_by_side: true, from: '2026-03-03', to: '2026-03-04' })
  assert.deepEqual([silent.status, silent.days_only_in_plausible, silent.days_in_tracking_outage, silent.causes.map(c => [c.cause, c.days])], ['no_common_days', 0, 1, [['tracking_outage', ['2026-03-03']]]])
  assert.equal((await app.collect(app.event(site_id))).status, 202)
  await app.clock(Date.parse('2026-03-05T09:00Z'))
  const next = '"date","visitors","pageviews","bounces","visits","visit_duration"\n"2026-03-04",5,6,1,5,200\n', { fingerprint, left_out } = await call('vane.history.preview', { site_id, document: next })
  assert.deepEqual([left_out.unfinished_day, left_out.last_day.day], [undefined, '2026-03-04'], 'an export imported a day later may end half counted, and the file cannot say')
  assert.match(left_out.last_day.detail, /leave the rows of this day out/)
  assert.equal((await call('vane.history.apply', { site_id, document: next, fingerprint, idempotency_key: key() })).complete, true)
  const partly = await call('vane.history.read', { site_id, side_by_side: true, from: '2026-03-03', to: '2026-03-05' })
  assert.deepEqual([partly.status, partly.common_days, partly.days.map(d => [d.day, d.vane.pageviews, d.plausible.pageviews]), partly.goals], ['partial', 1, [['2026-03-03', null, 14], ['2026-03-04', 1, 6]], []])
  assert.deepEqual(partly.measures.map(m => [m.vane, m.vane_total, m.plausible_total]), [['visits', 1, 5], ['pageviews', 1, 6], ['sum_of_daily_visitors', 1, 5]], 'only the measured day is compared')
  assert.equal(partly.causes[0].cause, 'tracking_outage')
  // A filter in the old product leaves no count anywhere, so the comparison says where to look for it.
  assert.match(partly.causes.find(c => c.cause === 'no_excluded_address').detail, /Look under Site settings > Shields > IP addresses there\./)
  assert.equal(partly.not_compared, undefined)
  const google = { document: 'date,sessions,totalUsers\n20260225,4,4\n', ga4 }, seenToo = await call('vane.history.preview', { site_id, ...google })
  assert.equal((await call('vane.history.apply', { site_id, ...google, fingerprint: seenToo.fingerprint, idempotency_key: key() })).complete, true)
  assert.match((await call('vane.history.read', { site_id, side_by_side: true, from: '2026-02-25', to: '2026-03-05' })).not_compared, /totals from Plausible.*report Plausible\.visitors/, 'the product left out of the comparison is named')
})
