import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { createServer, request as httpRequest } from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from '@playwright/test'
import { installation } from './harness.mjs'

// Outside push Verify: real production Next rewrites, downloaded owner setup,
// browser network and Worker. The tiny HTTP ingress supplies its socket peer in
// the same position as the downloaded private Nginx recipe. This does NOT prove
// the Nginx binary or a hosted provider. No Playwright routing or product mocks.
// npm registry next/latest checked 2026-10-22: official stable Next 16.4.2.
// NEXT_RUNTIME_ROOT may point to an external cache containing node_modules;
// otherwise exact dependencies are installed into this journey's scratch only.
const dependencies = { next: '16.4.2', react: '19.3.1', 'react-dom': '19.3.1', 'server-only': '0.0.1' }
const prefix = '/insights'

async function listen(server) {
  await new Promise((done, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', done)
  })
  return server.address().port
}

async function closeServer(server) {
  await new Promise((done, reject) => {
    server.close(error => error ? reject(error) : done())
    server.closeAllConnections()
  })
}

function serve(fn, errors) {
  return (request, response) => {
    fn(request, response).catch(error => {
      errors.push(error)
      if (!response.headersSent) response.writeHead(500)
      response.end()
    })
  }
}

async function stop(child) {
  if (child.exitCode !== null || child.signalCode !== null || !child.pid) return
  const exited = once(child, 'exit')
  child.kill('SIGTERM')
  await Promise.race([exited, delay(5000, undefined, { ref: false })])
  if (child.exitCode === null && child.signalCode === null) {
    child.kill('SIGKILL')
    await exited
  }
}

function command(executable, args, options) {
  const child = spawn(executable, args, { ...options, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = '', failed
  for (const stream of [child.stdout, child.stderr]) stream.on('data', bytes => { output = (output + bytes).slice(-12000) })
  child.on('error', error => { failed = error })
  const done = new Promise((resolve, reject) => {
    child.once('error', reject)
    child.once('exit', (code, signal) => code === 0 ? resolve() : reject(new Error(`Runtime command exited ${code ?? signal}: ${output}`)))
  })
  // Long-running next start is awaited during readiness and owned cleanup.
  done.catch(() => {})
  return { child, done, output: () => output, failure: () => failed }
}

async function completed(executable, args, options, timeout) {
  const running = command(executable, args, options)
  try {
    await Promise.race([running.done, delay(timeout, undefined, { ref: false }).then(() => { throw new Error('Runtime command timed out') })])
  } finally { await stop(running.child) }
}

async function runtime(scratch, t) {
  const root = process.env.NEXT_RUNTIME_ROOT ? resolve(process.env.NEXT_RUNTIME_ROOT) : join(scratch, 'runtime')
  if (!process.env.NEXT_RUNTIME_ROOT) {
    await mkdir(root)
    await writeFile(join(root, 'package.json'), JSON.stringify({ private: true, dependencies }))
    await completed(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['install', '--no-audit', '--no-fund', '--ignore-scripts'], {
      cwd: root, env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1' },
    }, 180_000)
  }
  const require = createRequire(join(root, 'package.json'))
  const binary = require.resolve('next/dist/bin/next')
  t.diagnostic('Official Next runtime: ' + JSON.parse(await readFile(require.resolve('next/package.json'), 'utf8')).version)
  return { root, binary }
}

function reverse(request, response, target, headers) {
  return new Promise((done, reject) => {
    const upstream = httpRequest(target + request.url, { method: request.method, headers }, result => {
      response.writeHead(result.statusCode, result.headers)
      result.on('error', reject)
      result.pipe(response)
      result.once('end', done)
    })
    upstream.once('error', reject)
    upstream.setTimeout(15000, () => upstream.destroy(new Error('Private Next ingress timed out')))
    request.pipe(upstream)
  })
}

test('INSTALL-006 and AGENT-003: production Next setup tracks pageviews, publishes approved redirects and annotates live verification', {
  timeout: 420_000,
}, async t => {
  assert.notEqual(process.env.GITHUB_EVENT_NAME, 'push', 'Run the production Next journey outside push Verify')
  const scratch = await mkdtemp(join(tmpdir(), 'vane-next-'))
  const cleanup = [], errors = []
  t.after(async () => {
    const failures = []
    for (const close of cleanup.reverse()) {
      try { await close() } catch (error) { failures.push(error) }
    }
    await rm(scratch, { recursive: true, force: true })
    if (failures.length) throw new AggregateError(failures, 'Journey cleanup failed')
  })
  let a, siteId, siteOrigin, nextOrigin, ruleFeedAvailable = true
  const workerDoors = [], browserDoors = []
  const upstream = createServer(serve(async (request, response) => {
    assert.ok(a, 'Only the actual initialized Worker answers installation HTTP')
    workerDoors.push({ path: request.url, ip: request.headers['x-vane-proxy-ip'], authenticated: Boolean(request.headers.authorization),
      cookie: request.headers.cookie, ua: request.headers['user-agent'] })
    if (request.url.endsWith('/redirects') && !ruleFeedAvailable) {
      response.writeHead(503).end()
      return
    }
    const body = []
    for await (const bytes of request) body.push(bytes)
    const result = await a.request(request.url, { method: request.method, headers: request.headers,
      ...(!['GET', 'HEAD'].includes(request.method) ? { body: Buffer.concat(body) } : {}) })
    response.writeHead(result.status, Object.fromEntries(result.headers))
    response.end(Buffer.from(await result.arrayBuffer()))
  }, errors))
  const installationOrigin = 'http://127.0.0.1:' + await listen(upstream)
  cleanup.push(() => closeServer(upstream))
  a = await installation({ origin: installationOrigin })
  cleanup.push(() => a.close())
  await a.clock(Date.parse('2026-10-05T12:00:00Z'))

  const website = createServer(serve(async (request, response) => {
    if (request.url.startsWith('/api/vane-forward/')) { response.writeHead(404).end(); return }
    if (request.url.startsWith(prefix + '/')) {
      const socketIP = request.socket.remoteAddress
      assert.ok(socketIP, 'Attest the accepted TCP socket, never a fixture address or forwarded browser header')
      browserDoors.push({ path: request.url, ip: socketIP, cookie: request.headers.cookie, authorization: request.headers.authorization })
      const headers = { ...request.headers, 'x-vane-ingress-ip': socketIP }
      delete headers['x-forwarded-for']
      delete headers.forwarded
      // Next is private loopback. The public site's Host and Origin stay intact.
      return reverse(request, response, nextOrigin, headers)
    }
    return reverse(request, response, nextOrigin, request.headers)
  }, errors))
  siteOrigin = 'http://localhost:' + await listen(website)
  cleanup.push(() => closeServer(website))
  // Let the Worker's probe reach the real public ingress through Miniflare's outbound binding.
  a.fixtureSites[siteOrigin] = request => fetch(request.url, { method: request.method, redirect: 'manual' })
  siteId = await a.addSite({ name: 'synthetic-vane-1', origin: siteOrigin, paths: [], goals: {}, consent: 'not-required', autoEvents: ['404'] })
  const created = await a.post('/api/vane/proxy-connections', {
    operation: 'proxy.create', siteId, hostname: 'localhost', mode: 'external', publicPrefix: prefix,
  }, a.owner)
  assert.equal(created.status, 200)
  const { connection, credential } = await created.json()
  assert.ok(credential)
  const downloaded = await a.request('/api/vane/proxy-setup?' + new URLSearchParams({ siteId, connectionId: connection.id, platform: 'nextjs' }), {
    headers: { cookie: a.owner },
  })
  assert.equal(downloaded.status, 200)
  const setup = await downloaded.json()
  assert.ok(!JSON.stringify(setup).includes(credential), 'Setup contains no server credential')
  const project = join(scratch, 'website')
  await mkdir(project)
  // Every downloaded byte is used unchanged, including route, adapter and config.
  for (const file of setup.files) {
    const path = resolve(project, file.path)
    assert.ok(relative(project, path) && !relative(project, path).startsWith('..'))
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, file.content)
  }
  await writeFile(join(project, 'package.json'), JSON.stringify({ private: true, type: 'module', dependencies }))
  await mkdir(join(project, 'app'), { recursive: true })
  await writeFile(join(project, 'app/layout.js'), 'export default function RootLayout({ children }) { return <html lang="en"><body>{children}</body></html> }\n')
  for (const [path, title, status] of [['pricing', 'Pricing', 200], ['pricng', 'Not found', 404]]) {
    await mkdir(join(project, 'app', path))
    const html = '<!doctype html><meta charset="utf-8"><title>' + title + '</title><h1>' + title + '</h1>'
      + (status === 404 ? '<meta name="vane-404">' : '') + setup.scriptTag
    await writeFile(join(project, 'app', path, 'route.js'), `export function GET() {
      return new Response(${JSON.stringify(html)}, { status: ${status}, headers: {
        'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store',
        'content-security-policy': "default-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'"
      } });
    }\n`)
  }
  const next = await runtime(scratch, t)
  await symlink(join(next.root, 'node_modules'), join(project, 'node_modules'), 'dir')
  const env = { ...process.env, NEXT_TELEMETRY_DISABLED: '1' }
  await completed(process.execPath, [next.binary, 'build', '--webpack'], { cwd: project, env }, 180_000)
  const reservation = createServer()
  const nextPort = await listen(reservation)
  await closeServer(reservation)
  nextOrigin = 'http://127.0.0.1:' + nextPort
  const running = command(process.execPath, [next.binary, 'start', '--hostname', '127.0.0.1', '--port', String(nextPort)], {
    cwd: project, env: { ...env, VANE_PROXY_CREDENTIAL: credential },
  })
  cleanup.push(() => stop(running.child))
  const deadline = Date.now() + 30_000
  let ready = false
  while (Date.now() < deadline) {
    if (running.failure()) throw running.failure()
    if (running.child.exitCode !== null || running.child.signalCode !== null) throw new Error('Next stopped before readiness: ' + running.output())
    try {
      const result = await fetch(nextOrigin + prefix + '/script.js', { signal: AbortSignal.timeout(1000) })
      assert.equal(result.status, 503, 'Private Next refuses requests without ingress socket attestation')
      await result.arrayBuffer()
      ready = true
      break
    } catch (error) {
      if (error instanceof assert.AssertionError) throw error
    }
    await delay(100)
  }
  assert.ok(ready, 'Production Next must become ready: ' + running.output())
  assert.equal(workerDoors.length, 0, 'Unattested private requests never reach Vane')

  // Real HOME, current bundled Chromium, fresh context; no copied OS sessions.
  const browser = await chromium.launch({ headless: true, args: ['--use-mock-keychain', '--password-store=basic'] })
  cleanup.push(() => browser.close())
  const context = await browser.newContext({
    userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/' + browser.version() + ' Safari/537.36',
  })
  // A malicious claimed ingress IP must be overwritten with the real socket IP.
  await context.setExtraHTTPHeaders({ 'x-vane-ingress-ip': '203.0.113.2', 'x-forwarded-for': '203.0.113.2' })
  const page = await context.newPage(), requests = []
  const observed=[];page.on('response',response=>observed.push({path:new URL(response.url()).pathname,status:response.status()}));
  t.after(()=>t.diagnostic('Browser responses: '+JSON.stringify(observed)));
  page.on('request', request => requests.push({ url: request.url(), headers: request.headers() }))
  const doors = ['script.js', 'config/' + siteId, 'collect']
  const responses = doors.map(door => page.waitForResponse(response => response.url() === siteOrigin + prefix + '/' + door))
  const [script, config, collect] = await Promise.all([...responses, page.goto(siteOrigin + '/pricing')])
  assert.deepEqual([script.status(), config.status(), collect.status()], [200, 200, 202])
  assert.equal((await collect.json()).accepted, true)
  for (const door of doors) {
    const browserDoor = browserDoors.find(request => request.path === prefix + '/' + door)
    const workerDoor = workerDoors.find(request => request.path === '/api/vane/proxy/' + connection.id + '/' + door)
    assert.ok(browserDoor && workerDoor, 'Browser and actual Worker both receive ' + door)
    assert.equal(workerDoor.ip, browserDoor.ip, 'Downloaded handler forwards ingress socket IP through the actual Next rewrite')
    assert.equal(workerDoor.authenticated, true)
    assert.ok(!workerDoor.cookie && !browserDoor.cookie && !browserDoor.authorization)
  }
  assert.ok(requests.every(request => new URL(request.url).origin === siteOrigin), 'Browser uses only first-party network requests')
  assert.ok(requests.every(request => !JSON.stringify(request).includes(credential)), 'Server credential never reaches browser requests')
  assert.ok(![await script.text(), await config.text(), await collect.text(), await page.content()].some(body => body.includes(credential)))
  assert.deepEqual(errors, [], 'Real network edges complete without hidden errors')
  const summary = await a.request('/api/vane/summary?' + new URLSearchParams({ siteId, from: '2026-10-05', to: '2026-10-06' }), { headers: { cookie: a.owner } })
  assert.equal(summary.status, 200)
  const report = await summary.json()
  assert.deepEqual([report.transport.proxy, report.transport.direct, report.transport.unknown, report.transport.total], [1, 0, 0, 1])
  const dump = await a.dump(), stored = JSON.stringify(dump)
  const visitorIP = browserDoors.find(request => request.path === prefix + '/collect').ip
  const userAgent = workerDoors.find(request => request.path.endsWith('/collect')).ua
  assert.ok(userAgent)
  // Infrastructure origins contain the same loopback address by design; remove
  // that exact configured URL before checking the entire persisted database.
  assert.ok(!stored.replaceAll(installationOrigin, '[installation-origin]').includes(visitorIP), 'Raw visitor IP is absent from custody')
  assert.ok(!stored.includes(userAgent) && !stored.includes(credential), 'Raw UA and raw credential are absent from custody')
  assert.equal(dump.vane_events.filter(event => event.site_id === siteId && event.kind === 'pageview' && event.path === '/pricing' && event.transport === 'proxy').length, 1)
  t.diagnostic('Actual Next build/start + unchanged downloaded rewrite/handler/adapter + TCP ingress + Worker: script/config 200, collect 202; proxy=1/direct=0; no raw visitor metadata or credential stored. Nginx binary not exercised.')

  const from = '2026-10-05', to = '2026-10-06', source = '/pricng', destination = '/pricing'
  const range = new URLSearchParams({ siteId, from, to })
  const owner = { headers: { cookie: a.owner } }
  const readReport = async () => (await a.request('/api/vane/summary?' + range, owner)).json()
  const redirectNotes = async () => (await readReport()).annotations.filter(note => note.kind === 'agent-change')
  const getLive = () => fetch(siteOrigin + source, { redirect: 'manual' })
  const feed = '/api/vane/proxy/' + connection.id + '/redirects'
  const prepare = (input = {}) => a.post('/api/vane/agent/draft', {
    siteId, source, connectionId: connection.id, target: 'nextjs', from, to, ...input,
  }, a.owner)
  assert.equal((await a.request(feed)).status, 401, 'The rules are server-only')
  for (let i = 0; i < 2; i++) {
    const recorded = page.waitForResponse(response => response.url() === siteOrigin + prefix + '/event')
    assert.equal((await page.goto(siteOrigin + source)).status(), 404)
    assert.equal((await recorded).status(), 202)
  }
  assert.equal((await readReport()).automaticEvents.find(row => row.kind === '404' && row.label === source).count, 2)

  const staleResponse = await prepare({ destination })
  assert.equal(staleResponse.status, 201)
  const stale = await staleResponse.json()
  const site = (await (await a.request('/api/vane/sites', owner)).json()).find(site => site.id === siteId)
  const settings = await a.post('/api/vane/commands', { command: 'site.configure', input: {
    siteId, name: site.name, origin: site.origin, config: { ...site.config, currency: 'CAD' },
  } }, a.owner)
  assert.equal(settings.status, 201)
  assert.equal((await a.form({ operation: 'proposal.approve', id: (await settings.json()).id }, a.owner)).status, 303)
  const refused = await a.post('/api/vane/agent/ship', { siteId, id: stale.id, target: 'nextjs', approved: true }, a.owner)
  assert.equal(refused.status, 409)
  assert.equal((await refused.json()).error, 'redirect_stale')
  assert.equal((await getLive()).status, 404)

  const admin = await browser.newContext()
  cleanup.push(() => admin.close())
  await admin.addCookies(a.owner.split('; ').map(pair => {
    const separator = pair.indexOf('=')
    return { name: pair.slice(0, separator), value: pair.slice(separator + 1), url: installationOrigin }
  }))
  const review = await admin.newPage()
  const reportUrl = installationOrigin + '/app/sites/' + siteId + '?from=' + from + '&to=' + to
  await review.goto(reportUrl)
  await review.getByRole('link', { name: 'Draft a redirect' }).click()
  assert.equal(await review.getByLabel('Broken path').inputValue(), source)
  assert.equal(await review.locator('#redirect-' + stale.id).getByRole('button', { name: 'Approve and publish redirect' }).count(), 0)
  await review.getByRole('button', { name: 'Draft redirect', exact: true }).click()
  const draftId = new URL(review.url()).hash.replace('#redirect-', '')
  const reviewed = review.locator('#redirect-' + draftId)
  assert.equal(await reviewed.getByRole('heading').textContent(), 'Redirect /pricng to /pricing')
  assert.match(await reviewed.textContent(), /Draft awaiting owner approval.*2 recorded 404 events/s)
  assert.equal((await getLive()).status, 404, 'Drafts leave the broken URL untouched')
  assert.deepEqual(await redirectNotes(), [])

  const approval = { siteId, id: draftId, target: 'nextjs', approved: true }
  assert.equal((await a.post('/api/vane/agent/ship', { ...approval, approved: false }, a.owner)).status, 409)
  assert.equal((await a.post('/api/vane/agent/ship', approval)).status, 401)
  assert.equal((await a.post('/api/vane/agent/ship', approval, a.owner, { origin: 'https://foreign.example' })).status, 403)
  const viewer = await a.invite('redirect-viewer@example.test', 'member')
  assert.equal((await a.post('/api/vane/agent/ship', approval, viewer)).status, 403)
  const otherSiteId = await a.addSite({ origin: 'https://other.example' })
  assert.equal((await a.post('/api/vane/agent/ship', { ...approval, siteId: otherSiteId }, a.owner)).status, 404)
  assert.equal((await prepare({ siteId: otherSiteId })).status, 404)
  const otherConnection = await a.post('/api/vane/proxy-connections', {
    operation: 'proxy.create', siteId: otherSiteId, hostname: 'other.example', mode: 'external', publicPrefix: prefix,
  }, a.owner)
  assert.equal(otherConnection.status, 200)
  const other = await otherConnection.json()
  const rules = (path, key, headers = {}) => a.request(path, { headers: { authorization: 'Bearer ' + key, ...headers } })
  assert.equal((await prepare({ destination: '//other.example/pricing' })).status, 400)
  assert.equal((await prepare({ destination: false })).status, 400)
  await reviewed.getByRole('button', { name: 'Approve and publish redirect' }).click()
  assert.match(await reviewed.textContent(), /Approved · awaiting live verification/)
  assert.equal((await a.post('/api/vane/agent/ship', approval, a.owner)).status, 409)
  const live = await getLive()
  assert.equal(live.status, 307)
  assert.equal(live.headers.get('location'), siteOrigin + destination)
  assert.equal(live.headers.get('cache-control'), 'no-store')
  assert.equal((await rules(feed, other.credential)).status, 401, 'Another site’s proxy credential cannot read live rules')
  assert.equal((await rules(feed, credential, { origin: siteOrigin })).status, 404, 'The feed refuses browser Origins')
  const ownRules = await rules(feed, credential)
  assert.equal(ownRules.status, 200)
  assert.deepEqual(await ownRules.json(), [{ source, destination }])
  const otherRules = await rules('/api/vane/proxy/' + other.connection.id + '/redirects', other.credential)
  assert.equal(otherRules.status, 200)
  assert.deepEqual(await otherRules.json(), [])
  const queryVisit = await fetch(siteOrigin + source + '?ref=fixture', { redirect: 'manual' })
  assert.equal(queryVisit.headers.get('location'), siteOrigin + destination, 'The original query is discarded')
  assert.deepEqual(await redirectNotes(), [], 'Approval alone adds no chart annotation')
  const pricing = page.waitForResponse(response => response.url() === siteOrigin + prefix + '/collect')
  assert.equal((await page.goto(siteOrigin + source)).status(), 200)
  assert.equal(page.url(), siteOrigin + destination)
  assert.equal((await pricing).status(), 202)
  assert.equal((await readReport()).automaticEvents.find(row => row.kind === '404' && row.label === source).count, 2)

  const verify = () => a.post('/api/vane/agent/redirect/verify', { siteId, id: draftId }, a.owner)
  ruleFeedAvailable = false
  assert.equal((await getLive()).status, 404, 'An unavailable rule feed uses ordinary Next routing')
  assert.equal((await verify()).status, 409)
  assert.deepEqual(await redirectNotes(), [], 'A failed live check adds no annotation')
  ruleFeedAvailable = true
  await reviewed.getByRole('button', { name: 'Verify live redirect' }).click()
  assert.match(await reviewed.textContent(), /Live redirect verified/)
  assert.equal((await verify()).status, 200, 'Repeating verification is safe')
  assert.deepEqual((await redirectNotes()).map(note => [note.day, note.text]), [[from, 'Redirect verified: /pricng → /pricing']])
  await review.goto(reportUrl)
  assert.equal(await review.getByRole('list', { name: 'Chart annotations' }).locator('[data-annotation-kind="agent-change"]').count(), 1)
  assert.equal(await review.locator('line.vane-chart-annotation').filter({ hasText: 'Redirect verified: /pricng → /pricing' }).count(), 1)
  const archive = await a.archive()
  assert.ok(!Object.hasOwn(archive.payload.tables, 'vane_redirect_rules'), 'History exports carry no live redirect authority')
  const restored = await installation()
  cleanup.push(() => restored.close())
  assert.equal((await restored.post('/api/vane/restore', { archive }, restored.owner)).status, 200)
  const restoredArchive = await restored.archive()
  for (const table of ['vane_agent_work', 'vane_annotations']) {
    assert.deepEqual(restoredArchive.payload.tables[table], archive.payload.tables[table], table + ' round-trips every exported field')
  }
  assert.deepEqual((await restored.dump()).vane_redirect_rules, [])

  await a.clock(Date.parse('2027-03-01T12:00:00Z'))
  assert.equal((await a.form({ operation: 'history.retention', siteId }, a.owner)).status, 303)
  const work = await a.request('/api/vane/agent/work?' + new URLSearchParams({ siteId, id: draftId }), owner)
  assert.deepEqual(await work.json(), [], 'Expired analytics evidence is removed')
  assert.equal((await getLive()).status, 307, 'Approved routing survives evidence retention')

  assert.equal((await a.post('/api/vane/agent/redirect/revoke', { siteId, id: draftId }, a.owner)).status, 200)
  assert.equal((await getLive()).status, 404, 'Revocation takes effect on the next page request')
  assert.equal((await redirectNotes()).length, 1, 'The chart preserves the verified history')
  assert.ok(workerDoors.filter(door => door.path === feed).every(door => door.authenticated && !door.ip && !door.cookie))
  assert.deepEqual(errors, [], 'Real network edges complete without hidden errors')
  await context.close()
})
