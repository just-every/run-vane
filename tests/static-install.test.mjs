import test from 'node:test'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium, expect } from '@playwright/test'
import { assert, DESKTOP_CHROME, fixture, installation, movein } from './vane-helpers.mjs'

async function listen(t, handler, hostname = '127.0.0.1') {
  const requests = []
  const server = createServer((request, response) => {
    requests.push(handler(request, response))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    const closed = new Promise(resolve => server.close(resolve))
    // Chromium can leave unused sockets open, and cancelled requests can outlive their sockets.
    server.closeAllConnections()
    await closed
    await Promise.all(requests)
  })
  return `http://${hostname}:${server.address().port}`
}

test('INSTALL-004: copy each static host guide into a fixture, verify its first pageview and report a form submission', async t => {
  const trackedForms = []
  // Use HTTP for both browser origins so native form redirects reach the built Worker and the fixture.
  const origin = await listen(t, async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const body = chunks.length ? Buffer.concat(chunks) : undefined
    const output = await app.request(request.url, {
      method: request.method,
      headers: request.headers,
      body,
    })
    if (request.url === '/api/vane/custom' && request.method === 'POST') {
      trackedForms.push({ status: output.status, body: body.toString() })
    }
    response.writeHead(output.status, Object.fromEntries(output.headers)).end(Buffer.from(await output.arrayBuffer()))
  })
  const app = await installation({ origin })
  t.after(() => app.close())
  await app.clock(Date.parse('2026-10-05T12:00:00Z'))
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const context = await browser.newContext({ userAgent: DESKTOP_CHROME })
  const visitorContext = await browser.newContext({ userAgent: DESKTOP_CHROME })
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: app.origin })
  const [name, value] = app.owner.split('=')
  await context.addCookies([{ name, value, url: app.origin }])

  for (const [host, path] of [['Netlify', '/'], ['Vercel', '/'], ['GitHub Pages', '/repository/']]) {
    await t.test(host, async t => {
      const projectSite = host === 'GitHub Pages'
      const alternateOrigin = 'https://alternate.example'
      let html = ''
      const checks = []
      const submissions = []
      const origin = await listen(t, async (request, response) => {
        if (request.method === 'POST' && [path, '/submit'].includes(request.url)) {
          const chunks = []
          for await (const chunk of request) chunks.push(chunk)
          submissions.push(new URLSearchParams(Buffer.concat(chunks).toString()).get('message'))
          response.writeHead(303, { location: '/thanks' }).end()
        } else if (request.url === path) {
          if (request.headers['user-agent'] === 'Vane installation check') checks.push(request.url)
          response.writeHead(200, {
            'content-type': 'text/html',
            'content-security-policy': `default-src 'none'; script-src ${app.origin}; connect-src ${app.origin}; form-action 'self'`,
          }).end(html)
        } else if (request.url === '/thanks') {
          response.writeHead(200, { 'content-type': 'text/html' }).end('<h1>Message received</h1>')
        } else {
          response.writeHead(404).end()
        }
      }, 'localhost')
      app.fixtureSites[origin] = request => fetch(request.url, { headers: request.headers, redirect: 'manual' })

      const id = await app.addSite({
        name: `${host} fixture`, origin, paths: [projectSite ? '/repository/**' : path], goals: {},
        origins: projectSite ? [alternateOrigin] : [],
      })
      const settings = await context.newPage()
      const visitor = await visitorContext.newPage()
      t.after(() => Promise.all([settings.close(), visitor.close()]))

      await settings.goto(`${app.origin}/app/sites/${id}?section=settings`)
      await settings.getByRole('link', { name: host, exact: true }).click()
      const heading = settings.getByRole('heading', { name: `Install Vane on ${host}`, exact: true })
      await expect(heading).toBeVisible()
      const guide = heading.locator('..')
      await guide.getByRole('link', { name: 'this site’s consent settings' }).click()
      await expect(settings.locator('#install-consent')).toBeInViewport()
      const copy = async label => {
        const button = guide.getByRole('button', { name: label, exact: true })
        await button.click()
        await expect(button.locator('..').getByRole('status')).toHaveText('Copied')
        return settings.evaluate(() => navigator.clipboard.readText())
      }
      const script = await copy('Copy script')
      assert.ok(script.includes(`src="${app.origin}/vane.js" data-site="${id}"`))
      const form = await copy('Copy form example')
      if (host === 'Netlify') assert.match(form, /name="contact".*data-netlify="true"/)
      else assert.match(form, /action="https:\/\/forms\.example\/submit"/)
      const reportLink = async name => {
        const url = new URL(await guide.getByRole('link', { name }).getAttribute('href'), app.origin)
        url.searchParams.set('from', '2026-10-05')
        url.searchParams.set('to', '2026-10-06')
        return url.href
      }
      const pagesReport = await reportLink('Report → Pages')
      const goalsReport = await reportLink('Report → Goals')
      html = `<!doctype html><html lang="en"><head><title>${host} fixture</title>${script}</head><body>${form.replace('https://forms.example/submit', origin + '/submit')}</body></html>`

      if (projectSite) {
        const check = async path => (await app.post('/api/vane/install-check', { siteId: id, path }, app.owner)).json()
        assert.equal((await check()).cause, 'unreachable', 'the project has no site at the host root')
        const egressBefore = app.egress.length
        assert.equal((await check('//other.example/repository/')).cause, 'invalid_path')
        assert.equal(app.egress.length, egressBefore)

        const history = [{ ...fixture.data[0], urlPath: path }]
        const { applied } = await movein(app, id, { data: history, count: 1, page: 1, pageSize: 1 })
        assert.equal(applied.complete, true)
        await app.clock(Date.parse('2026-10-01T12:00:00Z'))
        assert.equal((await app.collect(app.event(id, { path }), alternateOrigin)).status, 202)
        await app.clock(Date.parse('2026-10-05T12:00:00Z'))
      }

      const pageview = visitor.waitForResponse(r => r.url() === app.origin + '/api/vane/collect' && r.request().method() === 'POST')
      let checkFinished = false
      const checkResponse = settings.waitForResponse(r => r.url() === app.origin + '/app/action' && r.request().method() === 'POST').then(response => {
        checkFinished = true
        return response
      })
      await guide.getByRole('link', { name: 'Verify installation' }).click()
      await settings.getByRole('textbox', { name: 'Page path to verify' }).fill(path)
      await Promise.all([
        settings.getByRole('button', { name: 'Verify installation' }).click(),
        (async () => {
          await expect.poll(() => checks.length).toBe(1)
          if (projectSite) {
            await delay(1_100)
            assert.equal(checkFinished, false, 'imported and other-host pageviews do not verify this page')
          }
          await visitor.goto(origin + path)
        })(),
      ])
      assert.equal((await pageview).status(), 202)
      const checked = await checkResponse
      assert.equal(checked.status(), 303)
      assert.match(new URL(checked.headers().location, app.origin).searchParams.get('notice'), /Installation verified/)
      await expect(settings.getByRole('status').filter({ hasText: 'Installation verified' })).toContainText(origin + path)
      assert.deepEqual(checks, [path])

      await visitor.getByRole('textbox', { name: 'Message' }).fill('fixture-only form content')
      await visitor.getByRole('button', { name: 'Send', exact: true }).click()
      await expect(visitor.getByRole('heading', { name: 'Message received' })).toBeVisible()
      assert.deepEqual(submissions, ['fixture-only form content'])
      const siteForms = () => trackedForms.filter(event => JSON.parse(event.body).siteId === id)
      await expect.poll(() => siteForms().map(event => event.status)).toEqual([202])
      assert.ok(!siteForms()[0].body.includes('fixture-only form content'))

      await settings.goto(pagesReport)
      const pages = settings.locator('#pages').getByRole('table', { name: 'Top pages', exact: true })
      const pageLabel = projectSite ? new URL(origin).hostname + path : path
      const row = pages.getByRole('row').filter({ has: settings.getByRole('rowheader', { name: pageLabel, exact: true }) })
      const pageviewsColumn = (await pages.getByRole('columnheader').allTextContents()).indexOf('Pageviews')
      assert.ok(pageviewsColumn >= 0)
      await expect(row.locator('td, th').nth(pageviewsColumn)).toHaveText('1')
      await settings.goto(goalsReport)
      const event = settings.locator('#goals').getByRole('table', { name: 'Custom events', exact: true }).getByRole('row', { name: /^Contact submitted/ })
      await expect(event.getByRole('cell').first()).toHaveText('1')
    })
  }
})
