import test from 'node:test'
import { execFileSync } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from '@playwright/test'
import { assert, DESKTOP_CHROME, withApp } from './vane-helpers.mjs'

const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

async function store(t, directory, password) {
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
    '--mount', 'type=bind,src=' + join(directory, 'woocommerce') + ',dst=/var/www/html/wp-content/plugins/woocommerce,readonly',
    'wordpress:6.9.4-php8.3-apache')
  const origin = 'http://' + docker('port', id, '80/tcp')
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
  docker('exec', '-e', 'VANE_TEST_ADMIN_PASSWORD', id, 'php', '/tmp/vane-fixture.php', 'install', origin)
  docker('exec', id, 'php', '/tmp/vane-fixture.php', 'products', origin)
  return origin
}

test('INSTALL-002 WordPress installs the Vane ZIP and a WooCommerce order completes the funnel once', { timeout: 180_000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'vane-wordpress-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  execFileSync('curl', ['-fsSL', 'https://downloads.wordpress.org/plugin/woocommerce.10.5.3.zip',
    '-o', join(directory, 'woocommerce.zip')])
  execFileSync('unzip', ['-q', join(directory, 'woocommerce.zip'), '-d', directory])
  const password = randomBytes(24).toString('hex')
  const origin = await store(t, directory, password)
  const app = await withApp(t)
  const site = await app.addSite({ origin, paths: [], autoEvents: ['outbound', 'download', '404', 'form'] })
  const other = await app.addSite({ origin: 'https://other.example.test', paths: [] })
  const owner = { headers: { cookie: app.owner } }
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
    await ctx.route('**/*', async route => {
      const request = route.request()
      const url = new URL(request.url())
      if (url.origin === origin) return route.continue()
      if (url.origin !== app.origin) return route.abort()
      const response = await app.request(url.pathname + url.search, {
        method: request.method(), headers: await request.allHeaders(), body: request.postDataBuffer() ?? undefined,
      })
      return route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers),
        body: Buffer.from(await response.arrayBuffer()) })
    })
    return ctx
  }

  const admin = await (await context()).newPage()
  await admin.goto(origin + '/wp-login.php')
  await admin.locator('#user_login').fill('fern-admin')
  await admin.locator('#user_pass').fill(password)
  await admin.locator('#wp-submit').click()
  await admin.goto(origin + '/wp-admin/plugin-install.php?tab=upload')
  await admin.locator('#pluginzip').setInputFiles(plugin)
  await admin.getByRole('button', { name: 'Install Now' }).click()
  await admin.getByRole('link', { name: 'Activate Plugin' }).click()
  await admin.goto(origin + '/wp-admin/options-general.php?page=vane-analytics')
  for (const [field, text] of [['tracker', 'Tracker URL'], ['site', 'Site token'], ['dashboard', 'Dashboard URL']]) {
    await admin.getByLabel(text).fill(value(field))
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

  const buyer = await (await context()).newPage()
  const collected = () => buyer.waitForResponse(r => new URL(r.url()).pathname === '/api/vane/collect' && r.status() === 202)
  const event = name => buyer.waitForResponse(r => new URL(r.url()).pathname === '/api/vane/custom'
    && r.request().method() === 'POST' && r.request().postDataJSON().name === name)
  const action = async (name, run) => {
    const [response] = await Promise.all([event(name), run()])
    assert.equal(response.status(), 202, await response.text())
    return response.request().postDataJSON()
  }
  await action('Product view', () => buyer.goto(origin + '/product/fern-tee/'))
  await buyer.locator('input.qty').fill('2')
  await action('Add to cart', () => buyer.getByRole('button', { name: 'Add to cart' }).click())
  await action('Begin checkout', () => buyer.goto(origin + '/checkout/'))
  for (const [key, text] of Object.entries({
    first_name: 'Fern', last_name: 'Buyer', address_1: '100 Example Lane',
    city: 'Example City', postcode: '90210', phone: '5550100123', email: 'buyer@example.test',
  })) await buyer.locator('#billing_' + key).fill(text)
  await buyer.locator('#payment_method_cod').check()
  const purchase = await action('Purchase', () => buyer.getByRole('button', { name: 'Place order' }).click())
  assert.deepEqual(purchase.items, [{ sku: 'FERN-TEE', name: 'Fern Tee', quantity: 2, price: 24.5, category: 'Shirts' }])
  assert.equal(purchase.currency, 'USD')

  const [repeated] = await Promise.all([event('Purchase'), buyer.reload()])
  assert.deepEqual(await repeated.json(), { accepted: true, duplicate: true })
  assert.equal(repeated.request().postDataJSON().id, purchase.id)
  const receipt = new URL(buyer.url())
  receipt.search = ''
  await Promise.all([collected(), buyer.goto(receipt.href)])
  assert.doesNotMatch(await buyer.content(), /"Purchase"/)

  const summary = async id => (await app.request('/api/vane/summary?siteId=' + id, owner)).json()
  const report = await summary(site)
  assert.deepEqual(report.funnels.find(f => f.name === 'Ecommerce').steps.map(step => step.visits), [1, 1, 1, 1])
  assert.deepEqual(report.products.map(row => [row.sku, row.name, row.category, row.currency, row.views, row.added, row.checkouts, row.purchased, row.revenue]),
    [['FERN-TEE', 'Fern Tee', 'Shirts', 'USD', 1, 2, 2, 2, 49]])
  assert.ok(report.pages.some(page => page.label === '/checkout/order-received/'))
  assert.ok(!report.pages.some(page => page.label === '/admin-check/' || /order-received\/\d/.test(page.label)))
  assert.deepEqual((await summary(other)).products, [])
  const reportHtml = await (await app.request('/app/sites/' + site + '?section=report', owner)).text()
  assert.match(reportHtml, /data-funnel="Ecommerce"/)
  assert.match(reportHtml, /\$49\.00/)
})
