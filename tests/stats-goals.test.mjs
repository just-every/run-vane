import test from 'node:test'
import { assert, withApp } from './vane-helpers.mjs'

const poster = 'utm_content:is:poster', signup = 'goal:is:signup'
const march10 = { from: '2026-03-10', to: '2026-03-11' }

async function stats(app, site_id) {
 const created = await app.form({ operation: 'apikey.create', kind: 'stats', label: 'Visits', ['site_' + site_id]: 'on' }, app.owner)
 const headers = { authorization: 'Bearer ' + (await created.text()).match(/data-api-key>([^<]+)</)[1] }
 return async (filters, range = march10, status = 200) => {
  const query = new URLSearchParams({ site_id, metrics: 'visits', imported: 'off', ...range })
  for (const filter of filters) query.append('filter', filter)
  const response = await app.request('/api/v1/stats?' + query, { headers })
  const body = await response.json()
  assert.equal(response.status, status, filters.join(', '))
  assert.equal(response.headers.get('cache-control'), 'no-store')
  if (status !== 200) assert.equal(body.results, undefined)
  if (status === 400) assert.deepEqual(body, {
   error: 'goal_not_configured',
   message: 'An exact goal filter is unavailable for this site and date range. Check the goal name and case.',
  })
  return body.results?.visits
 }
}

test('API-001 exact goal filters distinguish a measured zero from an unavailable name without disclosing rules', async t => {
 const a = await withApp(t)
 await a.clock(Date.parse('2026-03-10T10:00Z'))
 const id = await a.addSite({ paths: [], timeZone: 'UTC', goals: { signup: '/thanks' } })
 const other = await a.addSite({ name: 'Other', origin: 'https://other.example', goals: { lead: '/thanks' } })
 const read = await stats(a, id)
 const collect = async (site, path, origin) => assert.equal((await a.collect(a.event(site, { path, utm: { content: 'poster' } }), origin)).status, 202)
 await collect(other, '/thanks', 'https://other.example')
 await collect(id, '/')
 assert.equal(await read([poster, signup]), 0)
 for (const name of ['Signup', 'missing', 'lead', 'pageview', 'constructor', '__proto__']) {
  await read([poster, 'goal:is:' + name], march10, 400)
 }
 await read([signup, 'goal:is:missing'], march10, 400)
 await read(['goal:is:missing'], { ...march10, site_id: other }, 403)
 assert.equal(await read([poster]), 1)
 assert.equal(await read([]), 1)
 await a.clock(Date.parse('2026-03-10T10:01Z'))
 await collect(id, '/thanks')
 assert.equal(await read([poster, signup]), 1)
 assert.equal(await read([poster, 'goal:is_not:missing']), 1)
 assert.equal(await read(['goal:contains:SIGN']), 1)
 assert.equal(await read(['goal:matches:^missing$']), 0)
 assert.equal((await a.form({ operation: 'segment.save', siteId: id, name: 'Case', filters: 'goal:is:Signup' }, a.owner)).status, 303)
 const { id: segment } = await a.inspectDb.prepare('SELECT id FROM vane_segments').first()
 await read([poster], { ...march10, segment }, 400)
 const key = await a.inspectDb.prepare('SELECT id FROM vane_api_keys').first()
 assert.equal((await a.form({ operation: 'apikey.revoke', id: key.id }, a.owner)).status, 303)
 await read([poster, 'goal:is:Signup'], march10, 401)
 assert.deepEqual(a.egress, [])
})

test('API-001 site dates preserve approved zeros and retained goal visits across a rule change and site transfer', async t => {
 const a = await withApp(t)
 await a.clock(Date.parse('2026-03-09T12:00Z'))
 const site = { name: 'Fern Studio', origin: 'https://fern.example', paths: [], timeZone: 'America/Los_Angeles', consent: 'not-required' }
 const id = await a.addSite({ ...site, goals: { signup: '/thanks', deep: '/guide@75' } })
 const read = await stats(a, id)
 await a.clock(Date.parse('2026-03-11T06:30Z')) // March 10, 23:30 at the site
 assert.equal((await a.collect(a.event(id, { path: '/thanks', utm: { content: 'poster' } }))).status, 202)
 const joined = 'goal:is:Trial:Joined'
 const input = { ...site, siteId: id, goals: {}, customGoals: { 'Trial:Joined': { event: 'Join', currency: 'USD', revenue: false } } }
 const proposal = await a.post('/api/vane/commands', { command: 'site.configure', input }, a.owner)
 assert.equal(proposal.status, 201)
 await read([joined], march10, 400)
 await a.clock(Date.parse('2026-03-11T06:55Z'))
 assert.equal((await a.form({ operation: 'proposal.approve', id: (await proposal.json()).id }, a.owner)).status, 303)
 await a.clock(Date.parse('2026-03-11T08:00Z'))
 assert.equal(await read([poster, signup]), 1)
 assert.equal(await read(['goal:is:deep'], { period: 'yesterday' }), 0)
 assert.equal(await read([joined]), 0)
 await read([joined], { from: '2026-03-09', to: '2026-03-10' }, 400)
 await read([signup], { period: 'today' }, 400) // The comparison alone has a hit.
 const page = a.event(id, { utm: { content: 'poster' } })
 assert.equal((await a.collect(page)).status, 202)
 assert.equal((await a.post('/api/vane/custom', { id: crypto.randomUUID(), siteId: id, page: page.id, name: 'Join', consent: site.consent }, '', { origin: site.origin })).status, 202)
 assert.equal(await read([poster, joined], { period: 'today' }), 1)

 const moved = await withApp(t)
 const archive = await (await a.request('/api/vane/export?siteId=' + id, { headers: { cookie: a.owner } })).json()
 assert.equal((await moved.post('/api/vane/site-import', { archive }, moved.owner)).status, 201)
 const again = await stats(moved, id)
 assert.equal(await again([joined]), 0) // The current rule moved without its approval date.
 assert.equal(await again([poster, signup]), 1)
 assert.equal(await again(['utm_content:is:other', signup]), 0)
 await again(['goal:is:deep'], march10, 400) // Neither an approval nor a recorded conversion moved.
 await again([signup], { from: '2026-03-11', to: '2026-03-12' }, 400)
})
