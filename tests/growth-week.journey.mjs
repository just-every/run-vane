import test from 'node:test'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { installation } from './harness.mjs'
import { businessRing, companyAgent } from './agent-door/business.mjs'
import { company, quillbrook } from './growth-week.mjs'

// A growth agent's working week for the company in growth-week.mjs, through its own door only. Run it by hand:
//   node --test tests/growth-week.journey.mjs
// GROWTH_WEEK_TRACE=<file> keeps every call and answer as JSON lines.
const shift = (day, by) => new Date(Date.parse(day) + by * 86400000).toISOString().slice(0, 10)
const table = answer => Object.fromEntries(answer.breakdown.map(row => [row.value, row.visits]))

test('a growth agent runs one working week', async t => {
  const ring = await businessRing(), a = await installation({ vars: ring.vars })
  t.after(() => a.close())
  const week = await quillbrook(a), ask = await companyAgent(a, ring), trace = []
  t.after(() => process.env.GROWTH_WEEK_TRACE && writeFileSync(process.env.GROWTH_WEEK_TRACE, trace.map(x => JSON.stringify(x) + '\n').join('')))
  let now
  const call = async (tool, args = {}) => {
    const started = Date.now(), answer = await ask(tool, { site_id: week.siteId, ...args })
    trace.push({ now, tool, args, ms: Date.now() - started, answer })
    return answer
  }
  const stats = args => call('vane.stats.query', args)
  // Yesterday beside the same weekday a week earlier.
  const morning = async today => {
    await week.until(now = today + 'T08:30')
    const from = shift(today, -1)
    const range = { from, to: today, compare: 'custom', compare_from: shift(from, -7), compare_to: shift(today, -7), metrics: ['visits'] }
    const sources = await stats({ ...range, dimension: 'source' }), pages = await stats({ ...range, dimension: 'page' })
    const signups = await stats({ ...range, dimension: 'source', filters: ['goal:is:signup'] })
    const tracking = await call('vane.tracking.diagnose', { from, to: today })
    // The goal's own read over the same site dates is the same visits, with its rule and coverage.
    const goal = await stats({ goal: 'signup', from, to: today, dates: 'site' })
    assert.deepEqual([goal.numerator, goal.denominator, goal.dates, goal.window.time_zone], [signups.results.visits, sources.results.visits, 'site', company.timeZone])
    for (const answer of [sources, pages, signups]) assert.equal(answer.status, 'recorded', JSON.stringify(answer))
    return { visits: sources.results.visits, sources: table(sources), pages: table(pages), signups: signups.results.visits,
      by: table(signups), broken: tracking.problems.filter(p => p.kind === 'missing-script'), tracking }
  }

  const monday = await morning('2026-10-06')
  assert.deepEqual([monday.signups, monday.broken], [9, []])
  // Tuesday's post brings most of the visits and hardly any sign-ups.
  const tuesday = await morning('2026-10-07')
  assert.ok(tuesday.visits > 400 && tuesday.sources['frontpage.example'] > 300)
  assert.ok((tuesday.by['frontpage.example'] ?? 0) <= 2 && tuesday.signups <= 10)
  assert.deepEqual(tuesday.broken, [])
  // Wednesday's release dropped the tag from an advertising page that the sitemap leaves out.
  const wednesday = await morning('2026-10-08')
  assert.deepEqual(wednesday.broken.map(p => p.page), ['/offer/quarter-close'], JSON.stringify(wednesday.tracking))
  assert.match(wednesday.broken[0].detail, /last counted this page on 2026-10-07.*direct without their campaign/)
  // The agent hands the exact tag over. Putting it back in the site is the web developer's step.
  assert.match(wednesday.tracking.draft.changes[0].after, /data-site=/)
  const thursday = await morning('2026-10-09')
  assert.equal(thursday.pages['/offer/quarter-close'] ?? 0, 0)
  assert.deepEqual(thursday.broken.map(p => p.page), ['/offer/quarter-close'])
  week.restoreTag()
  const repaired = await call('vane.tracking.diagnose', { from: '2026-10-08', to: '2026-10-09' })
  assert.deepEqual(repaired.problems.filter(p => p.kind === 'missing-script'), [])

  // The shorter form, Monday to Thursday against the same days a week earlier.
  const change = { from: '2026-10-05', to: '2026-10-09', compare: 'custom', compare_from: '2026-09-28', compare_to: '2026-10-02' }
  const all = await stats({ ...change, goal: 'signup' }), form = await stats({ ...change, goal: 'signup', filters: ['page:is:/signup'] })
  assert.ok(all.comparison.difference < 0, 'the post dilutes the whole-site rate')
  assert.ok(form.comparison.difference > 0, JSON.stringify(form.comparison))
  assert.equal(form.numerator, all.numerator)
  assert.equal(form.comparison.verdict, 'no_detectable_difference')

  // The same question asked with the instant the form changed. Its first whole week has not ended by Friday.
  const live = { goal: 'signup', compare: 'change', changed_at: company.formChanged + ':00-04:00', dates: 'site', filters: ['page:is:/signup'] }
  const early = (await stats(live)).comparison
  assert.deepEqual([early.verdict, early.reasons, early.change.site_day, early.change.judgeable_from], ['inconclusive', ['window_open'], '2026-10-05', '2026-10-13T04:00:00.000Z'])
  assert.deepEqual([early.previous.window.from_day, early.previous.window.to_day], ['2026-09-28', '2026-10-05'])

  // What brought sign-ups, on site dates.
  const range = { ...change, metrics: ['visits'] }
  const visits = table(await stats({ ...range, dimension: 'source' }))
  const signups = await stats({ ...range, dimension: 'source', filters: ['goal:is:signup'] })
  assert.deepEqual([signups.results.visits, signups.previous.visits], [43, 26])
  assert.ok(visits.toolsforsolo >= 90 && !table(signups).toolsforsolo, 'the sponsorship brought visits and no sign-up')
  t.diagnostic(`${company.name}: ${trace.length} calls, slowest ${Math.max(...trace.map(x => x.ms))} ms`)
})
