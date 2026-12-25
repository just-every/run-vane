import test from 'node:test'
import assert from 'node:assert/strict'
import { installation } from './harness.mjs'
import { businessRing, companyAgent } from './agent-door/business.mjs'

// The true record is written here first: who opened which hostname, when. Only the page loads whose tag still worked are
// sent to the product, so a lost tag and a quiet hour look the same to it, as they do in life.
const zone = 'Europe/Amsterdam', www = 'https://fern.example', shop = 'https://shop.fern.example'
const at = (day, hour) => Date.parse(`${day}T00:00Z`) + (hour - 1) * 3600000 // Amsterdam is UTC+1 until 29 March 2026.
const plain = text => String(text).replaceAll('\u200b', '').replace(/[\u202f\u00a0]/g, ' ')
const workdays = (from, to) => { const days = []; for (let d = Date.parse(from); d <= Date.parse(to); d += 86400000) if (![0, 6].includes(new Date(d).getUTCDay())) days.push(new Date(d).toISOString().slice(0, 10)); return days }

function recorder(a, siteId) {
  let seen = 0
  const load = async (origin, path = '/', ip = `198.51.${100 + (++seen >> 8)}.${seen & 255}`) => {
    const response = await a.post('/api/vane/collect', a.event(siteId, { path }), '', { origin, 'cf-connecting-ip': ip })
    assert.equal(response.status, 202, await response.text())
  }
  // `each` visitors open every hostname each half hour from 9:00 to 18:00, unless `lost` says the tag was gone there.
  const half = async (day, hour, origins, each, lost = () => false) => {
    await a.clock(at(day, hour) + 60000)
    await Promise.all(origins.filter(origin => !lost(origin, hour)).flatMap(origin => Array.from({ length: each }, () => load(origin))))
  }
  const day = async (date, origins, each, lost) => { for (let hour = 9; hour < 18; hour += 0.5) await half(date, hour, origins, each, lost) }
  return { load, half, day }
}

test('A hostname lost for four hours of a normal day is named once in the hourly warning, in the daily one held by quiet hours and in the reports, and the outage can be corrected with a note', async t => {
  const a = await installation()
  t.after(() => a.close())
  await a.clock(at('2026-03-02', 8))
  const site = await a.addSite({ paths: [], goals: {}, origins: [shop], timeZone: zone, publicReports: ['totals'] }), { load, half, day } = recorder(a, site)
  const act = async (operation, fields, status = 303) => { const r = await a.form({ operation, siteId: site, ...fields }, a.owner); assert.equal(r.status, status, await r.clone().text()); return r }
  await act('alert.create', { metric: 'pageviews', direction: 'below', threshold: '2', cooldown: '6', quietFrom: '19:00', quietTo: '08:00' })
  await act('alert.create', { metric: 'silent-site', cooldown: '6', quietFrom: '18:00', quietTo: '10:30' })
  await act('report.subscribe', { frequency: 'daily', weekday: '1', hour: '8' })
  for (const date of workdays('2026-03-02', '2026-03-16')) {
    await day(date, [www, shop], 2)
    await a.scheduled()
  }
  const mails = pattern => a.sentMail.filter(m => pattern.test(m.subject)), all = /page loads? from|Tracking health|Pageviews in the last/
  assert.deepEqual(mails(all).map(m => m.subject), [], 'two weeks of ordinary days raise nothing')

  // Tuesday 17 March: the shop's tag is gone from 11:00 to 15:00. The rest of the site keeps the whole-site figure up.
  const lost = (origin, hour) => origin === shop && hour >= 11 && hour < 15, heard = []
  for (let hour = 9; hour < 18; hour += 0.5) {
    await half('2026-03-17', hour, [www, shop], 2, lost)
    await a.scheduled()
    if (mails(all).length && !heard.length) heard.push(hour)
  }
  const [hourly, ...again] = mails(all)
  assert.equal(plain(hourly.subject), 'Fern Studio: No page loads from shop.fern.example')
  assert.deepEqual(again, [], 'the same silence is told once')
  assert.ok(heard[0] > 11 && heard[0] < 15, `told while it lasted, at ${heard[0]}`)
  assert.match(plain(hourly.text), /No page load arrived from shop\.fern\.example since Mar 17, 10:45 AM GMT\+1, when about \d+ visitors usually arrive\. The rest of the site was counted in that time\. Its tag may be missing/)
  assert.deepEqual((await a.dump()).vane_follow_items.map(i => i.title), ['No page loads from shop.fern.example'])

  // The daily check runs at 9:00, inside quiet hours that end at 10:30. It is told after them, and once.
  for (const hour of [9.1, 10, 10.4]) { await a.clock(at('2026-03-18', hour)); await a.scheduled() }
  assert.equal(mails(/Tracking health/).length, 0, 'quiet hours hold it')
  for (const hour of [10.6, 10.7, 13]) { await a.clock(at('2026-03-18', hour)); await a.scheduled() }
  assert.deepEqual(mails(/Tracking health/).map(m => plain(m.subject)), ['Fern Studio: Tracking health: no page loads for part of a day from shop.fern.example'])
  assert.match(plain(mails(/Tracking health/)[0].text), /shop\.fern\.example on 2026-03-17 from 10:45 to 15:00, when about 1[0-9] visitors usually arrive \(Europe\/Amsterdam\)\. The rest of the site was counted in that time/)

  // The report of that day marks its change where it stands, and says why below.
  const daily = plain(mails(/daily report, 2026-03-17/)[0].text)
  assert.match(daily, /Visits: 56 \(-22\.2% from 72; some visits may be missing, see below\)/)
  assert.match(daily, /No page load arrived from shop\.fern\.example on 2026-03-17 from 10:45 to 15:00.*either a very quiet time or a lost tag/)
  const page = async (path, cookie = a.owner) => plain(await (await a.request(path, { headers: { cookie } })).text())
  const report = `/app/sites/${site}?from=2026-03-17&to=2026-03-18`
  assert.match(await page(report), /data-period-notes.*shop\.fern\.example on 2026-03-17 from 10:45 to 15:00/s)
  assert.match(await page(report), /some visits may be missing/)
  // A public page tells nobody outside the team that something only looks wrong.
  const open = `/stats/${site}?from=2026-03-17&to=2026-03-18`
  assert.doesNotMatch(await page(open, ''), /shop\.fern\.example|data-period-notes/)

  // The owner records it, first with a wrong end, then corrects it. The report says it as a fact from then on.
  await act('tracking-outage.record', { start: '2026-03-17T11:00', end: '2026-03-17T16:00', clock: 'site', note: 'Theme update by Robin' })
  await act('tracking-outage.record', { start: '2026-03-17T11:00', end: '2026-03-17T16:00', clock: 'site' }, 409)
  const [outage] = (await a.dump()).vane_tracking_outages
  await act('tracking-outage.correct', { id: outage.id, start: '2026-03-17T16:00', end: '2026-03-17T11:00', clock: 'site' }, 400)
  await act('tracking-outage.correct', { id: 'another', start: '2026-03-17T11:00', end: '2026-03-17T15:00', clock: 'site' }, 404)
  await act('tracking-outage.correct', { id: outage.id, start: '2026-03-17T10:45', end: '2026-03-17T15:00', clock: 'site', note: 'Theme update by Robin, put back at 15:00' })
  const member = await a.invite('member@example.test', 'member')
  assert.equal((await a.form({ operation: 'tracking-outage.correct', siteId: site, id: outage.id, start: '2026-03-17T10:45', end: '2026-03-17T12:00', clock: 'site' }, member)).status, 403)
  const kept = await a.dump()
  assert.deepEqual(kept.vane_tracking_outages.map(o => [o.start_at, o.end_at, o.note]), [[at('2026-03-17', 10.75), at('2026-03-17', 15), 'Theme update by Robin, put back at 15:00']])
  assert.match(kept.vane_audit.find(e => e.action === 'tracking-outage.correct').detail, /2026-03-17T10:00Z to 2026-03-17T15:00Z became 2026-03-17T09:45Z to 2026-03-17T14:00Z, note changed$/)
  assert.doesNotMatch(JSON.stringify(kept.vane_audit), /Robin/, 'the audit history says that a note changed, not what it says')
  for (const html of [await page(report), await page(open, '')]) {
    assert.match(html, /Tracking outage on record in this period: Mar 17, 2026, 10:45 AM GMT\+1 – Mar 17, 2026, 3:00 PM GMT\+1/)
    assert.doesNotMatch(html, /Robin|usually arrive/)
  }
  assert.match(await page(report), /not like for like/)
  assert.match(await page(`/app/sites/${site}?section=settings`), /Theme update by Robin, put back at 15:00/)

  // One machine makes a good day. The mail says so in numbers, names nobody and does not claim to know what it was.
  await day('2026-03-18', [www, shop], 2, (_, hour) => hour < 13.5)
  for (let n = 0; n < 60; n++) await load(www, '/prices', '203.0.113.9')
  await a.clock(at('2026-03-19', 8.1))
  await a.scheduled()
  const busy = plain(mails(/daily report, 2026-03-18/)[0].text)
  assert.match(busy, /One visitor made a large part of the page loads: 60 of 96 on 2026-03-18\. .*Vane cannot tell which\./)
  assert.match(busy, /Pageviews: 96 \(.*, and one visitor made a large part, see below\)/)
  assert.doesNotMatch(busy, /Visitors: .*one visitor/, 'one visitor hardly moves the count of visitors')
  assert.doesNotMatch(busy, /203\.0\.113/)
  assert.match(busy, /Tracking outage on record in the period before: .*What was missed is unknown/)
  assert.doesNotMatch(a.sentMail.map(m => m.text).join('\n'), /Robin/)
})

test('A small firm: 50 of 66 page views are not a quiet day in the daily and weekly report, a loss of two days stays one, and a quiet day or Sunday is not a loss', async t => {
  const a = await installation()
  t.after(() => a.close())
  const app = 'https://app.fern.example'
  await a.clock(at('2026-03-02', 8))
  const site = await a.addSite({ paths: [], goals: {}, origins: [app], timeZone: zone }), { load } = recorder(a, site)
  for (const [frequency, hour] of [['daily', '8'], ['weekly', '8']]) assert.equal((await a.form({ operation: 'report.subscribe', siteId: site, frequency, weekday: '1', hour }, a.owner)).status, 303)
  // A working day has 66 page views: 18 visitors on the website and 15 in the app, each with two. A Sunday has three visitors
  // on the website, and one in the app who reads six pages.
  const day = async (date, { website = 18, inApp = 15, pages = 2, lost = () => false } = {}) => {
    let counted = 0
    const visits = [[www, website], [app, inApp]].flatMap(([origin, n]) => Array.from({ length: n }, (_, i) => ({ origin, i, hour: 9 + (i + 0.5) * 9 / n }))).sort((x, y) => x.hour - y.hour)
    for (const { origin, i, hour } of visits) {
      if (origin === app && lost(hour)) continue
      await a.clock(at(date, hour))
      for (let n = 0; n < pages; n++, counted++) await load(origin, n ? '/more' : '/', `198.51.${origin === app ? 1 : 2}.${i + 1}`)
    }
    return counted
  }
  const morning = async date => { await a.clock(at(date, 8.1)); await a.scheduled() }
  const report = (kind, date) => plain(a.sentMail.find(m => m.subject.includes(`${kind} report, ${date}`)).text)
  for (const date of ['2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05', '2026-03-06', '2026-03-07', '2026-03-08', '2026-03-09', '2026-03-10', '2026-03-11', '2026-03-12', '2026-03-13', '2026-03-14']) {
    await morning(date)
    await day(date, [0, 6].includes(new Date(date).getUTCDay()) ? { website: 3, inApp: 1, pages: 6 } : {})
  }
  await morning('2026-03-15')
  await day('2026-03-15', { website: 3, inApp: 0, pages: 6 })
  await morning('2026-03-16')
  assert.doesNotMatch(report('daily', '2026-03-15'), /No page load arrived/, 'the one visitor of a Sunday may stay away')
  assert.equal(await day('2026-03-16'), 66)
  // A day at two thirds, everywhere and all day, is only quiet.
  await morning('2026-03-17')
  assert.equal(await day('2026-03-17', { website: 12, inApp: 10 }), 44)
  await morning('2026-03-18')
  assert.doesNotMatch(report('daily', '2026-03-17'), /No page load arrived|may be missing/)
  // The app loses its tag from 11:00 until 16:00: 50 are counted of 66.
  assert.equal(await day('2026-03-18', { lost: hour => hour > 11 && hour < 15.9 }), 50)
  await morning('2026-03-19')
  const named = /No page load arrived from app\.fern\.example on 2026-03-18 from 1[01]:\d\d to 1[56]:\d\d, when about \d+ visitors usually arrive/
  assert.match(report('daily', '2026-03-18'), /Pageviews: 50 \(.*some visits may be missing, see below\)/)
  assert.match(report('daily', '2026-03-18'), named)
  // The whole site is gone on Thursday and Friday. The second empty day is no more usual than the first.
  await morning('2026-03-20')
  await morning('2026-03-21')
  for (const date of ['2026-03-19', '2026-03-20']) assert.match(report('daily', date), new RegExp(`No page load arrived from the whole site on ${date} from 00:00 to 24:00`))
  await morning('2026-03-23')
  assert.match(report('weekly', '2026-03-16'), named, 'the week does not drop what the day has named')
})

test('A new site, a quiet one and a first weekend raise no warning, and a first day is said to be a part of one', async t => {
  const a = await installation()
  t.after(() => a.close())
  await a.clock(at('2026-03-02', 12))
  const site = await a.addSite({ paths: [], goals: {}, origins: [shop], timeZone: zone }), { load, half } = recorder(a, site)
  for (const fields of [{ metric: 'pageviews', direction: 'below', threshold: '0' }, { metric: 'silent-site' }, { metric: 'silent-page' }]) {
    if (fields.threshold === '0') fields.threshold = '1'
    assert.equal((await a.form({ operation: 'alert.create', siteId: site, cooldown: '6', quietFrom: '18:00', quietTo: '09:00', ...fields }, a.owner)).status, 303)
  }
  assert.equal((await a.form({ operation: 'report.subscribe', siteId: site, frequency: 'weekly', weekday: '1', hour: '9' }, a.owner)).status, 303)
  // The shop is for offices: six visitors on a working day, none on Saturday and Sunday. The other hostname has a few on
  // every day. Counting began at noon on Monday 2 March.
  const loads = async (date, from = 9) => {
    for (const hour of [9.5, 11, 12.5, 14, 15.5, 17]) if (hour >= from) {
      await half(date, hour, new Date(date).getUTCDay() % 6 ? [www, shop] : [www], 1)
      await a.scheduled()
    }
  }
  await loads('2026-03-02', 12)
  for (let day = 3; day <= 9; day++) await loads(`2026-03-${String(day).padStart(2, '0')}`)
  await load(www)
  const alerts = a.sentMail.filter(m => /Tracking health|No page loads/.test(m.subject))
  assert.deepEqual(alerts.map(m => m.subject), [])
  const weekly = plain(a.sentMail.find(m => /weekly report/.test(m.subject)).text)
  assert.match(weekly, /The first day Vane counted is 2026-03-02, which can be only part of a day\./)
  assert.doesNotMatch(weekly, /No page load arrived|One visitor/)
  // The week after compares with the one counting began in.
  for (let day = 10; day <= 15; day++) await loads(`2026-03-${day}`)
  await a.clock(at('2026-03-16', 9.1))
  await a.scheduled()
  const second = plain(a.sentMail.filter(m => /weekly report/.test(m.subject)).at(-1).text)
  assert.match(second, /Counting began on 2026-03-02, in the period before\. That period is not a whole one/)
  assert.match(second, /Visits: \d+ \(\+[\d.]+% from \d+; not like for like, see below\)/)
  assert.doesNotMatch(second, /No page load arrived|One visitor/)
  assert.deepEqual(a.sentMail.filter(m => /Tracking health|No page loads/.test(m.subject)).map(m => m.subject), [])
})

test('A shop taken out of use does not mute the warning about the whole site, announced maintenance raises none, and an agent and a chat channel read a low day with its reason', async t => {
  const ring = await businessRing(), a = await installation({ vars: ring.vars })
  t.after(() => a.close())
  await a.clock(at('2026-03-02', 8))
  const site = await a.addSite({ paths: [], goals: {}, origins: [shop], timeZone: zone }), { day } = recorder(a, site)
  const act = async (operation, fields) => { const r = await a.form({ operation, siteId: site, ...fields }, a.owner); assert.equal(r.status, 303, await r.clone().text()) }
  const chat = []
  a.fixtureSites['https://workflow.example'] = async request => { chat.push(plain((await request.json()).attachments[0].content.body[0].text)); return new Response(null, { status: 202 }) }
  await act('chat.teams.connect', { label: 'Team', endpoint: 'https://workflow.example/hook' })
  await act('chat.schedule', { connectionId: (await a.dump()).vane_chat_connections[0].id, frequency: 'daily', weekday: '1', hour: '8' })
  await act('alert.create', { metric: 'silent-site', cooldown: '6' })
  await act('maintenance.add', { kind: 'once', day: '2026-03-10', from: '11:00', to: '15:00' })
  // An announced hour inside a longer loss does not hide the loss.
  await act('maintenance.add', { kind: 'once', day: '2026-03-17', from: '12:00', to: '13:00' })
  const lost = (date, origin, hour) => date === '2026-03-10' ? hour >= 11 && hour < 15 : origin === shop && date >= '2026-03-12' || date === '2026-03-17' && hour >= 11 && hour < 16
  const warned = {}
  for (const date of workdays('2026-03-02', '2026-03-19')) {
    const before = a.sentMail.length
    await a.clock(at(date, 9.1))
    await a.scheduled()
    const found = a.sentMail.slice(before).filter(m => /Tracking health/.test(m.subject))
    if (found.length) warned[date] = found.map(m => plain(m.text))
    await day(date, [www, shop], 2, (origin, hour) => lost(date, origin, hour))
  }
  assert.deepEqual(Object.keys(warned), ['2026-03-13', '2026-03-18'], 'the shop once, then the whole site once, and nothing for the maintenance')
  assert.match(warned['2026-03-13'][0], /No page load arrived from shop\.fern\.example on 2026-03-12 from 00:00 to 24:00/)
  assert.match(warned['2026-03-18'][0], /the whole site on 2026-03-17 from 10:45 to 16:00/)

  const call = await companyAgent(a, ring), read = (from, to) => call('vane.stats.query', { site_id: site, from, to, metrics: ['pageviews'] })
  const low = await read('2026-03-17', '2026-03-18')
  assert.equal(low.status, 'partial')
  assert.ok(low.reasons.includes('hours_silent'))
  assert.match(low.coverage.silent_times.join(' '), /the whole site on 2026-03-17 from 10:45 to 16:00/)
  // Announced hours are named as what they were, and not as a tag that may be lost.
  assert.match((await read('2026-03-10', '2026-03-11')).coverage.silent_times.join(' '), /the whole site on 2026-03-10 from 10:45 to 15:00, when about \d+ visitors usually arrive\. That is the maintenance time entered in Settings/)
  assert.deepEqual((await call('vane.tracking.diagnose', { site_id: site, from: '2026-03-10', to: '2026-03-11', page_limit: 1 })).problems.filter(p => p.kind === 'silent-hours'), [], 'the diagnosis looks for faults')
  const whole = await read('2026-03-05', '2026-03-06')
  assert.deepEqual([whole.status, whole.reasons, whole.coverage.silent_times], ['recorded', [], undefined])
  assert.ok((await call('vane.stats.query', { site_id: site, from: '2026-03-17', to: '2026-03-18', dimension: 'funnel', steps: ['/', '/more'] })).reasons.includes('hours_silent'))
  const said = date => chat.find(text => text.includes(`report ${date} to ${date}`))
  assert.match(said('2026-03-17'), /Some visits may be missing in one of the two periods\. Open Vane before you compare\./)
  assert.doesNotMatch(said('2026-03-06'), /may be missing|like for like/)

  // An agent sees whether the owner was told. The shop was closed on purpose: once the owner takes its address out of the
  // site, reports no longer name it and only the diagnosis still says why nothing arrives from there.
  const diagnose = () => call('vane.tracking.diagnose', { site_id: site, from: '2026-03-12', to: '2026-03-19', page_limit: 1 }), found = await diagnose()
  assert.deepEqual(found.alerts.map(x => [x.alert, x.last_sent_at.slice(0, 10)]), [['Tracking health: the site stops sending page loads', '2026-03-18']])
  assert.match(found.alerts[0].last_outcome, /email accepted by the mail provider for one person/)
  assert.match(found.problems.find(p => p.kind === 'silent-hostname').detail, /shop\.fern\.example on 2026-03-12.* If it was closed on purpose, the owner can take it out of Extra allowed origins/)
  const closing = async () => { const day = await read('2026-03-12', '2026-03-13'); return (day.coverage.silent_times ?? []).join(' ') }
  assert.match(await closing(), /shop\.fern\.example on 2026-03-12/)
  const { name, origin, config_json } = (await a.dump()).vane_sites[0], { origins, ...config } = JSON.parse(config_json)
  assert.deepEqual(origins, [shop])
  const proposed = await (await a.post('/api/vane/commands', { command: 'site.configure', input: { siteId: site, name, origin, config } }, a.owner)).json()
  await act('proposal.approve', { id: proposed.id })
  assert.equal(await closing(), '')
  assert.match((await diagnose()).problems.find(p => p.kind === 'silent-hostname').detail, /shop\.fern\.example on 2026-03-12.*not among the site's allowed origins, so Vane refuses page loads from it/)
})

test('When one address loses its tag hours before the rest, the report gives the hours of both', async t => {
  const ring = await businessRing(), a = await installation({ vars: ring.vars })
  t.after(() => a.close())
  await a.clock(at('2026-03-02', 8))
  const site = await a.addSite({ paths: [], goals: { opened: '/' }, origins: [shop], timeZone: zone }), { day } = recorder(a, site)
  for (const date of workdays('2026-03-02', '2026-03-12')) await day(date, [www, shop], 2, (origin, hour) => date === '2026-03-12' && hour >= (origin === www ? 11 : 14) && hour < 17)
  await a.clock(at('2026-03-13', 9))
  const call = await companyAgent(a, ring), read = await call('vane.stats.query', { site_id: site, from: '2026-03-12', to: '2026-03-13', metrics: ['pageviews'] })
  assert.match(read.coverage.silent_times.join(' '), /the whole site on 2026-03-12 from 13:45 to 17:00 \(fern\.example from 10:45 to 17:00\), when about \d+ visitors usually arrive/)
  // Maintenance explains the hours of the whole site, and not those the address had lost before it.
  assert.equal((await a.form({ operation: 'maintenance.add', siteId: site, kind: 'once', day: '2026-03-12', from: '14:00', to: '17:00' }, a.owner)).status, 303)
  const planned = (await call('vane.stats.query', { site_id: site, from: '2026-03-12', to: '2026-03-13', metrics: ['pageviews'] })).coverage.silent_times
  assert.equal(planned.length, 2)
  assert.match(planned[0], /the whole site on 2026-03-12 from 13:45 to 17:00, .*That is the maintenance time/)
  assert.match(planned[1], /fern\.example on 2026-03-12 from 10:45 to 17:00, .*a lost tag.*write a note on the chart/)
  // A goal says the same beside its count, so no two periods are judged by it.
  const goal = await call('vane.stats.query', { site_id: site, goal: 'opened', from: '2026-03-12', to: '2026-03-13', dates: 'site', compare: 'custom', compare_from: '2026-03-11', compare_to: '2026-03-12' })
  assert.match(goal.reasons.find(r => r.code === 'hours_silent').detail, /arrived from fern\.example on 2026-03-12 from 10:45 to 17:00/)
  assert.ok(goal.reasons.some(r => r.code === 'maintenance'))
  assert.equal(goal.comparison.verdict, 'inconclusive')
  // Work that ran over, with the rest on record as an outage, leaves nothing to ask about.
  assert.equal((await a.form({ operation: 'tracking-outage.record', siteId: site, start: '2026-03-12T10:30', end: '2026-03-12T14:00', clock: 'site' }, a.owner)).status, 303)
  assert.deepEqual((await call('vane.stats.query', { site_id: site, from: '2026-03-12', to: '2026-03-13', metrics: ['pageviews'] })).coverage.silent_times.filter(text => /lost tag/.test(text)), [])
})

test('An address the owner closed raises no alarm, and what it lost while it was in use stays named', async t => {
  const ring = await businessRing(), a = await installation({ vars: ring.vars })
  t.after(() => a.close())
  await a.clock(at('2026-03-02', 8))
  const site = await a.addSite({ paths: [], goals: {}, origins: [shop], timeZone: zone }), { half, day } = recorder(a, site)
  const act = async (operation, fields) => { const r = await a.form({ operation, siteId: site, ...fields }, a.owner); assert.equal(r.status, 303, await r.clone().text()) }
  await act('alert.create', { metric: 'silent-site', cooldown: '6' })
  await act('alert.create', { metric: 'pageviews', direction: 'below', threshold: '1', cooldown: '1', quietFrom: '18:00', quietTo: '09:00' })
  const morning = async date => { const before = a.sentMail.length; await a.clock(at(date, 9.1)); await a.scheduled(); return a.sentMail.slice(before).filter(m => !/Follow-up/.test(m.subject) && /shop\.fern\.example/.test(plain(m.text))) }
  // The shop loses its tag on the 11th. On the 17th it closes at eleven, and the owner takes its address out the same day.
  for (const date of workdays('2026-03-02', '2026-03-16')) {
    assert.equal((await morning(date)).length, date === '2026-03-12' ? 1 : 0, date)
    await day(date, [www, shop], 2, origin => origin === shop && date === '2026-03-11')
  }
  const before = a.sentMail.length
  for (let hour = 9; hour < 18; hour += 0.5) {
    await half('2026-03-17', hour, [www, shop], 2, origin => origin === shop && hour >= 11)
    if (hour === 11.5) {
      const { name, origin, config_json } = (await a.dump()).vane_sites[0], { origins, ...config } = JSON.parse(config_json)
      const proposed = await (await a.post('/api/vane/commands', { command: 'site.configure', input: { siteId: site, name, origin, config } }, a.owner)).json()
      await act('proposal.approve', { id: proposed.id })
    }
    if (hour >= 12) await a.scheduled()
  }
  assert.deepEqual(a.sentMail.slice(before).map(m => m.subject).filter(subject => !/Follow-up/.test(subject)), [], 'the hourly alert knows that the address is closed')
  assert.deepEqual(await morning('2026-03-18'), [], 'and so does the daily check')
  const call = await companyAgent(a, ring), silent = async (from, to) => ((await call('vane.stats.query', { site_id: site, from, to, metrics: ['pageviews'] })).coverage.silent_times ?? []).join(' ')
  assert.equal(await silent('2026-03-17', '2026-03-18'), '')
  assert.match(await silent('2026-03-11', '2026-03-12'), /shop\.fern\.example on 2026-03-11/)
  assert.deepEqual((await call('vane.tracking.diagnose', { site_id: site, from: '2026-03-09', to: '2026-03-18', page_limit: 1 })).problems.filter(p => /shop\.fern\.example/.test(p.detail)).map(p => [p.kind, /2026-03-11/.test(p.detail), /refuses page loads/.test(p.detail)]), [['silent-hostname', true, false]])
  // Once the owner has recorded the time, it is known and no longer a question.
  await act('tracking-outage.record', { start: '2026-03-11T08:00', end: '2026-03-11T20:30', clock: 'site' })
  assert.equal(await silent('2026-03-11', '2026-03-12'), '')
  assert.ok((await call('vane.stats.query', { site_id: site, from: '2026-03-11', to: '2026-03-12', metrics: ['pageviews'] })).reasons.includes('tracking_outage'))
})
