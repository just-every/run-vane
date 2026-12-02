import test from 'node:test'
import { execFileSync } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from '@playwright/test'
import { assert, DESKTOP_CHROME, installation } from './vane-helpers.mjs'

const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

async function store(t, directory, password, format) {
  const id = 'vane-wordpress-' + randomUUID().slice(0, 8)
  const db = id + '-db'
  const dbPassword = randomBytes(24).toString('hex')
  process.env.VANE_TEST_ADMIN_PASSWORD = password
  process.env.MARIADB_PASSWORD = process.env.WORDPRESS_DB_PASSWORD = dbPassword
  t.after(() => {
    for (const name of [id, db]) {
      try { docker('rm', '-fv', name) } catch {}
    }
    docker('network', 'rm', id)
    for (const name of ['VANE_TEST_ADMIN_PASSWORD', 'MARIADB_PASSWORD', 'WORDPRESS_DB_PASSWORD']) delete process.env[name]
  })
  docker('network', 'create', id)
  docker('run', '-d', '--name', db, '--network', id,
    '-e', 'MARIADB_DATABASE=wordpress', '-e', 'MARIADB_USER=wordpress', '-e', 'MARIADB_PASSWORD',
    '-e', 'MARIADB_RANDOM_ROOT_PASSWORD=yes', 'mariadb:11.4')
  docker('run', '-d', '--name', id, '--network', id, '-p', '127.0.0.1::80',
    '-e', 'WORDPRESS_DB_HOST=' + db, '-e', 'WORDPRESS_DB_USER=wordpress',
    '-e', 'WORDPRESS_DB_PASSWORD', '-e', 'WORDPRESS_DB_NAME=wordpress',
    '-e', "WORDPRESS_CONFIG_EXTRA=define('FS_METHOD', 'direct');",
    '--mount', 'type=bind,src=' + join(directory, 'woocommerce') + ',dst=/var/www/html/wp-content/plugins/woocommerce,readonly',
    'wordpress:6.9.4-php8.3-apache')
  const address = docker('port', id, '80/tcp')
  const origin = 'http://' + (format === 'block' ? address.replace(/^127\.0\.0\.1:/, 'localhost:') : address)
  let installed = false
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      installed = (await fetch(origin + '/wp-admin/install.php')).ok
      if (installed) break
    } catch {}
    await delay(500)
  }
  assert.ok(installed, 'WordPress and MariaDB started')
  const fixture = new URL('./fixtures/wordpress/setup.php', import.meta.url).pathname
  docker('cp', fixture, id + ':/tmp/vane-fixture.php')
  docker('exec', id, 'chmod', '644', '/tmp/vane-fixture.php')
  docker('exec', '--user', 'www-data', '-e', 'VANE_TEST_ADMIN_PASSWORD', id, 'php', '/tmp/vane-fixture.php', 'install', origin)
  docker('exec', '--user', 'www-data', id, 'php', '/tmp/vane-fixture.php', 'products', format)
  return origin
}

async function serveVane(t) {
  const server = createServer()
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  t.after(() => {
    server.closeAllConnections()
    return new Promise(resolve => server.close(resolve))
  })
  const origin = 'http://127.0.0.1:' + server.address().port
  const app = await installation({ origin })
  t.after(() => app.close())
  server.on('request', async (incoming, outgoing) => {
    try {
      const chunks = []
      for await (const chunk of incoming) chunks.push(chunk)
      const response = await app.request(incoming.url, {
        method: incoming.method, headers: incoming.headers,
        body: chunks.length ? Buffer.concat(chunks) : undefined,
      })
      outgoing.writeHead(response.status, Object.fromEntries(response.headers))
      outgoing.end(Buffer.from(await response.arrayBuffer()))
    } catch {
      outgoing.writeHead(500).end()
    }
  })
  return app
}

async function checkout(t, format) {
  const block = format === 'block'
  const directory = await mkdtemp(join(tmpdir(), 'vane-wordpress-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  execFileSync('curl', ['-fsSL', 'https://downloads.wordpress.org/plugin/woocommerce.10.5.3.zip',
    '-o', join(directory, 'woocommerce.zip')])
  execFileSync('unzip', ['-q', join(directory, 'woocommerce.zip'), '-d', directory])
  const password = randomBytes(24).toString('hex')
  const origin = await store(t, directory, password, format)
  const app = await serveVane(t)
  const site = await app.addSite({ origin, paths: [], autoEvents: ['outbound', 'download', '404', 'form'] })
  const other = await app.addSite({ origin: 'https://other.example.test', paths: [] })
  const owner = { headers: { cookie: app.owner } }
  const prefix = block ? '/metrics/vane' : '/api/vane'
  if (block) {
    const registered = await app.post('/api/vane/proxy-connections', {
      operation: 'proxy.create', siteId: site, hostname: 'localhost', mode: 'worker', publicPrefix: prefix,
    }, app.owner)
    assert.equal(registered.status, 200, 'register the WordPress first-party tracker path')
  }
  const summary = async id => {
    const response = await app.request('/api/vane/summary?siteId=' + id, owner)
    assert.equal(response.status, 200)
    return response.json()
  }
  const settings = await (await app.request('/app/sites/' + site + '?section=settings', owner)).text()
  const value = key => settings.match(new RegExp('data-wordpress-' + key + '>([^<]+)'))?.[1]
  assert.equal(value('site'), site)
  const download = settings.match(/href="([^"]+)">Download the Vane Analytics plugin/)?.[1]
  assert.ok(download, 'Vane offers the installable plugin from its site settings')
  const bundle = await app.request(download)
  assert.equal(bundle.headers.get('content-type'), 'application/zip')
  const plugin = join(directory, 'vane-analytics.zip')
  await writeFile(plugin, Buffer.from(await bundle.arrayBuffer()))

  const browser = await chromium.launch()
  t.after(() => browser.close())
  async function context() {
    const ctx = await browser.newContext({ userAgent: DESKTOP_CHROME })
    ctx.setDefaultTimeout(12_000)
    await ctx.route(/^https:\/\//, route => route.abort())
    if (block) {
      // This is the local stand-in for routing the registered path to the Cloudflare Worker.
      await ctx.route(origin + prefix + '/**', async route => {
        const request = route.request()
        const response = await app.request(new URL(request.url()).pathname, {
          method: request.method(),
          headers: { ...request.headers(), 'x-original-url': request.url(), 'cf-connecting-ip': '198.51.100.27' },
          body: request.postDataBuffer() ?? undefined,
        })
        await route.fulfill({
          status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()),
        })
      })
    }
    return ctx
  }

  const admin = await (await context()).newPage()
  await admin.goto(origin + '/wp-login.php')
  await admin.locator('#user_login').fill('fern-admin')
  await admin.locator('#user_pass').fill(password)
  await admin.locator('#wp-submit').click()
  await admin.waitForURL('**/wp-admin/**', { waitUntil: 'domcontentloaded' })
  await admin.goto(origin + '/wp-admin/plugin-install.php?tab=upload')
  await admin.locator('#pluginzip').setInputFiles(plugin)
  await admin.getByRole('button', { name: 'Install Now' }).click()
  await admin.waitForURL('**/wp-admin/update.php?action=upload-plugin')
  const activation = admin.getByRole('link', { name: 'Activate Plugin' })
  assert.equal(await activation.count(), 1, (await admin.locator('body').innerText()).slice(-800))
  await activation.click()
  await admin.waitForURL('**/wp-admin/plugins.php?*', { waitUntil: 'domcontentloaded' })
  await admin.goto(origin + '/wp-admin/options-general.php?page=vane-analytics')
  for (const [field, text] of [['tracker', 'Tracker URL'], ['site', 'Site token'], ['dashboard', 'Dashboard URL']]) {
    const setting = block && field === 'tracker' ? origin + prefix + '/script.js' : value(field)
    await admin.getByLabel(text).fill(setting)
  }
  assert.equal(await admin.getByLabel('Exclude logged-in administrators').isChecked(), true)
  await admin.getByRole('button', { name: 'Save Changes' }).click()
  await admin.getByText('Settings saved.').waitFor()
  await admin.goto(origin + '/wp-admin/index.php')
  assert.equal(await admin.locator('#vane_analytics').getByRole('link', { name: 'Open Vane dashboard' }).getAttribute('href'), value('dashboard'))
  await admin.goto(origin + '/admin-check/')
  assert.equal(await admin.locator('script[data-site]').count(), 0)
  await admin.goto(origin + '/product/fern-tee/')
  assert.equal(await admin.locator('script[data-site]').count(), 0)

  assert.equal((await summary(site)).pageviews, 0, 'the administrator generated no pageviews')
  const buyer = await (await context()).newPage()
  const isCollection = r => new URL(r.url()).pathname === prefix + '/collect' && r.status() === 202
  const collected = () => buyer.waitForResponse(isCollection)
  const event = name => buyer.waitForResponse(r => new URL(r.url()).pathname === prefix + '/custom'
    && r.request().method() === 'POST' && r.request().postDataJSON().name === name)
  const action = async (name, run) => {
    const [response] = await Promise.all([event(name), run()])
    assert.equal(response.status(), 202, name)
    return response.request().postDataJSON()
  }
  // Wait for the admitted product page and its queued ecommerce event before interacting.
  await action('Product view', () => buyer.goto(origin + '/product/fern-tee/', { waitUntil: 'domcontentloaded' }))
  await buyer.locator('input.qty').fill('2')
  await action('Add to cart', () => buyer.getByRole('button', { name: 'Add to cart' }).click())
  await action('Begin checkout', () => buyer.goto(origin + '/checkout/'))
  await buyer.locator(block ? '.wc-block-checkout__form' : 'form.checkout').waitFor()
  if (block) {
    await buyer.getByRole('button', { name: 'Add coupons' }).click()
    await buyer.getByLabel('Enter code').fill('one-cent')
    await buyer.getByRole('button', { name: 'Apply', exact: true }).click()
    await buyer.getByText('one-cent', { exact: true }).waitFor()
  }
  for (const [key, text] of Object.entries({
    first_name: 'Fern', last_name: 'Buyer', address_1: '100 Example Lane',
    city: 'Example City', postcode: '90210', phone: '5550100123', email: 'buyer@example.test',
  })) {
    const selector = block ? key === 'email' ? '#email' : '#billing-' + key : '#billing_' + key
    await buyer.locator(selector).fill(text)
  }
  await buyer.locator(block ? 'input[type="radio"][value="cod"]' : '#payment_method_cod').check()
  const purchase = await action('Purchase', () => buyer.getByRole('button', { name: 'Place order' }).click())
  const tee = { sku: 'FERN-TEE', name: 'Fern Tee', category: 'Shirts' }
  assert.deepEqual(purchase.items, block
    ? [{ ...tee, quantity: 1, price: 24.49 }, { ...tee, quantity: 1, price: 24.5 }]
    : [{ ...tee, quantity: 2, price: 24.5 }])
  assert.equal(purchase.currency, 'USD')

  const [repeated] = await Promise.all([event('Purchase'), buyer.reload()])
  assert.equal(repeated.status(), 200, 'Vane acknowledged the receipt replay without creating an event')
  assert.equal(repeated.request().postDataJSON().id, purchase.id)
  assert.equal(await repeated.request().headerValue('referer'), origin + '/', 'analytics receives only the receipt origin')
  const receipt = new URL(buyer.url())
  receipt.search = ''
  await Promise.all([collected(), buyer.goto(receipt.href)])
  assert.equal((await buyer.content()).includes('"Purchase"'), false, 'a receipt without its key contains no purchase event')

  const report = await summary(site)
  assert.equal(report.transport.proxy, block ? report.pageviews : 0)
  const revenue = block ? 48.99 : 49
  assert.deepEqual([report.revenue.orders, report.revenue.total, report.revenue.currency], [1, revenue, 'USD'])
  assert.deepEqual(report.funnels.find(f => f.name === 'Ecommerce').steps.map(step => step.visits), [1, 1, 1, 1])
  // Classic WooCommerce renders the product again after adding to cart.
  assert.deepEqual(report.products.map(row => [row.sku, row.name, row.category, row.currency, row.views, row.added, row.checkouts, row.purchased, row.revenue]),
    [['FERN-TEE', 'Fern Tee', 'Shirts', 'USD', 2, 2, 2, 2, revenue]])
  assert.ok(report.pages.some(page => page.label === '/checkout/order-received/'))
  assert.ok(!report.pages.some(page => page.label === '/admin-check/' || /order-received\/\d/.test(page.label)))
  assert.deepEqual((await summary(other)).products, [])
  const reportHtml = await (await app.request('/app/sites/' + site + '?section=report', owner)).text()
  assert.match(reportHtml, /data-funnel="Ecommerce"/)
  assert.ok(reportHtml.includes('$' + revenue.toFixed(2)))

  const automatic = kind => buyer.waitForResponse(r => new URL(r.url()).pathname === prefix + '/event'
    && r.request().method() === 'POST' && r.request().postDataJSON().kind === kind)
  async function automaticAction(kind, run, detail) {
    const [response] = await Promise.all([automatic(kind), run()])
    assert.equal(response.status(), 202, kind)
    assert.equal(response.request().postDataJSON().prop, detail)
  }
  await automaticAction('404', () => buyer.goto(origin + '/no-such-page/'), '/no-such-page/')
  await Promise.all([collected(), buyer.goto(origin + '/automatic-events/')])
  await buyer.evaluate(() => {
    document.querySelectorAll('a[href*="docs.example.test"], a[href="/manual.pdf"]').forEach(link => {
      link.addEventListener('click', event => event.preventDefault())
    })
    document.querySelector('#vane-fixture-form').addEventListener('submit', event => event.preventDefault())
  })
  await automaticAction('outbound', () => buyer.getByRole('link', { name: 'External link' }).click(), 'https://docs.example.test/help')
  await automaticAction('download', () => buyer.getByRole('link', { name: 'Download manual' }).click(), origin + '/manual.pdf')
  await automaticAction('form', () => buyer.getByRole('button', { name: 'Send form' }).click(), 'vane-fixture-form')
  await admin.goto(origin + '/wp-admin/options-general.php?page=vane-analytics')
  await admin.getByLabel('Exclude logged-in administrators').uncheck()
  await admin.getByRole('button', { name: 'Save Changes' }).click()
  await admin.getByText('Settings saved.').waitFor()
  const adminCollected = admin.waitForResponse(isCollection)
  await admin.goto(origin + '/admin-check/')
  await adminCollected
  assert.ok((await summary(site)).pages.some(page => page.label === '/admin-check/'))
  await buyer.context().close()
  await admin.context().close()
}

for (const format of ['classic', 'block']) {
  test(`INSTALL-002 WordPress installs the Vane ZIP and WooCommerce ${format} checkout completes the funnel once`,
    { timeout: 180_000 }, t => checkout(t, format))
}
