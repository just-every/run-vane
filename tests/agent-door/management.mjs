import assert from 'node:assert/strict'
import { AuthStore } from '../../src/modules/operator-auth/accounts/store.mjs'
import { oaSessions } from '../../src/modules/operator-auth/accounts/oa.mjs'
import { configure } from '../../src/modules/operator-auth/config.mjs'
import { installation } from '../harness.mjs'
import { businessRing, companyAgent } from './business.mjs'
import { ownerRead, policy } from './decisions.mjs'

export const legacy = 'vane:read vane:goals vane:funnels', scope = legacy + ' vane:manage'
export const inspect = 'vane.management.inspect', goalSave = 'vane.goals.save', funnelSave = 'vane.funnels.save'
export const stats = 'vane.stats.query'
export const key = () => crypto.randomUUID()
export const live = (agent, action) => {
  // Keep other agents on owner approval. Only this Vane agent gets the exception.
  const doc = policy(action === 'approval' ? 'autonomous' : 'approval', 'live')
  doc.rules.push({ id: 'measurement', class: 'live', seed: 'vane', agent, do: action,
    ...(action === 'approval' ? { approver: ['role:owner'], wait: 'PT1H' } : {}) })
  return doc
}

export async function fixture(t, { admin = false, initialRoot } = {}) {
  const ring = await businessRing()
  const vars = { ...ring.vars, SESSION_SECRET: key() }
  const app = await installation({ vars, initialRoot })
  t.after(() => app.close())
  const at = Date.parse('2026-03-01T12:00Z')
  await app.clock(at)
  const site_id = await app.addSite({ paths: [], goals: {} })
  const other = await app.addSite({ origin: 'https://east.example' })
  const email = 'manager@example.test', operatorId = 'manager'
  await app.inspectDb.prepare("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES(?,?,'Manager',?,'active',1)")
    .bind(operatorId, email, admin ? 'admin' : 'member').run()
  // Base's session service for a synthetic active operator. No invitation or mail.
  const nativeSession = async () => {
    const store = new AuthStore(app.inspectDb)
    const config = configure({ ...vars, local: true, origin: app.origin, OWNER_EMAIL: 'owner@example.test' })
    const sessions = oaSessions({ config, store, clock: Date.now })
    const session = await sessions.newSession()
    const record = await store.issue({ operatorId, session, now: Date.now(), kind: 'native', expectedVersion: 1 })
    return sessions.completed(session, record, '/app').cookie.split(';')[0]
  }
  const grant = async (id, role = admin ? 'admin' : 'analyst') => assert.equal((await app.form({
    operation: 'team.grant', operatorId, role, scope: 'selected', ['site_' + id]: 'on',
  }, app.owner)).status, 303)
  await grant(site_id)
  const company = await companyAgent(app, ring, { team: [email] }), sponsor = company.as(email)
  const old = await sponsor.connect({ scope: legacy })
  const { origin, site_version } = await old.call('vane.goals.list', { site_id })
  assert.ok(origin)
  const client = await sponsor.connect({ scope })
  const team = async () => (await app.request('/app?section=team', { headers: { cookie: app.owner } })).text()
  let selectedAgent
  const form = async (agent = selectedAgent) => {
    const forms = (await team()).match(/<form [^>]*>[\s\S]*?<\/form>/g)
    const candidate = forms.find(f => f.includes('value="team.management"') &&
      (!agent || f.includes('name="agent" value="' + agent + '"')))
    assert.ok(candidate, 'owner can manage this agent from Team')
    const fields = Object.fromEntries(Array.from(candidate.matchAll(/type="hidden" name="([^"]+)" value="([^"]*)"/g), m => [m[1],m[2]]))
    assert.equal(fields.operatorId, operatorId)
    selectedAgent ??= fields.agent
    return fields
  }
  // Bind the intended agent before a sibling with the same sponsor can
  // sort ahead of it in Team. Older starting builds may lack this form.
  if (!initialRoot) await form()
  const optIn = async (rights = { goals: 'on', funnels: 'on' }) => {
    const fields = await form()
    assert.equal(fields.mode, 'delegate')
    const response = await app.form({ ...fields, site: JSON.stringify([site_id, origin]), ...rights }, app.owner)
    assert.equal(response.status, 303)
    assert.match(await team(), /End delegation/)
    return fields.agent
  }
  const revoke = async () => {
    const fields = await form()
    assert.equal(fields.mode, 'revoke')
    assert.equal((await app.form(fields, app.owner)).status, 303)
  }
  const rights = () => client.call(inspect, { site_id })
  const goal = (revision, label = 'private-join') => ({ site_id, origin, site_version, mode: 'create', goal: label,
    rule: { kind: 'page', path: '/private-done' }, delegation_revision: revision, idempotency_key: key() })
  const funnel = (revision, version) => ({ site_id, origin, site_version: version, mode: 'create', name: 'private-steps',
    steps: ['/offer', '/start', 'goal:private-join'], unit: 'visits', delegation_revision: revision, idempotency_key: key() })
  const history = async () => (await ownerRead(app, '/api/vane/proposals')).filter(p => p.command === 'site.configure')
  const range = { site_id, from: '2026-03-01', to: '2026-03-04' }
  const visit = async (n, paths) => {
    for (const [i,path] of paths.entries()) {
      await app.clock(at + 86400000 + n * 60000 + i * 1000)
      assert.equal((await app.post('/api/vane/collect', app.event(site_id, { path }), '',
        { origin, 'cf-connecting-ip': '203.0.113.' + n })).status, 202)
    }
    await app.clock(at + 4 * 86400000)
  }
  const counts = async () => {
    const goal = await client.call(stats, { ...range, goal: 'private-join' })
    const saved = await client.call(stats, { ...range, dimension: 'funnel' })
    assert.ok(['partial','complete'].includes(saved.status))
    assert.ok(['partial','complete'].includes(goal.status))
    return [goal.value, saved.funnels[0].steps.map(s => s.count)]
  }
  return { app, nativeSession, client, company, old, sponsor, site_id, other, origin, site_version, grant, rights, form, optIn, revoke,
    goal, funnel, history, visit, counts, range }
}
