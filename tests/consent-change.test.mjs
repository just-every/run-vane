import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { installation } from './harness.mjs'
import { businessRing, companyAgent } from './agent-door/business.mjs'

const shown = html => html.replace(/<[^>]*>/g, ' ').replaceAll('&#39;', "'").replace(/\s+/g, ' ')

test('A site that starts to ask its visitors tells the owner before, and the reports and the agent after, that fewer counted visitors are not fewer visitors', async t => {
  const ring = await businessRing(), a = await installation({ vars: ring.vars })
  t.after(() => a.close())
  await a.clock(Date.parse('2026-03-02T08:00Z'))
  const site_id = await a.addSite({ paths: [], goals: {}, customGoals: { Newsletter: { event: 'Newsletter', revenue: false, currency: 'EUR' } }, consent: 'not-required', timeZone: 'UTC' })
  const page = async path => (await a.request(path, { headers: { cookie: a.owner } })).text()
  assert.equal((await a.form({ operation: 'report.subscribe', siteId: site_id, email: 'owner@fern.example', frequency: 'weekly', weekday: '1', hour: '8' }, a.owner)).status, 303)
  assert.equal((await a.form({ operation: 'report.subscribe', siteId: site_id, email: 'desk@fern.example', frequency: 'daily', hour: '8' }, a.owner)).status, 303)
  const report = (kind, said) => a.sentMail.find(m => m.subject.includes(`${kind} report, ${said}`)).text

  // Ten visitors come every day. From 18 March the page asks first, and six of ten say yes.
  const days = async (from, to, agreed, consent) => {
    for (let day = from; day <= to; day++) {
      await a.clock(Date.parse(`2026-03-${String(day).padStart(2, '0')}T12:00Z`))
      await a.scheduled()
      for (let n = 0; n < agreed; n++) assert.equal((await a.post('/api/vane/collect', a.event(site_id, { id: randomUUID(), consent }), '', { origin: 'https://fern.example', 'cf-connecting-ip': `198.51.100.${n + 1}` })).status, 202)
    }
  }
  await days(2, 17, 10, 'not-required')
  await a.clock(Date.parse('2026-03-18T07:00Z'))
  const { name, origin, config } = JSON.parse(JSON.stringify((await a.dump()).vane_sites.map(s => ({ ...s, config: JSON.parse(s.config_json) })).find(s => s.id === site_id)))
  const proposed = await (await a.post('/api/vane/commands', { command: 'site.configure', input: { siteId: site_id, name, origin, config: { ...config, consent: 'required' } } }, a.owner)).json()
  assert.match(shown(await page('/app?section=approvals')), /Consent Not required → Required From then on Vane counts a visitor only after your page has passed on their yes\./)
  assert.equal((await a.form({ operation: 'proposal.approve', id: proposed.id }, a.owner)).status, 303)
  await days(18, 19, 6, 'granted')
  // The newsletter form sends the reader's email address along, so Vane refuses it.
  const form = a.event(site_id, { id: randomUUID(), consent: 'granted' }), from = { origin: 'https://fern.example', 'cf-connecting-ip': '198.51.100.1' }
  assert.equal((await a.post('/api/vane/collect', form, '', from)).status, 202)
  assert.equal((await a.post('/api/vane/custom', { id: randomUUID(), siteId: site_id, page: form.id, name: 'Newsletter', consent: 'granted', props: { reader: 'ann@example.com' } }, '', from)).status, 400)
  await days(20, 29, 6, 'granted')

  // The week before is no measure for this one, and the mail says so beside the change and in words.
  await a.clock(Date.parse('2026-03-23T08:05Z'))
  await a.scheduled()
  const why = /Since 2026-03-18 Vane counts visitors who must be asked only after they agree\. That alone lowers the figures, and Vane cannot tell whether fewer people came as well\. So do not compare the days before it with the days after\./
  const weekly = report('weekly', '2026-03-16 to')
  assert.match(weekly, /Visitors: .*not like for like/)
  assert.match(weekly, why)
  // The mail of the 18th is about the day before, on which everybody was counted.
  assert.doesNotMatch(report('daily', '2026-03-17 to'), /only after they agree/)
  assert.match(report('daily', '2026-03-19 to'), /counted only after they agree/)
  // Nor is a goal at 0 left to look as if nobody had signed up, or the counted orders as if they were all.
  assert.match(weekly, /- Newsletter: 0\nVane refused 1 custom event, for an email address in a property, say\. A goal that waits for one of them stands too low here, or at 0\./)
  assert.match(weekly, /counted only after they agree\. The orders and goals of the others are in no figure here/)

  const call = await companyAgent(a, ring), read = (from, to) => call('vane.stats.query', { site_id, from, to, metrics: ['visitors'] })
  const changed = await read('2026-03-18', '2026-03-23')
  assert.ok(changed.reasons.includes('consent_changed'))
  assert.match(changed.coverage.consent_changed, why)
  assert.match(changed.coverage.consent_detail, /every split by source, page or campaign is a sample/)
  // The first whole day after the change is compared with a day that was partly counted without the question.
  const next = await read('2026-03-19', '2026-03-20')
  assert.deepEqual([next.reasons.includes('consent_changed'), next.compare.reasons.includes('consent_changed')], [false, true])
  assert.match(next.coverage.consent_changed, why)
  // Two periods under the same rule compare as they are.
  await a.clock(Date.parse('2026-03-30T09:00Z'))
  for (const [from, to] of [['2026-03-24', '2026-03-29'], ['2026-03-09', '2026-03-16']]) {
    const same = await read(from, to)
    assert.deepEqual([same.reasons.includes('consent_changed'), same.coverage.consent_changed], [false, undefined], from)
    // The rule named is the one of those days, not today's.
    assert.equal(same.coverage.consent, from < '2026-03-18' ? 'not-required' : 'required')
  }

  // Asking in the EU only counts everybody else again without a yes. That moves the figures as well.
  const regional = await (await a.post('/api/vane/commands', { command: 'site.configure', input: { siteId: site_id, name, origin, config: { ...config, consent: 'required', consentRegions: ['EU'] } } }, a.owner)).json()
  assert.match(shown(await page('/app?section=approvals')), /Consent regions None → EU From then on Vane counts a visitor from these places only after a yes, and everybody else without asking\./)
  assert.equal((await a.form({ operation: 'proposal.approve', id: regional.id }, a.owner)).status, 303)
  assert.match((await read('2026-03-30', '2026-03-31')).coverage.consent_changed, /Since 2026-03-30 Vane counts visitors from EU only after they agree and all others without asking\. Before, it asked every visitor\./)
  // A period with both changes tells both.
  assert.match((await read('2026-03-09', '2026-03-31')).coverage.consent_changed, /From 2026-03-18 to 2026-03-29 Vane counts visitors who must be asked only after they agree\..* Since 2026-03-30 Vane counts visitors from EU/)
})
