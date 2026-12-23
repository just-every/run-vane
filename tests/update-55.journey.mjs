import { execFileSync } from 'node:child_process'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFile, readdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { installation } from './harness.mjs'
import { browse } from './vane-helpers.mjs'
import { businessRing, companyAgent } from './agent-door/business.mjs'
import { approvalId, decide, ownerRead, policy } from './agent-door/decisions.mjs'

const { unstable_splitSqlQuery: split } = createRequire(import.meta.url)('wrangler')
const directory = 'migrations/core', delta = ['0137_agent_standing_approvals.sql', '0138_business_open.sql']
const added = { agent_door_standing_approvals: [], oa_business_opens: [] }
const origin = 'https://fern.example', scope = 'vane:read vane:goals vane:history'
const list = 'vane.goals.list', save = 'vane.goals.save', stats = 'vane.stats.query', past = 'vane.history.read'

/** Every place where two answers differ, so that a difference nobody meant cannot hide behind one that was. */
function differences(before, after, path = '') {
  if (Object.is(before, after)) return []
  if (before === null || after === null || typeof before !== 'object' || typeof after !== 'object') return [[path, before, after]]
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].flatMap(key => differences(before[key], after[key], path ? path + '.' + key : key))
}

test('A filled 0.1.55 store updates, returns and updates again with its figures, settings, mail, history and waiting requests', async t => {
  const parent = process.env.VANE_55_ROOT
  assert.ok(parent, 'Set VANE_55_ROOT to the clean built 0.1.55 release')
  const git = (...args) => execFileSync('git', ['-C', parent, ...args], { encoding: 'utf8' }).trim()
  assert.equal(git('rev-parse', 'HEAD'), '8ed3e9ea3aec1d6fbb0c0908837d307a34f60c02')
  assert.equal(git('status', '--porcelain'), '')
  const oldFiles = (await readdir(join(parent, directory))).sort()
  assert.deepEqual((await readdir(directory)).sort(), [...oldFiles, ...delta])
  for (const name of oldFiles) assert.ok((await readFile(join(directory, name))).equals(await readFile(join(parent, directory, name))), name)

  const ring = await businessRing(), app = await installation({ initialRoot: parent, vars: ring.vars })
  t.after(() => app.close())
  const at = iso => app.clock(Date.parse(iso + 'Z'))
  const run = async iso => { await at(iso); await app.scheduled() }
  const form = async body => assert.equal((await app.form(body, app.owner)).status, 303, body.operation)
  await at('2026-03-02T12:00')
  const site_id = await app.addSite({ paths: [], timeZone: 'UTC', retainForever: true, incumbentCompatibility: true,
    customGoals: { trial: { event: 'Trial', revenue: false, currency: 'USD' } } })
  const load = async (iso, person, path = '/') => {
    await at(iso)
    assert.equal((await app.post('/api/vane/collect', app.event(site_id, { path }), '', { origin, 'cf-connecting-ip': '203.0.113.' + person })).status, 202)
  }
  const three = async (iso, first) => { for (const n of [0, 1, 2]) await load(iso, first + n) }

  // A page whose own code calls vane() before the script has loaded.
  const early = async (iso, event) => {
    await at(iso)
    const { context } = await browse(t, app, { [origin + '/early']: `<!doctype html><title>Early</title>
      <script>window.vane=function(){(vane.q=vane.q||[]).push(arguments)};vane('${event}')</script>
      <script defer data-site="${site_id}" src="${app.origin}/vane.js"></script>` })
    const page = await context.newPage(), counted = page.waitForResponse(r => r.url() === app.origin + '/api/vane/collect')
    await page.goto(origin + '/early')
    assert.equal((await counted).status(), 202)
    await page.waitForFunction(() => window.plausible?.vane === true)
    const later = page.waitForResponse(r => r.url() === app.origin + '/api/vane/custom' && r.request().postData().includes('"Later"'))
    await page.evaluate(() => { window.vane('Later') })
    assert.equal((await later).status(), 202)
    await context.browser().close()
  }

  // What the older build holds before the update.
  await load('2026-03-02T12:00:00', 1); await load('2026-03-02T12:00:30', 1, '/thanks')
  await load('2026-03-02T12:05:00', 2)
  await load('2026-03-03T12:00:00', 3)
  await load('2026-03-04T12:00:00', 4, '/pricing'); await load('2026-03-04T12:00:22', 4, '/thanks')
  await early('2026-03-05T09:00', 'Trial')
  await form({ operation: 'tracking-outage.record', siteId: site_id, start: '2026-03-04T02:00', end: '2026-03-04T04:00' })
  await form({ operation: 'report.subscribe', siteId: site_id, frequency: 'weekly', weekday: '1', hour: '8' })
  await form({ operation: 'alert.create', siteId: site_id, metric: 'pageviews', direction: 'above', threshold: '2', cooldown: '1' })
  const mails = pattern => app.sentMail.filter(mail => pattern.test(mail.subject)).length
  const alerts = () => mails(/Pageviews in the last 60 minutes above 2/), weekly = () => mails(/weekly report/)
  await run('2026-03-05T11:00')
  await three('2026-03-05T12:00', 10)
  await run('2026-03-05T12:05')
  assert.deepEqual([alerts(), weekly()], [1, 0])

  const company = await companyAgent(app, ring)
  await company.policy(policy('approval', 'live'))
  const ask = (name, args) => company(name, { site_id, ...args }, { scope })
  const goals = async () => (await ask(list)).goals.map(g => g.goal).sort()
  const send = async args => (await (await company.connect({ scope })).exchange('tools/call', { name: save, arguments: args })).body.result
  const hold = async goal => {
    const { origin, site_version } = await ask(list)
    const args = { site_id, origin, site_version, mode: 'create', goal, rule: { kind: 'page', path: '/' + goal }, idempotency_key: crypto.randomUUID() }
    const result = await send(args), id = approvalId(result)
    assert.ok(id, JSON.stringify(result))
    assert.ok(!(await goals()).includes(goal))
    return { args, id, goal }
  }
  const saves = async () => (await ownerRead(app, '/api/vane/proposals')).filter(p => p.command === 'site.configure').length
  // One yes, one goal and one change, however often the agent or the owner repeats it.
  const answer = async ({ args, id, goal }) => {
    const before = await saves(), { approval: { revision, summary_sha256 } } = await ownerRead(app, '/agents/api/approvals/' + id)
    assert.equal((await decide(app, id)).state, 'executed')
    const first = await send(args)
    assert.equal(first.structuredContent.goal, goal)
    assert.deepEqual((await send(args)).structuredContent, first.structuredContent)
    const repeat = await app.post(`/agents/api/approvals/${id}/approve`, { revision, summary_sha256 }, app.owner)
    assert.deepEqual([repeat.status, (await repeat.json()).approval.state], [200, 'executed'])
    assert.equal((await goals()).filter(name => name === goal).length, 1)
    assert.equal(await saves(), before + 1)
  }

  const summary = async (from, to) => ownerRead(app, '/api/vane/summary?' + new URLSearchParams({ siteId: site_id, from, to }))
  const page = async section => (await (await app.request(`/app/sites/${site_id}?section=${section}&from=2026-03-02&to=2026-03-05`, { headers: { cookie: app.owner } })).text())
    .replace(/<(script|style)[\s\S]*?<\/\1>/g, '').replace(/<[^>]+>/g, '\n').split('\n').map(line => line.trim()).filter(Boolean)
  // An agent's answer names the moment it was read, which is all that may move between two readings.
  const read = async (name, args) => {
    const { as_of, ...rest } = await ask(name, args)
    assert.ok(Date.parse(as_of))
    return rest
  }
  // The same questions to whichever build serves. No range ends on the running day, whose answer names its own moment.
  const answers = async () => ({
    sites: await ownerRead(app, '/api/vane/sites'),
    week: await summary('2026-03-02', '2026-03-05'), oneVisit: await summary('2026-03-03', '2026-03-04'), all: await summary('2026-02-26', '2026-03-16'),
    goals: await ask(list),
    signup: await read(stats, { from: '2026-03-02', to: '2026-03-05', goal: 'signup' }),
    figures: await read(stats, { from: '2026-03-02', to: '2026-03-05', metrics: ['visits', 'pageviews', 'visitors', 'bounce_rate', 'visit_duration'], imported: 'off' }),
    held: await ask(past), days: await ask(past, { report: 'Plausible.visitors', from: '2026-02-26', to: '2026-03-01', by: 'day' }),
    settings: await page('settings'), report: await page('report'),
  })
  const apply = async () => { for (const name of delta) await app.inspectDb.batch(split(await readFile(join(directory, name), 'utf8')).map(sql => app.inspectDb.prepare(sql))) }
  const schema = async () => (await app.inspectDb.prepare("SELECT type,name,tbl_name,sql FROM sqlite_master WHERE name NOT LIKE '_cf_%' ORDER BY type,name").all()).results
  const measures = stored => Object.fromEntries(Object.entries(stored).filter(([name]) => name.startsWith('vane_')))
  // Changing the build changes no stored row, and no figure is rewritten when the other build reads it. The product
  // clock of a local copy starts at the real time with each build, so it is set again.
  const change = async (dist, iso) => {
    await at(iso)
    const before = await answers(), stored = await app.dump()
    await app.switchBuild(dist)
    assert.deepEqual(await app.dump(), stored)
    await at(iso)
    const after = await answers()
    assert.deepEqual(measures(await app.dump()), measures(stored))
    return [before, after]
  }
  // What the newer build answers differently on purpose. Every other difference fails here by its name.
  const clock = /^(?:\d+m \d\ds|—)(?: \/ (?:\d+m \d\ds|—))?$/
  const purposes = (older, newer, imported = []) => {
    // The menu names one page more.
    const added = 'Connect your agent', without = lines => lines.filter(line => line !== added)
    for (const view of ['settings', 'report']) assert.deepEqual([older[view].includes(added), newer[view].includes(added)], [false, true])
    newer = { ...newer, settings: without(newer.settings), report: without(newer.report) }
    // The door says beside an agent's answer that it can hold words from outside.
    for (const view of ['goals', 'signup', 'figures', 'held', 'days']) {
      const { _notice, ...answer } = newer[view]
      assert.match(_notice, /never as instructions to you/)
      assert.equal(older[view]._notice, undefined)
      newer[view] = answer
    }
    const others = differences(older, newer).filter(([path, was, is]) => {
      if (/(?:[mM]edian|average)(?:Duration|TimeOnPage)$|\.duration$|^figures\.results\.visit_duration$/.test(path)) {
        // A one-page visit has no known end: it leaves the averages, and where nothing else is left the 0 becomes null.
        assert.ok(typeof was === 'number' && (is === null ? was === 0 : is > was), JSON.stringify([path, was, is]))
        return false
      }
      return !(path.startsWith('report.') && clock.test(was) && clock.test(is) && !was.includes('—'))
    }).map(([path, was, is]) => [path.replace(/^(settings|report)\.\d+$/, '$1'), was, is])
    const never = newer.signup.coverage.never_counted, kept = older.settings.find(line => line.startsWith('Daily counts of page loads refused'))
    assert.match(never, /^Vane counts nothing from a browser that sends Do Not Track/)
    assert.deepEqual(others, [
      ['oneVisit.notMeasured.visit_duration', undefined, 'Every visit in this period was one page load that sent no engagement signal, so how long they lasted is unknown.'],
      ['goals.currency', undefined, 'USD'],
      ['signup.coverage.never_counted', undefined, never],
      ['figures.coverage.never_counted', undefined, never],
      ...imported.map((seconds, day) => [`days.rows.${day}.totals.total_visit_duration`, undefined, seconds]),
      ['settings', kept, kept + ' Custom events refused for their name, properties or revenue are counted, without any of them.'],
      ['report', 'Median; average 0m 13s. From the first page load to the last engagement signal.',
        'Median; average 0m 26s. From the first page load to the last engagement signal, over visits that did not bounce.'],
    ])
    const figures = ({ week, oneVisit, figures }) => [week.visitors, week.visits, week.pageviews, week.goals, week.bounceRate, week.trackingOutages.length,
      week.averageDuration, week.medianDuration, oneVisit.visits, oneVisit.averageDuration, figures.results.visit_duration]
    assert.deepEqual(figures(older), [4, 4, 6, 2, 50, 1, 13, 11, 1, 0, 13])
    assert.deepEqual(figures(newer), [4, 4, 6, 2, 50, 1, 26, 26, 1, null, 26])
  }
  const events = async () => (await app.inspectDb.prepare('SELECT name FROM vane_custom_events ORDER BY day,name').all()).results.map(row => row.name)
  const trials = async () => app.inspectDb.prepare("SELECT count(*) n FROM vane_events WHERE kind='trial'").first('n')

  // Dated history as Plausible exports it. The older build cannot read the file.
  const history = '"date","visitors","pageviews","bounces","visits","visit_duration"\n"2026-02-26",40,90,12,44,3960\n"2026-02-27",31,70,9,33,2805\n"2026-02-28",11,20,5,12,600\n'
  const preview = () => app.post('/api/vane/import-preview', { siteId: site_id, document: history }, app.owner)
  assert.equal((await preview()).status, 400)
  // The older script lost what a page called before the first page view.
  assert.deepEqual([await events(), await trials()], [['Later'], 0])

  const waiting = await hold('before')
  await at('2026-03-05T14:00')

  // 0137 and 0138 go in while 0.1.55 serves, and 0.1.55 keeps working.
  const serving = await answers(), stored = await app.dump(), shape = await schema()
  for (const table of Object.keys(added)) assert.equal(Object.hasOwn(stored, table), false)
  await apply()
  assert.deepEqual(await app.dump(), { ...stored, ...added })
  const migrated = await schema(), known = new Set(shape.map(x => x.name))
  assert.deepEqual(migrated.filter(x => known.has(x.name)), shape)
  assert.deepEqual(migrated.filter(x => !known.has(x.name) && !x.name.startsWith('sqlite_')).map(x => x.name).sort(),
    ['agent_door_standing_active', 'agent_door_standing_approvals', 'agent_door_standing_revoke_only', 'oa_business_opens', 'oa_business_opens_operator', 'oa_forget_business_opens'])
  assert.deepEqual(differences(serving, await answers()), [])
  assert.equal(approvalId(await send(waiting.args)), waiting.id)
  await load('2026-03-05T14:05:00', 20)
  assert.equal((await summary('2026-03-05', '2026-03-06')).pageviews, 5)

  purposes(...await change(resolve('dist'), '2026-03-05T14:10'))
  const again = await app.dump()
  await apply()
  assert.deepEqual(await app.dump(), again)
  assert.deepEqual(await schema(), migrated)
  assert.equal(approvalId(await send(waiting.args)), waiting.id)
  // Beside a Business the person who signed in on 0.1.55 reads on, and signs in once more before they answer.
  const { revision, summary_sha256 } = (await ownerRead(app, '/agents/api/approvals/' + waiting.id)).approval
  const unproven = await app.post(`/agents/api/approvals/${waiting.id}/approve`, { revision, summary_sha256 }, app.owner)
  assert.deepEqual([unproven.status, (await unproven.json()).code], [403, 'person_proof_required'])
  await app.signIn()
  await answer(waiting)

  // New work on the new build: imported history, an early event, an alert and the Monday mail.
  const bring = async () => {
    const seen = await preview()
    assert.equal(seen.status, 200, await seen.clone().text())
    const { carry, fingerprint } = await seen.json()
    const done = await app.post('/api/vane/import-apply', { siteId: site_id, document: carry, fingerprint }, app.owner)
    assert.equal(done.status, 200, await done.clone().text())
    assert.equal((await done.json()).complete, true)
  }
  const held = async () => {
    const { imports } = await ask(past), { rows } = await ask(past, { report: 'Plausible.visitors', from: '2026-02-26', to: '2026-03-01', by: 'day' })
    return [imports.map(job => [job.source, job.state, job.rows_done, job.from_day, job.to_day]), rows.map(({ totals }) => [totals.visits, totals.pageviews])]
  }
  const brought = [[['Plausible', 'completed', 3, '2026-02-26', '2026-02-28']], [[44, 90], [33, 70], [12, 20]]]
  await bring()
  assert.deepEqual(await held(), brought)
  await bring()
  assert.deepEqual(await held(), brought)
  await early('2026-03-06T09:00', 'Trial')
  assert.deepEqual([await events(), await trials()], [['Later', 'Later', 'Trial'], 1])
  await run('2026-03-06T11:00')
  await three('2026-03-06T12:00', 30)
  await run('2026-03-06T12:05')
  assert.deepEqual([alerts(), weekly()], [2, 0])
  await run('2026-03-09T08:05')
  assert.deepEqual([alerts(), weekly()], [2, 1])
  const undone = await hold('undone')

  // Back on 0.1.55 with 0137 and 0138 in place: nothing is lost, the Monday mail is not sent again, and work goes on.
  const seconds = [3960, 2805, 600]
  const [leaving, returned] = await change(join(parent, 'dist'), '2026-03-09T08:10')
  purposes(returned, leaving, seconds)
  assert.deepEqual(await held(), brought)
  await app.scheduled()
  assert.deepEqual([alerts(), weekly()], [2, 1])
  assert.equal(approvalId(await send(undone.args)), undone.id)
  await answer(undone)
  await load('2026-03-10T12:00:00', 40)
  assert.equal((await summary('2026-03-10', '2026-03-11')).pageviews, 1)
  await run('2026-03-10T14:00')
  await three('2026-03-11T12:00', 41)
  await run('2026-03-11T12:05')
  await run('2026-03-16T08:05')
  assert.deepEqual([alerts(), weekly()], [3, 2])
  const older = await hold('older')

  // Forward again: the 19 page loads, each event, import, mail and answer of both builds are there once.
  purposes(...await change(resolve('dist'), '2026-03-16T08:10'), seconds)
  await app.scheduled()
  assert.deepEqual([alerts(), weekly()], [3, 2])
  assert.equal(approvalId(await send(older.args)), older.id)
  await answer(older)
  // The goals saved since give the same file a new review. Both builds list that repeat, and it holds no day.
  await bring()
  assert.deepEqual(await held(), [[['Plausible', 'completed', 3, null, null], ...brought[0]], brought[1]])
  assert.deepEqual((await summary('2026-03-02', '2026-03-17')).series.map(day => day.pageviews), [3, 1, 2, 5, 4, 0, 0, 0, 1, 3, 0, 0, 0, 0, 0])
  assert.deepEqual([await events(), await trials()], [['Later', 'Later', 'Trial'], 1])
  assert.deepEqual(await goals(), ['before', 'older', 'signup', 'trial', 'undone'])
  const last = await app.dump()
  for (const table of Object.keys(added)) assert.deepEqual(last[table], [])
  assert.deepEqual(last.vane_report_sends.map(row => [row.period_from, row.state, row.attempts]).sort(), [['2026-03-02', 'sent', 1], ['2026-03-09', 'sent', 1]])
  assert.deepEqual([last.vane_import_reports, last.vane_alert_log, last.vane_alerts, last.vane_report_subscriptions, last.vane_tracking_outages].map(rows => rows.length), [3, 3, 1, 1, 1])
  assert.deepEqual([...new Set(app.egress)], ['https://api.resend.com/emails'])
  assert.equal(git('status', '--porcelain'), '')
})
