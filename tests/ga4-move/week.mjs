import assert from 'node:assert/strict'
import { company, googleDay, shift } from './company.mjs'
import * as files from './exports.mjs'

/** Five working days, Monday 9 to Friday 13 November, doing what these people did in Google Analytics. */
export async function workingWeek(log, { site_id, google }, { until, mail, googleSees }) {
  log.phase('week')
  const lastYear = day => shift(day, -364), answers = {}
  const stats = args => log.call('vane.stats.query', { site_id, ...args })
  const history = args => log.call('vane.history.read', { site_id, ...args })

  // Monday. Teresa reads the report on a phone: last week, the week before, the same week last year.
  await until('2026-11-09T08:10')
  const letter = await mail()
  answers.mail = letter.text
  const week = { from: '2026-11-02', to: '2026-11-09' }, then = { from: lastYear(week.from), to: lastYear(week.to) }
  assert.deepEqual([then.from, new Date(then.from).getUTCDay()], ['2025-11-03', 1])
  const monday = await stats({ ...week, compare: 'custom', compare_from: then.from, compare_to: then.to })
  const [past] = monday.imported_history.compared, own = [0, 1, 2, 3, 4, 5, 6].map(n => googleDay(shift(then.from, n)))
  assert.deepEqual([past.totals.sessions, past.days_held], [own.reduce((n, d) => n + d.sessions, 0), 7])
  assert.equal(monday.previous.visits, null) // Vane itself saw nothing a year ago
  assert.match(letter.text, new RegExp(`Same week last year, 2025-11-03 to 2025-11-09, from Google Analytics: ${past.totals.sessions} sessions`))
  assert.match(letter.text, /nothing was collected the period before/)
  answers.channels = { now: await stats({ ...week, dimension: 'channel', metrics: ['visits'] }), then: await history({ from: '2026-10-26', to: '2026-11-02', report: 'GA4.sessionPrimaryChannelGroup' }) }

  // Duarte sends Google's week, to see whether the two products agree. Google has since corrected its last two days.
  const corrected = day => day >= company.moveDay ? googleSees(day) : { ...googleDay(day), sessions: googleDay(day).sessions + 1 }
  const late = await log.call('vane.history.preview', { site_id, document: files.daily('2026-10-31', week.to, corrected), ga4: google })
  assert.equal(late.error, 'import_changed_rows_require_undo')
  for (const document of [files.daily(week.from, week.to, googleSees), files.events(week.from, week.to, googleSees)]) {
    const seen = await log.call('vane.history.preview', { site_id, document, ga4: google })
    assert.equal(seen.days_vane_also_collected.count, 7, JSON.stringify(seen))
    const step = await log.write('vane.history.apply', { site_id, document, ga4: google, fingerprint: seen.fingerprint })
    assert.equal(step.complete, true, JSON.stringify(step))
  }
  answers.beside = await history({ ...week, side_by_side: true })
  assert.equal(answers.beside.common_days, 7)
  // Google's week beside Vane's never moves Vane's own figures.
  assert.deepEqual((await stats(week)).results, monday.results)

  // Tuesday. Farol Digital asks how last summer's sale did, under all three spellings, and what to call the next one.
  await until('2026-11-10T09:00')
  const summer = await history({ from: '2025-06-01', to: '2025-09-01', report: 'GA4.sessionCampaignName_sessionSourceMedium' })
  answers.summer = summer.rows
  assert.equal(summer.rows.filter(r => /^summer[_-]?sale$/i.test(r.label.sessionCampaignName)).length, 3)
  log.typed('Three campaign spellings added up by the agent')
  answers.yesterday = await stats({ from: '2026-11-09', to: '2026-11-10', compare: 'custom', compare_from: '2026-11-02', compare_to: '2026-11-03' })

  // Wednesday. The gift-card letter goes out at ten.
  await until('2026-11-11T18:00')
  answers.letter = await stats({ from: '2026-11-11', to: '2026-11-12', dimension: 'utm_campaign', metrics: ['visits'] })
  // Thursday. Which spelling brought gift cards, and what the same days brought last year.
  await until('2026-11-12T09:00')
  answers.gifts = await stats({ goal: 'gift_card_purchase', from: '2026-11-11', to: '2026-11-12', dates: 'site', dimension: 'utm_campaign' })
  answers.giftsLastYear = await history({ from: lastYear('2026-11-11'), to: lastYear('2026-11-12'), report: 'GA4.eventName', by: 'day' })
  // Friday. Duarte plans the December rota from last December, week by week.
  await until('2026-11-13T17:00')
  answers.december = await history({ from: '2025-12-01', to: '2026-01-05', report: 'GA4.eventName', by: 'week' })
  assert.equal(answers.december.rows.filter(r => r.label.eventName === 'gift_card_purchase').length, 5)
  answers.diagnosis = await log.call('vane.tracking.diagnose', { site_id, from: '2026-11-09', to: '2026-11-13' })
  answers.goals = await Promise.all(['purchase', 'generate_lead', 'newsletter_signup', 'phone_click', 'gift_card_purchase'].map(goal => stats({ goal, from: '2026-11-09', to: '2026-11-13', dates: 'site' })))
  return answers
}
