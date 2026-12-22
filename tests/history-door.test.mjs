import test from 'node:test'
import assert from 'node:assert/strict'
import { installation } from './harness.mjs'
import { businessRing, companyAgent } from './agent-door/business.mjs'
import { policy } from './agent-door/decisions.mjs'
import { autonomousPolicy } from '../src/modules/agent-door/conformance/crypto.mjs'

// Three days of a real layout's mess: a banner, a totals row, a repeated heading, a duplicate row, an old column and a personal tag.
const daily = (sessions = 41) => `# ----------------------------------------\n# Daily\n# ----------------------------------------\n
date,sessions,totalUsers,keyEvents,conversions\n,,,,,Grand total\n20250303,${sessions},33,2,2\n20250303,${sessions},33,2,2\ndate,sessions,totalUsers,keyEvents,conversions\n20250304,52,40,1,1\n20250309,7,7,0,0\n`
const campaigns = 'Data,Campanha,Sessões\n20250303,summer_sale,9\n20250303,Summer-Sale,4\n20250304,guest@inbox.example,2\n'
const ga4 = { property: 'properties/412908771', time_zone: 'America/Los_Angeles', currency: 'EUR' }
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
  await company.policy(autonomousPolicy())

  const done = await apply(daily(), seen)
  assert.deepEqual([done.state, done.rows_done], ['completed', 3])
  const columns = { Data: 'date', Campanha: 'sessionCampaignName', 'Sessões': 'sessions' }, tagged = await preview(campaigns, { ga4: { ...ga4, columns } })
  await apply(campaigns, tagged, { ga4: { ...ga4, columns } })
  const tags = await read({ report: 'GA4.sessionCampaignName', from: '2025-03-01', to: '2025-04-01' })
  assert.deepEqual(tags.rows.map(r => [r.label.sessionCampaignName, r.totals.sessions]), [['summer_sale', 9], ['Summer-Sale', 4], ['(withheld 1)', 2]])

  // The same week last year stands beside Vane's own unknown, never as its figure. Missing days are said.
  const week = await call('vane.stats.query', { site_id, from: '2026-03-02', to: '2026-03-03', compare: 'custom', compare_from: '2025-03-03', compare_to: '2025-03-10' })
  assert.equal(week.previous.visits, null)
  assert.deepEqual(week.imported_history.compared.map(r => [r.source, r.days_held, r.days_in_window, r.totals.sessions]), [['Google Analytics', 3, 7, 100]])

  // The first Monday mail: last year's week from Google, and no rise from a week nobody counted.
  assert.equal((await app.collect(app.event(site_id))).status, 202)
  assert.equal((await app.form({ operation: 'report.subscribe', siteId: site_id, frequency: 'weekly', weekday: '1', hour: '8' }, app.owner)).status, 303)
  await app.clock(Date.parse('2026-03-09T08:05Z'))
  await app.scheduled()
  const mail = app.sentMail.at(-1).text
  assert.match(mail, /Same week last year, 2025-03-03 to 2025-03-09, from Google Analytics: 100 sessions, 3 key events, 80 daily users added up \(3 of 7 days held\)/)
  assert.match(mail, /Visits: 1 \(nothing was collected the period before\)/)
  assert.match(mail, /What moved: nothing to compare yet/)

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
})
