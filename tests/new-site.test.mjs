import test from 'node:test'
import assert from 'node:assert/strict'
import { installation, browse } from './vane-helpers.mjs'
import { businessRing, companyAgent } from './agent-door/business.mjs'

const today = () => new Date().toISOString().slice(0, 10), tomorrow = () => new Date(Date.now() + 86400000).toISOString().slice(0, 10)

// A company's agent gets a new website counted: it learns what is missing, the people do their own parts, and only a visit
// that arrived ends the job.
test('A new site without a sitemap is counted once its editor and its owner have done what the agent handed them', async t => {
  const ring = await businessRing(), a = await installation({ vars: ring.vars })
  t.after(() => a.close())
  const origin = 'https://fern.example', site_id = await a.addSite({ consent: 'required', paths: [], goals: {} })
  const call = await companyAgent(a, ring), state = { head: '', home: 200 }
  const page = () => `<!doctype html><html><head><title>Fern</title>${state.head}</head><body>Fern</body></html>`
  a.fixtureSites[origin] = async request => new URL(request.url).pathname === '/' && state.home === 200
    ? new Response(page()) : new Response('No', { status: new URL(request.url).pathname === '/' ? state.home : 404 })
  const diagnose = () => call('vane.tracking.diagnose', { site_id, from: today(), to: tomorrow() }, { scope: 'vane:read' })
  const settings = async () => (await (await a.request('/api/vane/sites', { headers: { cookie: a.owner } })).json()).find(s => s.id === site_id)
  const tag = `<script defer src="${a.origin}/vane.js" data-site="${site_id}"></script>`

  // No page can be read: the tag still comes, with the address that failed and why.
  state.home = 503
  const unread = await diagnose()
  assert.equal(unread.inspectedPages, 0)
  assert.match(unread.unknown.join(' '), /https:\/\/fern\.example\/ answered HTTP 503/)
  assert.ok(unread.handover.request.includes(tag))
  assert.match(unread.handover.request, /did not read a page of the site \(https:\/\/fern\.example\/ answered HTTP 503\)/)

  state.home = 200
  const first = await diagnose(), missing = answer => answer.handover?.missing.map(m => m.missing)
  assert.equal(first.inspectedPages, 1)
  assert.deepEqual(first.problems.map(p => p.kind), ['missing-script', 'consent-missing'])
  assert.equal(first.pageviews.count, null)
  // The harness serves Vane on this computer, which a live website cannot reach either.
  assert.deepEqual(missing(first), ['public address', 'tag', 'consent'])
  assert.ok(first.handover.request.includes(tag))
  // The legal choice stays the owner's: both answers are explained and neither is made.
  assert.match(first.handover.request, /legal choice.*must be asked, keep the setting.*need not be asked, change Consent/s)
  assert.equal((await settings()).config.consent, 'required')

  // The website's editor adds the tag. It sends nothing, and the agent still says what is missing.
  state.head = tag
  const { context } = await browse(t, a, { get [origin + '/']() { return page() } }), visitor = await context.newPage()
  const configured = visitor.waitForResponse(r => r.url().includes('/api/vane/config/'))
  await visitor.goto(origin + '/')
  await configured
  const tagged = await diagnose()
  assert.equal(tagged.pageviews.count, null)
  assert.deepEqual(missing(tagged), ['public address', 'consent'])

  // The owner decides that visitors need not be asked, through Vane's own proposal and approval.
  const { config, name } = await settings()
  const proposed = await a.post('/api/vane/commands', { command: 'site.configure', input: { siteId: site_id, name, origin, config: { ...config, consent: 'not-required' } } }, a.owner)
  assert.equal(proposed.status, 201)
  assert.equal((await a.form({ operation: 'proposal.approve', id: (await proposed.json()).id }, a.owner)).status, 303)
  const collected = visitor.waitForResponse(r => r.url().endsWith('/api/vane/collect'))
  await visitor.goto(origin + '/')
  assert.equal((await collected).status(), 202)
  const counted = await diagnose()
  assert.equal(counted.pageviews.count, 1)
  assert.equal(counted.handover, undefined)
  assert.deepEqual(counted.problems, [])
})

test('A page that passes the visitor consent on is counted with the setting unchanged', async t => {
  const ring = await businessRing(), a = await installation({ vars: ring.vars })
  t.after(() => a.close())
  const origin = 'https://fern.example', site_id = await a.addSite({ consent: 'required', paths: [], goals: {} })
  const call = await companyAgent(a, ring), html = `<head><script>window.vaneConsent=true</script><script defer src="${a.origin}/vane.js" data-site="${site_id}"></script></head>`
  a.fixtureSites[origin] = async request => new URL(request.url).pathname === '/' ? new Response(html) : new Response('No', { status: 404 })
  const diagnose = () => call('vane.tracking.diagnose', { site_id, from: today(), to: tomorrow() })
  assert.deepEqual((await diagnose()).problems, [])
  const { context } = await browse(t, a, { [origin + '/']: html }), visitor = await context.newPage()
  const collected = visitor.waitForResponse(r => r.url().endsWith('/api/vane/collect'))
  await visitor.goto(origin + '/')
  assert.equal((await collected).status(), 202)
  assert.equal((await diagnose()).pageviews.count, 1)
})
