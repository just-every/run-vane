import test from 'node:test'
import assert from 'node:assert/strict'
import { installation } from '../harness.mjs'
import { businessRing, companyAgent } from '../agent-door/business.mjs'
import { company } from './company.mjs'
import { at, googleLive, visits, website } from './live.mjs'
import { moveLog } from './log.mjs'
import { sitting } from './move.mjs'
import { workingWeek } from './week.mjs'

// Marola leaves Google Analytics 4 with an agent doing the work, then works a week in Vane. README.md has the people.
//   node --test tests/ga4-move/ga4-move.journey.mjs
// GA4_MOVE_FULL=1 brings every breakdown row of the three years, in about three minutes. Without it the breakdowns start later.
// GA4_MOVE_TRACE=<file> keeps every call, answer, question and person's step as JSON lines.
const since = process.env.GA4_MOVE_FULL ? { channels: '2025-09-01', campaigns: company.historyFrom, events: company.historyFrom } : { channels: '2026-09-15', campaigns: '2025-06-01', events: '2025-11-01' }

test('a company moves from Google Analytics 4 and works its first week', async t => {
  const ring = await businessRing(), a = await installation({ vars: ring.vars })
  t.after(() => a.close())
  const as = async (body, status = 303) => { const r = await a.form(body, a.owner); assert.equal(r.status, status, await r.clone().text()); return r }
  await a.clock(at('2026-11-02T08:00'))
  const siteId = await a.addSite({ name: company.name, origin: company.origin, paths: [], goals: {}, timeZone: company.timeZone, currency: company.currency })
  const agent = await companyAgent(a, ring), log = moveLog((await agent.connect({ scope: 'vane:read vane:history vane:goals vane:annotations' })).call)
  t.after(() => log.save(process.env.GA4_MOVE_TRACE))
  log.phase('move')
  log.person('Teresa', 'Adds the site in Vane and connects the agent with the history permission', 'Only an owner may grant access')
  log.person('Farol Digital', 'Publishes the Vane tag and five event tags in Tag Manager beside the Google ones', 'The container is theirs to publish')
  const all = visits(), googleSees = googleLive(all), site = website(a, siteId, all)
  const owner = {
    async keepEverything() {
      log.person('Teresa', 'Sets retention to as long as the installation exists', 'How long data is kept is the company\'s decision')
      const now = (await (await a.request('/api/vane/sites', { headers: { cookie: a.owner } })).json()).find(s => s.id === siteId)
      const { retentionDays, ...config } = now.config
      const proposal = await a.post('/api/vane/commands', { command: 'site.configure', input: { siteId, name: now.name, origin: now.origin, config: { ...config, retainForever: true } } }, a.owner)
      assert.equal(proposal.status, 201, await proposal.clone().text())
      await as({ operation: 'proposal.approve', id: (await proposal.json()).id })
    },
  }
  const moved = await sitting(log, owner, since)
  log.person('Teresa', 'Subscribes their own address to the weekly report, Monday at 08:00', 'Vane sends mail only to an address its reader signed up')
  await as({ operation: 'report.subscribe', siteId, frequency: 'weekly', weekday: '1', hour: '8' })
  log.person('Teresa', 'Turns off Google\'s own scheduled Monday mail, so one report arrives', 'It is a personal Google account')
  log.person('Teresa', 'Makes a shared link for Farol Digital', 'Sharing figures outside the company is the owner\'s decision')
  const shared = await as({ operation: 'share.create', siteId, label: 'Farol Digital', share_totals: 'on', share_sources: 'on', share_campaigns: 'on', share_goals: 'on' }, 200)
  assert.match(await shared.text(), /\/share\/vane_s_/)

  const answers = await workingWeek(log, moved, { googleSees, until: site.until,
    mail: async () => { const before = a.sentMail.length; await a.scheduled(); assert.equal(a.sentMail.length, before + 1); return a.sentMail.at(-1) } })
  const summary = log.summary()
  t.diagnostic(JSON.stringify(summary))
  t.diagnostic(answers.mail)
  t.diagnostic(JSON.stringify({ measures: answers.beside.measures, causes: answers.beside.causes, goals: answers.beside.goals }))
  // Every key event that lives on is counted here from its own trigger. Only the first and last hours differ, by time zone.
  assert.equal(answers.beside.goals.length, 5)
  for (const row of answers.beside.goals) assert.ok(row.vane > 0 && Math.abs(row.vane - row.google) <= 1, JSON.stringify(row))
  assert.deepEqual(answers.goals.map(g => g.status), Array(5).fill('complete'))
  assert.match(answers.mail, /What moved: nothing to compare yet/)
  assert.equal(answers.gifts.breakdown.filter(r => /^gift[_-]cards[_-]nov$/i.test(r.value)).length, 2)
  // Nothing but the mail left the installation, and no import wrote a visit of its own.
  assert.equal(a.egress.some(url => url.includes('google')), false)
})
