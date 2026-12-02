import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { installation } from './harness.mjs'

const fixture = name => readFile(new URL('./fixtures/plausible/'+name, import.meta.url))
const [zip, guests] = await Promise.all([
  fixture('atelier_example_com_20261114.zip'),
  fixture('atelier-guests.json').then(JSON.parse),
])
const range = 'from=2026-10-09&to=2026-11-14'
const origin = 'https://atelier.example.com'
const file = table => `imported_${table}_20261009_20261113.csv`
const expected = {
  visitors:36, sources:72, pages:109, entry_pages:72, exit_pages:72, custom_events:110,
  custom_props:72, locations:72, devices:72, browsers:72, operating_systems:72,
}
const omissions = {pages:1,custom_events:2}
const totals = { visitors:54270, visits:57870, pageviews:162810, bounces:27126, visit_duration:6512400 }

async function checked(response, status = 200) {
  if (response.status !== status) assert.fail(`Expected HTTP ${status}, got ${response.status}: ${(await response.text()).slice(0, 180)}`)
  return response
}
const summary = async (a, siteId) => (await checked(await a.request(`/api/vane/summary?siteId=${siteId}&${range}`,{headers:{cookie:a.owner}}))).json()

async function upload(a, siteId, {path='/api/vane/import-preview', cookie=a.owner, bytes=zip, name='atelier_example_com_20261114.zip'} = {}) {
  const form = new FormData()
  form.set('siteId', siteId)
  form.set('plausibleZip', new File([bytes], name, {type:'application/zip'}))
  if (path==='/app/action') form.set('operation','import.plausible.export.preview')
  const payload = new Request(a.origin+path, {method:'POST',body:form})
  return a.request(path, {method:'POST', headers:{origin:a.origin,cookie,'content-type':payload.headers.get('content-type')},body:new Uint8Array(await payload.arrayBuffer())})
}

function assertRows(html, samples) {
  const escaped = text => String(text).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c])
  for (const sample of samples) {
    const start = html.indexOf(`aria-label="${sample.report} imported report"`)
    assert.ok(start >= 0, sample.report)
    const table = html.slice(start, html.indexOf('</table>', start))
    const headers = [...table.matchAll(/<th scope="col">([^<]+)<\/th>/g)].map(m => m[1])
    const fields = {...sample.dimensions,...sample.metrics}
    const cells = headers.slice(1).map(header => escapeRegExp(escaped(fields[header.replaceAll(' ', '_')])))
    const row = '<tr><th scope="row">'+sample.day+'</th>'+cells.map(cell => '<td(?: class="vane-number")?>'+cell+'</td>').join('')+'</tr>'
    assert.match(table, new RegExp(row), sample.report)
  }
}
const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

test('site settings ZIP reconciles all eleven source CSVs, resumes on the existing import door and serves five unchanged rows to the owner and an opted-in signed-out reader', async t => {
  const a = await installation()
  t.after(() => a.close())
  const siteId = await a.addSite({name:'Atelier Écho',origin,paths:[],goals:{},retainForever:true,timeZone:'America/New_York'})
  const operator = await a.invite('outside@example.com','admin')
  await checked(await upload(a,siteId,{cookie:''}),401)
  await checked(await upload(a,siteId,{cookie:operator}),403)
  const corrupt = Buffer.from(zip)
  corrupt[100] ^= 1
  await checked(await upload(a,siteId,{bytes:corrupt}),400)

  const start = performance.now()
  const before = await summary(a,siteId)
  assert.equal(before.importedReports.length,0)
  const preview = await (await checked(await upload(a,siteId))).json()
  assert.equal(preview.cutover,'2026-11-14')
  assert.equal((await summary(a,siteId)).importedReports.length,0)
  const htmlPreview = await (await checked(await upload(a,siteId,{path:'/app/action'}))).text()
  assert.ok(htmlPreview.includes('Export reconciliation') && htmlPreview.includes('Why rows were omitted'))

  for (const [table, count] of Object.entries(expected)) {
    const carried = count-(omissions[table]??0)
    assert.deepEqual(preview.reconciliation.counts[file(table)],{in:count, carried, reportedNotCarried:count-carried})
  }
  assert.deepEqual(preview.reconciliation.omitted.map(r => [r.file,r.row,r.reason]),[
    [file('custom_events'),109,'plausible_site_text'],
    [file('custom_events'),110,'plausible_site_text'],
    [file('pages'),109,'duplicate'],
  ])
  assert.equal(JSON.stringify(preview).includes('never-carried'),false)
  const changed = structuredClone(preview.carry)
  changed.document.siteExport.omitted[0].reason='duplicate'
  const apply = async (document = preview.carry, status = 200) => (await checked(await a.post('/api/vane/import-apply',{
    siteId,document,fingerprint:preview.fingerprint,
  },a.owner),status)).json()
  await apply(changed,409)
  const first = await apply()
  let result = first, requests = 1
  while (!result.complete && requests < 30) {
    result = await (await checked(await a.post('/api/vane/import-apply',{
      siteId,jobId:first.job.id,fingerprint:preview.fingerprint,
    },a.owner))).json()
    requests++
  }
  assert.ok(result.complete, 'publication must complete')
  t.diagnostic(`Full-history preview and apply with checks took ${Math.round(performance.now()-start)} ms across ${requests} apply requests`)

  const after = await summary(a,siteId)
  assert.equal(after.pageviews,0)
  assert.equal(after.importedReports.length,828)
  for (const [table,count] of Object.entries(expected))
    assert.equal(after.importedReports.filter(r => r.report==='Plausible.imported_'+table).length,count-(omissions[table]??0))
  const daily = after.importedReports.filter(r => r.report==='Plausible.imported_visitors')
  const sum = (records, name) => records.reduce((n,r) => n+r.metrics[name],0)
  assert.deepEqual(Object.fromEntries(Object.keys(totals).map(k => [k,sum(daily,k)])),totals)
  assert.equal(sum(after.importedReports.filter(r => r.report==='Plausible.imported_custom_events'),'events'),6876)
  const report = (table, day, dimensions, metrics) => ({report:'Plausible.imported_'+table,day,dimensions,metrics})
  const samples = [
    report('visitors','2026-10-09',{}, {visitors:1350,visits:1450,pageviews:4050,bounces:675,visit_duration:162000}),
    report('sources','2026-10-09',{source:'Écho, Médias',referrer:'partners.example.com/catalogue',utm_source:'écho',utm_medium:'email',utm_campaign:'Automne « édition »',utm_content:'Header "B"',utm_term:'catalogue'},{pageviews:2700,visitors:675,visits:675,visit_duration:108000,bounces:338}),
    report('pages','2026-10-09',{hostname:'atelier.example.com',page:'/guides/été'},{visits:352,visitors:337,pageviews:675,total_scroll_depth:21120,total_scroll_depth_visits:352,total_time_on_page:8800,total_time_on_page_visits:352}),
    report('custom_events','2026-11-01',{name:'File Download',link_url:origin+'/catalogue.pdf',path:''},{visitors:53,events:63}),
    report('custom_props','2026-10-09',{property:'cohorte',value:'München, "édition été" – '+'catalogue-ancien-'.repeat(22)},{visitors:25,events:39}),
  ]
  for (const sample of samples) assert.ok(after.importedReports.some(({id,provider,definitions,...row}) => {
    try { assert.deepEqual(row,sample); return true } catch { return false }
  }), sample.report)
  const ownerPage = await checked(await a.request(`/app/sites/${siteId}?${range}`,{headers:{cookie:a.owner}}))
  assertRows(await ownerPage.text(), samples)
  const ordinary = await checked(await a.form({operation:'share.create',siteId,label:'Ordinary',share_totals:'on'},a.owner))
  const sharedPath = text => text.match(/data-share-url>[^<]*(\/share\/vane_s_[0-9a-f]{64})</)?.[1]
  const ordinaryPath = sharedPath(await ordinary.text())
  assert.ok(ordinaryPath)
  assert.doesNotMatch(await (await checked(await a.request(ordinaryPath+'?'+range))).text(),/Plausible\.imported_pages/)
  await checked(await a.form({operation:'share.create',siteId,label:'Customer',share_plausible_history:'on'},operator),403)
  const shared = await checked(await a.form({operation:'share.create',siteId,label:'Customer',share_plausible_history:'on'},a.owner))
  const link = sharedPath(await shared.text())
  assert.ok(link)
  assertRows(await (await checked(await a.request(link+'?'+range))).text(), samples)
  assert.doesNotMatch(await (await checked(await a.request(link+'?'+range+'&imported=off'))).text(),/Plausible\.imported_pages/)
  const stored = await a.dump()
  const again = await apply()
  assert.equal(again.job.id,first.job.id)
  assert.equal(again.complete,true)
  const replayed = await a.dump()
  for (const name of ['vane_import_reports','vane_import_approvals','vane_audit','ik_jobs','ik_provenance'])
    assert.deepEqual(replayed[name],stored[name],name)
  const journal = await (await checked(await a.request(`/api/vane/import-journal?siteId=${siteId}&jobId=${first.job.id}`,{headers:{cookie:a.owner}}))).json()
  assert.deepEqual(journal.discarded.reconciliation,preview.reconciliation)
  assert.equal(journal.provenance.length,828)
})

test('Plausible guests arrive active with the exact site scope and no invitation, including on concurrent retry', async t => {
  const a = await installation()
  t.after(() => a.close())
  const siteId = await a.addSite({name:'Atelier Écho',origin})
  const otherSite = await a.addSite({origin:'https://other.example.com'})
  const admin = await a.invite('outside@example.com','admin')
  const fixture = structuredClone(guests)
  // The local test harness bootstraps the owner with a .test address.
  fixture.guests.at(-1).email = 'owner@example.test'
  const path = '/api/vane/import-plausible-guests'
  const post = (extra = {}, cookie = a.owner) => a.post(path,{siteId,sourceSite:'atelier.example.com',document:fixture,...extra},cookie)
  const before = await a.dump()
  const sent = a.sentMail.length, egress = a.egress.length
  await checked(await post({},''),401)
  await checked(await post({},admin),403)
  await checked(await post({sourceSite:'unrelated.example.com'}),400)
  await checked(await post({document:{...fixture,meta:{...fixture.meta,after:'more'}}}),400)
  const preview = await (await checked(await post())).json()
  assert.deepEqual(preview.counts,{in:12,carried:0,ready:8,reportedNotCarried:4})
  assert.deepEqual((await a.dump()).oa_operators,before.oa_operators)
  await checked(await post({fingerprint:'other'}),409)
  const results = await Promise.all([post({fingerprint:preview.fingerprint}),post({fingerprint:preview.fingerprint})])
  const receipts = await Promise.all(results.map(async r => (await checked(r)).json()))
  assert.deepEqual(receipts[0],receipts[1])
  assert.deepEqual(receipts[0].counts,{in:12,carried:8,ready:0,reportedNotCarried:4})
  assert.deepEqual(receipts[0].omitted,[
    {row:9,reason:'source_invitation_pending'},
    {row:10,reason:'no_equivalent_site_editor_role'},
    {row:11,reason:'duplicate'},
    {row:12,reason:'existing_account_has_different_status_or_role'},
  ])
  assert.doesNotMatch(JSON.stringify(receipts),/@example/)
  const after = await a.dump()
  const region = await (await checked(await a.request('/app?section=team',{headers:{cookie:a.owner}}))).text()
  for (const {row,operatorId} of receipts[0].carried) {
    const person = after.oa_operators.find(p => p.id===operatorId)
    assert.deepEqual([person.email,person.role,person.status],[fixture.guests[row-1].email,'member','active'])
    const grant = after.vane_grants.find(g => g.operator_id===operatorId)
    assert.deepEqual([grant.role,JSON.parse(grant.site_ids),grant.report_only],['viewer',[siteId],1])
    assert.ok(region.includes(person.email))
  }
  assert.deepEqual(after.oa_tokens,before.oa_tokens)
  assert.deepEqual(after.oa_sessions,before.oa_sessions)
  assert.equal(a.sentMail.length,sent)
  assert.equal(a.egress.length,egress)
  assert.equal(after.vane_audit.filter(r => r.action==='team.plausible.import').length,8)
  // A guest initiates normal sign-in to the harness's intercepted mailbox after migration.
  const email = fixture.guests[0].email
  await checked(await a.post('/auth/magic-link',{email}),202)
  const guest = await a.accept(email)
  const dashboard = await (await checked(await a.request('/app/sites/'+siteId,{headers:{cookie:guest}}))).text()
  assert.match(dashboard,/Atelier Écho/)
  assert.doesNotMatch(dashboard,/Add note|Browser alerts/)
  await checked(await a.request('/api/vane/summary?siteId='+siteId,{headers:{cookie:guest}}))
  await checked(await a.request('/api/vane/summary?siteId='+otherSite,{headers:{cookie:guest}}),403)
  await checked(await a.request('/app/sites/'+siteId+'?section=settings',{headers:{cookie:guest}}),403)
  await checked(await a.form({operation:'annotation.add',siteId,text:'Unexpected write',day:'2026-11-01'},guest),403)
  await checked(await a.form({operation:'report.subscribe',siteId,email},guest),403)
  assert.deepEqual((await a.dump()).vane_annotations,after.vane_annotations)
})
