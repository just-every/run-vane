import test from 'node:test'
import assert from 'node:assert/strict'
import { installation, browse } from './vane-helpers.mjs'
import { businessRing, companyAgent } from './agent-door/business.mjs'
import { autonomousPolicy, seconds, signJws } from '../src/modules/agent-door/conformance/crypto.mjs'
import { ownerSigninDigest } from '../src/modules/operator-auth/owner-signin-grant.mjs'
import { decide } from './agent-door/decisions.mjs'
import { makeKey, ownAgent, ownKeys, stopKey } from './agent-door/own-key.mjs'

const key = () => ({ idempotency_key: crypto.randomUUID() })
const looks = ['vane.growth.preview', 'vane.search.pages', 'vane.sites.list', 'vane.stats.query', 'vane.tracking.diagnose']
const works = ['vane.annotations.list', 'vane.annotations.save', 'vane.funnels.list', 'vane.funnels.save', 'vane.goals.list', 'vane.goals.save',
  'vane.rollups.create', 'vane.rollups.list', 'vane.rollups.read', 'vane.tracking.capture', 'vane.tracking.repair', 'vane.tracking.verify']
const asksForLive = document => ({ ...document, rules: [{ id: 'live-asks', class: 'live', do: 'approval', approver: ['role:owner'], wait: 'P30D' }, ...document.rules] })

async function standalone(t, options) {
  const app = await installation({ vars: { MAIL_PROVIDER: 'none' }, ...options })
  t.after(() => app.close())
  return app
}
async function setPolicy(app, change) {
  const current = await (await app.request('/agents/api/policy', { headers: { cookie: app.owner } })).json()
  const saved = await app.request('/agents/api/policy', { method: 'PUT', headers: { cookie: app.owner, origin: app.origin, 'content-type': 'application/json' }, body: JSON.stringify({ document: change(current.document) }) })
  assert.equal(saved.status, 200, await saved.clone().text())
}

test('An owner without a Business or mail lets two agents in, answers one, stops one and pauses both', async t => {
  const app = await standalone(t), site_id = await app.addSite(), second = await app.addSite({ name: 'Moss', origin: 'https://moss.example' })
  assert.equal((await app.collect(app.event(site_id))).status, 202)
  const [look, work] = [await makeKey(app, 'look'), await makeKey(app, 'work')]
  assert.equal(look.status, 201, JSON.stringify(look))
  assert.equal(work.status, 201)
  const reader = ownAgent(app, look.key.token), worker = ownAgent(app, work.key.token)

  // Look only reads, and is offered nothing that writes.
  const offered = await reader.tools()
  assert.deepEqual(offered.map(tool => tool.name).sort(), looks)
  assert.ok(offered.every(tool => tool.annotations.readOnlyHint === true))
  assert.deepEqual((await reader.call('vane.sites.list')).result.sites.map(site => site.id).sort(), [site_id, second].sort())
  const stats = await reader.call('vane.stats.query', { site_id, period: 'today', metrics: ['pageviews'] })
  assert.equal(stats.result.results.pageviews, 1, JSON.stringify(stats))
  assert.deepEqual((await worker.tools()).map(tool => tool.name).sort(), [...looks, ...works].sort())

  const list = await worker.call('vane.goals.list', { site_id })
  assert.ok(list.result, list.error)
  const { origin, site_version } = list.result
  const goal = { site_id, origin, site_version, goal: 'order', mode: 'create', rule: { kind: 'page', path: '/' }, ...key() }
  for (const [name, args] of [['vane.goals.save', goal], ['vane.growth.brief', { site_id, ...key() }], ['vane.tracking.capture', { site_id, from: '2026-03-02', to: '2026-03-03', page_limit: 1, ...key() }]]) {
    const refused = await reader.call(name, args)
    assert.ok(refused.error, name)
    assert.notEqual(refused.error, 'approval_required', name)
  }
  assert.equal((await reader.call('vane.goals.save', goal)).error, 'insufficient_scope')
  // Rights that need a Business delegation, or that can remove an import, are not for these keys.
  for (const name of ['vane.management.inspect', 'vane.history.undo', 'vane.history.read']) assert.equal((await worker.call(name, { site_id })).error, 'insufficient_scope', name)

  // Without a rule for live changes the local policy lets them go. The owner makes them ask.
  const note = await worker.call('vane.rollups.create', { name: 'Both sites', site_ids: [site_id, second], ...key() })
  assert.ok(note.result?.rollup_id, note.error)
  await setPolicy(app, asksForLive)
  const held = await worker.call('vane.goals.save', goal)
  assert.equal(held.error, 'approval_required', JSON.stringify(held))
  assert.equal((await worker.call('vane.goals.list', { site_id })).result.goals.some(item => item.goal === 'order'), false)
  // The owner reads what changes while the request waits. The record keeps only its fingerprint.
  const asked = async () => (await (await app.request('/agents/api/approvals/' + held.approval.id, { headers: { cookie: app.owner } })).json()).approval.summary
  assert.match((await asked()).text, /^Add the goal "order"\nNew: visits to the page \/\nSite: .+, https:\/\//)
  assert.equal((await decide(app, held.approval.id)).state, 'executed')
  assert.equal((await asked()).text, undefined)
  assert.match((await asked()).items[0], /^Selection SHA-256 [a-f0-9]{64}$/)
  const done = await worker.call('vane.goals.save', goal)
  assert.equal(done.result?.site_version, site_version + 1, JSON.stringify(done))

  // A key that is stopped is refused at once, and what it asked for can no longer run. The other goes on.
  const waiting = await worker.call('vane.goals.save', { ...goal, site_version: site_version + 1, goal: 'quote', rule: { kind: 'page', path: '/thanks' }, ...key() })
  assert.equal(waiting.error, 'approval_required')
  assert.equal((await stopKey(app, work.key.agent)).status, 200)
  assert.equal((await worker.call('vane.sites.list')).status, 401)
  const { approval } = await (await app.request('/agents/api/approvals/' + waiting.approval.id, { headers: { cookie: app.owner } })).json()
  await app.post(`/agents/api/approvals/${waiting.approval.id}/approve`, { revision: approval.revision, summary_sha256: approval.summary_sha256 }, app.owner)
  assert.equal((await (await app.request('/api/vane/sites', { headers: { cookie: app.owner } })).json()).find(site => site.id === site_id).version, site_version + 1)
  assert.ok((await reader.call('vane.sites.list')).result)

  // Pause ends every call and Resume lets the live key go on.
  assert.equal((await app.post('/agents/api/pause', { paused: true }, app.owner)).status, 200)
  assert.equal((await reader.call('vane.sites.list')).error, 'agents_paused')
  assert.equal((await app.post('/agents/api/pause', { paused: false }, app.owner)).status, 200)
  assert.ok((await reader.call('vane.sites.list')).result)
  for (const token of ['rerk_' + 'a'.repeat(64), look.key.token.slice(0, -1), look.key.token + '0', 'rerk_']) assert.equal((await ownAgent(app, token).call('vane.sites.list')).status, 401)

  // The owner sees both keys and what they did last. No page, list or table holds a key itself.
  const { keys } = await ownKeys(app)
  assert.deepEqual(keys.map(item => [item.name, item.state]), [['look agent', 'active'], ['work agent', 'stopped']])
  assert.ok(keys[0].last_used_at)
  const kept = JSON.stringify(await app.dump()) + await (await app.request('/agents/keys', { headers: { cookie: app.owner } })).text()
  for (const { key: { token } } of [look, work]) assert.ok(!kept.includes(token))
  const archive = JSON.stringify(await app.archive())
  assert.ok(!archive.includes(look.key.token) && !archive.includes('agent_door_installer_grants'))
  assert.equal(app.sentMail.length, 0)
})

test('A working key saves notes, funnels and a tracking repair, each bound to the key, the policy and Pause', async t => {
  const app = await standalone(t), site_id = await app.addSite({ goals: {}, customGoals: { signup: { event: 'Signup', revenue: false, currency: 'USD' } }, eventDefinitions: [{ name: 'Signup', kind: 'click', target: '#join' }] })
  const work = await makeKey(app, 'work'), agent = ownAgent(app, work.key.token)
  const { result: notes, error } = await agent.call('vane.annotations.list', { site_id, from: '2026-03-01', to: '2026-03-31' })
  assert.ok(notes, error)
  const saved = await agent.call('vane.annotations.save', { site_id, origin: notes.origin, site_version: notes.site_version, history_version: notes.history_version, mode: 'create', day: '2026-03-02', text: 'Spring launch', ...key() })
  assert.ok(saved.result, saved.error)
  const { result: funnels } = await agent.call('vane.funnels.list', { site_id })
  const funnel = await agent.call('vane.funnels.save', { site_id, origin: funnels.origin, site_version: funnels.site_version, name: 'join', mode: 'create', unit: 'visits', steps: ['/', 'goal:signup'], ...key() })
  assert.ok(funnel.result, funnel.error)
  // Goal retirement needs a Business delegation, also for the owner's own agent.
  const { result: goals } = await agent.call('vane.goals.list', { site_id })
  assert.equal((await agent.call('vane.goals.save', { site_id, origin: goals.origin, site_version: goals.site_version, goal: 'signup', mode: 'retire', ...key() })).error, 'forbidden')

  // A crawl can outlast a Stop or a Pause. Neither lets its final write through.
  const page = () => new Response(`<button id="join">Go</button><script defer src="${app.origin}/vane.js" data-site="${site_id}"></script>`)
  let during
  app.fixtureSites['https://fern.example'] = async request => {
    const path = new URL(request.url).pathname
    if (path === '/robots.txt') return new Response('User-agent: *')
    if (path === '/sitemap.xml') return new Response('<urlset><url><loc>https://fern.example/</loc></url></urlset>')
    await during?.()
    return page()
  }
  const today = new Date().toISOString().slice(0, 10), tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10)
  const capture = () => agent.call('vane.tracking.capture', { site_id, from: today, to: tomorrow, page_limit: 1, ...key() })
  const runs = async () => (await app.inspectDb.prepare('SELECT count(*) AS n FROM vane_instrumentation_runs').first()).n
  const first = await capture()
  assert.ok(first.result?.run_id, first.error)
  assert.equal(await runs(), 1)
  during = () => app.post('/agents/api/pause', { paused: true }, app.owner)
  assert.ok((await capture()).error)
  during = undefined
  await app.post('/agents/api/pause', { paused: false }, app.owner)
  during = () => setPolicy(app, asksForLive)
  assert.ok((await capture()).error)
  during = () => stopKey(app, work.key.agent)
  assert.ok((await capture()).error)
  assert.equal(await runs(), 1)
})

test('A key ends with its owner’s access, with its date and never opens a door for somebody else', async t => {
  const app = await installation({ movableTime: true })
  t.after(() => app.close())
  await app.addSite()
  const admin = await app.invite('admin@example.test', 'admin')
  assert.equal((await makeKey(app, 'look', { cookie: admin })).status, 403)
  assert.equal((await ownKeys(app, admin)).status, 403)
  assert.equal((await makeKey(app, 'manage')).status, 400)
  assert.equal((await makeKey(app, 'look', { days: 91 })).status, 400)
  const [short, long] = [await makeKey(app, 'look', { days: 7 }), await makeKey(app, 'look', { days: 90 })]
  assert.ok((await ownAgent(app, short.key.token).call('vane.sites.list')).result)
  await app.later(8 * 86400000)
  assert.equal((await ownAgent(app, short.key.token).call('vane.sites.list')).status, 401)
  assert.ok((await ownAgent(app, long.key.token).call('vane.sites.list')).result)
  // A bearer never answers for a person.
  assert.equal((await app.request('/agents/api/keys', { headers: { authorization: `Bearer ${long.key.token}` } })).status, 403)
  await app.inspectDb.prepare("UPDATE oa_operators SET version=version+1 WHERE role='owner'").run()
  assert.equal((await ownAgent(app, long.key.token).call('vane.sites.list')).status, 401)
})

test('Beside a Business the company agent keeps its tools, a key works under the same policy and a person proves who they are', async t => {
  const ring = await businessRing(), app = await installation({ vars: ring.vars })
  t.after(() => app.close())
  const site_id = await app.addSite(), claimed = app.owner
  const company = await companyAgent(app, ring), scope = 'vane:read vane:goals'
  const { tools } = await (await company.connect({ scope })).rpc('tools/list')
  assert.ok(tools.some(tool => tool.name === 'vane.growth.brief'))
  assert.equal((await company('vane.growth.brief', { site_id, ...key() }, { scope })).error, undefined)

  // The setup token shows only that somebody holds the deployment: that session reads and stops, and decides nothing.
  assert.deepEqual((({ status, code }) => [status, code])(await makeKey(app, 'look', { cookie: claimed })), [403, 'person_proof_required'])
  assert.equal((await ownKeys(app, claimed)).status, 200)
  const work = await makeKey(app, 'work'), agent = ownAgent(app, work.key.token)
  assert.equal(work.status, 201, JSON.stringify(work))
  const { result: goals, error } = await agent.call('vane.goals.list', { site_id })
  assert.ok(goals, error)
  const goal = { site_id, origin: goals.origin, site_version: goals.site_version, goal: 'order', mode: 'create', rule: { kind: 'page', path: '/' }, ...key() }
  await company.policy(asksForLive(autonomousPolicy()))
  const held = await agent.call('vane.goals.save', goal)
  assert.equal(held.error, 'approval_required', JSON.stringify(held))
  const path = '/agents/api/approvals/' + held.approval.id
  const { approval: { revision, summary_sha256 } } = await (await app.request(path, { headers: { cookie: claimed } })).json()
  assert.equal((await app.post(path + '/approve', { revision, summary_sha256 }, claimed)).status, 403)
  assert.equal((await decide(app, held.approval.id)).state, 'executed')
  assert.ok((await agent.call('vane.goals.save', goal)).result)
  await company.policy(autonomousPolicy(), { paused: true })
  assert.equal((await agent.call('vane.sites.list')).error, 'agents_paused')
  await company.policy(autonomousPolicy(), { paused: false })
  assert.equal((await stopKey(app, work.key.agent, claimed)).status, 200)
  assert.equal((await agent.call('vane.sites.list')).status, 401)
  assert.ok((await company('vane.sites.list', {}, { scope })).sites)
})

test('An owner who opens Vane from the Business answers and makes a key without mail', async t => {
  const origin = 'https://vane.example.test', issuer = 'https://business.example.test'
  const ring = await businessRing(origin)
  ring.signer.issuer = ring.vars.RER_OWNER_CLAIM_ISSUER = issuer
  const app = await installation({ origin, vars: { ...ring.vars, AUTH_LOCAL: 'false', MAIL_PROVIDER: 'none' } })
  t.after(() => app.close())
  const offered = async () => (await app.request('/auth/business-open', { method: 'HEAD' })).headers.get('rer-business-open-signed')
  assert.equal(await offered(), null)
  const company = await companyAgent(app, ring, { signIn: false })
  assert.equal(await offered(), '1')
  assert.equal((await makeKey(app, 'look')).code, 'person_proof_required')

  const { owner_id } = await app.inspectDb.prepare('SELECT owner_id FROM bs_settings').first()
  const open = async signedOpen => {
    const token = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url'), id = 'business_open:' + crypto.randomUUID(), now = Date.now(), iat = seconds()
    await app.inspectDb.prepare(`INSERT INTO oa_business_opens(id,token_hash,operator_id,operator_version,created_at,expires_at,issuer_origin,tool_origin)
      SELECT ?,?,id,version,?,?,?,? FROM oa_operators WHERE role='owner'`).bind(id, await ownerSigninDigest(token), now, now + 60000, issuer, origin).run()
    const signed = signedOpen ? { signed: await signJws(ring.signer.privateKey, ring.signer.kid, 'rer-business-open+jwt', { v: 1, iss: issuer, aud: origin, installationId: ring.signer.installationId, sub: owner_id, jti: id, iat, exp: iat + 60 }) } : {}
    const send = (path, from, body, cookie = '') => app.request(path, { method: 'POST', headers: { origin: from, cookie, 'content-type': 'application/x-www-form-urlencoded', 'x-original-navigation': '1' }, body: new URLSearchParams(body).toString() })
    const page = await send('/auth/business-open', issuer, { token, ...signed })
    assert.equal(page.status, 200, await page.clone().text())
    const done = await send('/auth/owner-signin', origin, { businessOpen: id, ...signed }, app.cookieOf(page))
    assert.equal(done.status, 303, await done.clone().text())
    return app.cookieOf(done)
  }
  assert.equal((await makeKey(app, 'look', { cookie: await open(false) })).code, 'person_proof_required')
  const owner = await open(true), made = await makeKey(app, 'look', { cookie: owner })
  assert.equal(made.status, 201, JSON.stringify(made))
  assert.ok((await ownAgent(app, made.key.token).call('vane.sites.list')).result)
  // A Business that stopped proves nobody. Its owner still stops the key.
  await company.stop()
  assert.equal((await makeKey(app, 'look', { cookie: owner })).code, 'person_proof_required')
  assert.equal((await stopKey(app, made.key.agent, owner)).status, 200)
  assert.equal(app.sentMail.length, 0)
})

test('Where mail reaches the owner, a key and a new owner key ask for the mailed link first', async t => {
  const app = await installation({ origin: 'https://vane.example.test', vars: { AUTH_LOCAL: 'false' } })
  t.after(() => app.close())
  // The setup token opened this session. It shows only that somebody holds the deployment.
  assert.equal((await makeKey(app, 'look')).code, 'step_up_required')
  const page = async path => (await app.request(path, { headers: { cookie: app.owner } })).text()
  assert.match(await page('/agents/keys'), /To make a key, confirm it is you/)
  const [, action] = (await page('/agents/keys')).match(/name="action" value="([^"]+)"/)
  const confirm = async (action, returnTo) => {
    assert.equal((await app.post('/auth/step-up', { action, returnTo }, app.owner)).status, 202)
    const token = new URL(JSON.stringify(app.sentMail.at(-1)).match(/https:\/\/vane\.example\.test\/auth\/confirm\?token=[\w-]+/)[0]).searchParams.get('token')
    const done = await app.post('/auth/confirm', { token }, app.owner)
    assert.deepEqual([done.status, done.headers.get('location')], [303, returnTo])
  }
  // The first owner key needs no proof, so an owner is never locked out. Replacing it does.
  assert.equal((await app.post('/auth/owner-key', {}, app.owner)).status, 201)
  assert.equal((await app.post('/auth/owner-key', {}, app.owner)).status, 403)
  await confirm(action, '/agents/keys')
  assert.equal((await makeKey(app, 'look')).status, 201)
  assert.equal((await app.post('/auth/owner-key', {}, app.owner)).status, 201)
  assert.equal((await app.request('/auth/owner-key')).status, 303)
})

test('The owner finds the page in Vane, makes a key in the browser and approves what it asks', async t => {
  const app = await standalone(t), site_id = await app.addSite()
  const { context } = await browse(t, app), page = await context.newPage()
  await context.addCookies(app.owner.split('; ').map(pair => ({ name: pair.split('=')[0], value: pair.slice(pair.indexOf('=') + 1), url: app.origin })))
  await page.goto(`${app.origin}/app`)
  await page.getByRole('link', { name: 'Connect your agent' }).first().click()
  await page.getByRole('heading', { name: 'Your own agent', exact: true }).waitFor()
  await page.getByLabel('Name of the agent').fill('Laptop agent')
  await page.getByRole('radio', { name: 'Look and work' }).check()
  await page.getByRole('button', { name: 'Make key' }).click()
  await page.getByRole('heading', { name: 'Your key is ready' }).waitFor()
  const token = await page.locator('#key-token').innerText(), agent = ownAgent(app, token)
  const block = await page.locator('#key-claude-code').innerText()
  const [made] = (await ownKeys(app)).keys
  const connection = `vane-${made.id.slice(0, 6)}`
  assert.ok(token && !block.includes(token) && block.includes(`${app.origin}/mcp`))
  assert.ok(block.includes(`claude mcp add-json --scope user ${connection} -`))
  const codex = await page.locator('#key-codex').innerText()
  assert.ok(codex.includes(`[mcp_servers.${connection}]`) && codex.includes(`Bearer ${token}`))
  await setPolicy(app, asksForLive)
  const { result: goals } = await agent.call('vane.goals.list', { site_id })
  const held = await agent.call('vane.goals.save', { site_id, origin: goals.origin, site_version: goals.site_version, goal: 'order', mode: 'create', rule: { kind: 'page', path: '/' }, ...key() })
  await page.goto(held.approval.url)
  await page.getByRole('button', { name: /^Approve/ }).click()
  await page.getByText(/^Done|Approved/).first().waitFor()
  await page.goto(`${app.origin}/agents/keys`)
  await page.getByRole('button', { name: 'Stop Laptop agent' }).click()
  await page.getByText('No key works now.').waitFor()
  assert.equal((await agent.call('vane.sites.list')).status, 401)
})
