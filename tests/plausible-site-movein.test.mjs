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
  assert.ok(htmlPreview.includes('<th scope="row">'+file('pages')+'</th><td>109</td><td>108</td><td>1</td>'))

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
  assert.equal(journal.job.checkpoint,828)
  const undo=()=>a.post('/api/vane/import-undo',{siteId,jobId:first.job.id},a.owner)
  let reversed=await (await checked(await undo())).json()
  for(let i=0;!reversed.complete && i<100;i++) reversed=await (await checked(await undo())).json()
  assert.ok(reversed.complete,'undo finishes across every page')
  assert.equal((await summary(a,siteId)).importedReports.length,0)
  const undone=await (await checked(await a.request(`/api/vane/import-journal?siteId=${siteId}&jobId=${first.job.id}`,{headers:{cookie:a.owner}}))).json()
  assert.equal(undone.job.state,'undone')
  assert.equal(undone.provenance.filter(row=>row.reversed).length,828)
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

test('the owner selecting the wrong site for an original archive gets no import plan', async t => {
  const a = await installation()
  t.after(() => a.close())
  const siteId = await a.addSite({origin:'https://another.example.com',paths:[]})
  const response = await upload(a,siteId)
  assert.equal(response.status,400)
  assert.equal((await response.json()).error,'plausible_zip_site')
  assert.equal(await a.inspectDb.prepare('SELECT COUNT(*) AS n FROM ik_jobs').first('n'),0)
})

const docWith = (table, lines) => ({
  format:'vane-plausible-site-export/1',archiveName:'atelier_example_com_20261114.zip',
  files:{[file(table)]:lines.join('\n')+'\n'},
})
const previewDoc = async (a, siteId, document) => (await checked(await a.post('/api/vane/import-preview',{siteId,document},a.owner))).json()

test('CSV reconciliation counts empty data records and identifies every member of a conflicting group', async t => {
  const a = await installation()
  t.after(() => a.close())
  const siteId = await a.addSite({origin})
  const p = await previewDoc(a,siteId,docWith('visitors',[
    'date,visitors,visits,visit_duration,bounces,pageviews',
    '2026-10-09,5,5,50,0,10',
    ',,,,,',
    '2026-10-10,1,1,0,1,1',
    '2026-10-10,1,1,0,1,1',
    '2026-10-10,2,2,0,2,2',
  ]))
  assert.deepEqual(p.reconciliation.counts[file('visitors')],{in:5,carried:1,reportedNotCarried:4})
  assert.deepEqual(p.reconciliation.omitted.map(o=>[o.row,o.reason]).sort(([a],[b])=>a-b),[
    [2,'plausible_site_date'],[3,'conflicting_duplicate'],[4,'conflicting_duplicate'],[5,'conflicting_duplicate'],
  ])
})

test('imported URL labels follow Vane path redaction before custody', async t => {
  const a = await installation()
  t.after(() => a.close())
  const siteId = await a.addSite({origin,paths:[]})
  const p = await previewDoc(a,siteId,docWith('custom_events',[
    'date,name,link_url,path,visitors,events',
    '2026-10-09,File Download,https://atelier.example.com/catalogue.pdf,,1,1',
    '2026-10-09,File Download,https://atelier.example.com/receipts/123456,,1,1',
  ]))
  assert.deepEqual(p.reconciliation.counts[file('custom_events')],{in:2,carried:1,reportedNotCarried:1})
  assert.equal(JSON.stringify(p).includes('/receipts/123456'),false)
})

test('shared imported locations fold small cities by region and retain their daily metrics', async t => {
  const a = await installation()
  t.after(() => a.close())
  const siteId = await a.addSite({origin})
  const p = await previewDoc(a,siteId,docWith('locations',[
    'date,country,region,city,visitors,visits,visit_duration,bounces,pageviews',
    '2026-10-09,DE,DE-BY,100001,1,2,15,0,3',
    '2026-10-09,DE,DE-BY,100002,2,3,20,1,7',
    '2026-10-09,DE,DE-BY,100003,3,3,30,1,5',
    '2026-10-10,DE,DE-BY,100003,2,2,10,1,2',
  ]))
  const result = await (await checked(await a.post('/api/vane/import-apply',{siteId,document:p.carry,fingerprint:p.fingerprint},a.owner))).json()
  assert.ok(result.complete)
  const records=(await summary(a,siteId)).importedReports
  assert.equal(records.length,4)
  assert.ok(records.some(r=>r.dimensions.city==='100001'))
  const made = await (await checked(await a.form({operation:'share.create',siteId,label:'Customer',share_plausible_history:'on'},a.owner))).text()
  const path = made.match(/data-share-url>[^<]*(\/share\/vane_s_[0-9a-f]{64})</)?.[1]
  assert.ok(path)
  const html = await (await checked(await a.request(path+'?'+range))).text()
  assert.equal(html.includes('100001') || html.includes('100002'), false)
  assertRows(html,[{report:'Plausible.imported_locations',day:'2026-10-09',dimensions:{country:'DE',region:'DE-BY',city:'Other cities'},metrics:{visitors:3,visits:5,visit_duration:35,bounces:1,pageviews:10}}])
  assert.ok(html.includes('100003'))
})

test('the browser continuation keeps the reviewed receipt and its multipart apply form', async t => {
  const a = await installation()
  t.after(() => a.close())
  const siteId = await a.addSite({origin,paths:[]})
  const p = await (await checked(await upload(a,siteId))).json()
  const continued = await checked(await a.form({operation:'import.apply',siteId,document:JSON.stringify(p.carry),fingerprint:p.fingerprint},a.owner))
  const html = await continued.text()
  const applyForm = html.match(/<form[^>]*>[^<]*<input[^>]*value="import\.apply"[^>]*>/)?.[0]
  assert.ok(applyForm?.includes('multipart/form-data'))
  assert.ok(html.includes(file('pages')+' · data row 109'))
})

test('replaying a guest roster after a native email change preserves the moved account', async t => {
  const a = await installation()
  t.after(() => a.close())
  const siteId = await a.addSite({origin})
  const source = {guests:[guests.guests[0]],meta:guests.meta}
  const post = (extra={}) => a.post('/api/vane/import-plausible-guests',{siteId,sourceSite:'atelier.example.com',document:source,...extra},a.owner)
  const preview = await (await checked(await post())).json()
  const applied = await (await checked(await post({fingerprint:preview.fingerprint}))).json()
  await a.inspectDb.prepare('UPDATE oa_operators SET email=? WHERE id=?').bind('changed@example.com',applied.carried[0].operatorId).run()
  const replay=await post({fingerprint:preview.fingerprint})
  assert.equal(replay.status,409)
  const next=await (await checked(await post())).json()
  assert.deepEqual(next.counts,{in:1,ready:0,carried:0,reportedNotCarried:1})
  assert.equal(await a.inspectDb.prepare('SELECT COUNT(*) AS n FROM oa_operators WHERE email=?').bind(source.guests[0].email).first('n'),0)
})

test('a reviewed full-history carry belongs to its original destination when previewed again', async t => {
  const a=await installation()
  t.after(()=>a.close())
  const siteId=await a.addSite({origin}),other=await a.addSite({origin:'https://other.example.com'})
  const p=await previewDoc(a,siteId,docWith('visitors',['date,visitors,visits,visit_duration,bounces,pageviews','2026-10-09,1,1,0,1,1']))
  const response=await a.post('/api/vane/import-preview',{siteId:other,document:p.carry},a.owner)
  assert.equal(response.status,400)
})

test('a full-history receipt can apply with more than 500 held days and requires a fresh ZIP review when the holder changes', async t => {
  const a=await installation()
  t.after(()=>a.close())
  const siteId=await a.addSite({origin,retainForever:true})
  const days=Array.from({length:502},(_,i)=>new Date(Date.UTC(2024,0,1+i)).toISOString().slice(0,10))
  const held=days.slice(0,-1)
  // Transferred aggregate history is enough to hold a day, even without a local import job.
  await a.inspectDb.prepare(`INSERT INTO vane_import_reports
    SELECT value,?,'transferred',value,'ga4','GA4.totals','{}','{"sessions":1}','[]' FROM json_each(?)`)
    .bind(siteId,JSON.stringify(held)).run()
  const name='imported_visitors_20240101_'+days.at(-1).replaceAll('-','')+'.csv'
  const doc={format:'vane-plausible-site-export/1',archiveName:'atelier_example_com_20261114.zip',files:{
    [name]:['date,visitors,visits,visit_duration,bounces,pageviews',...days.map(d=>d+',1,1,0,1,1')].join('\n'),
  }}
  const p=await previewDoc(a,siteId,doc)
  assert.equal(p.skipped.length,501)
  assert.deepEqual(p.reconciliation.counts[name],{in:502,carried:1,reportedNotCarried:501})
  await t.test('apply accepts the reviewed 501 held dates',async()=>{
    const response=await a.post('/api/vane/import-apply',{siteId,document:p.carry,fingerprint:p.fingerprint},a.owner)
    const applied=await (await checked(response)).json()
    assert.equal(applied.complete,true)
    const journal=await (await checked(await a.request('/api/vane/import-journal?siteId='+siteId+'&jobId='+applied.job.id,{headers:{cookie:a.owner}}))).json()
    assert.deepEqual(journal.skipped,p.skipped)
  })
  await t.test('a released date requires re-reading the original source',async()=>{
    const shortName='imported_visitors_20240101_20261113.csv'
    // One held day and a new day keep this review independent of the first job.
    const short={...doc,files:{[shortName]:['date,visitors,visits,visit_duration,bounces,pageviews',days[0]+',1,1,0,1,1','2026-10-09,1,1,0,1,1'].join('\n')}}
    const reviewed=await previewDoc(a,siteId,short)
    await a.inspectDb.prepare('DELETE FROM vane_import_reports WHERE site_id=? AND provider=? AND day=?').bind(siteId,'ga4',days[0]).run()
    const stale=await a.post('/api/vane/import-apply',{siteId,document:reviewed.carry,fingerprint:reviewed.fingerprint},a.owner)
    assert.equal(stale.status,409)
    assert.deepEqual((await previewDoc(a,siteId,short)).reconciliation.counts[shortName],{in:2,carried:2,reportedNotCarried:0})
  })
})

test('a browser review with no eligible rows shows the complete reconciliation and offers no apply', async t => {
  const a=await installation()
  t.after(()=>a.close())
  const siteId=await a.addSite({origin})
  const doc=docWith('visitors',['date,visitors,visits,visit_duration,bounces,pageviews','2026-10-09,unknown,1,0,1,1'])
  const result=await a.form({operation:'import.preview',siteId,document:JSON.stringify(doc)},a.owner)
  assert.equal(result.status,400)
  const html=await result.text()
  const row='<th scope="row">'+file('visitors')+'</th><td>1</td><td>0</td><td>1</td>'
  assert.ok(html.includes(row))
  assert.ok(html.includes(file('visitors')+' · data row 1'))
  assert.equal(html.includes('value="import.apply"'),false)
  assert.equal(await a.inspectDb.prepare('SELECT COUNT(*) AS n FROM ik_jobs').first('n'),0)
})

test('an approved roster binds an already active viewer to the same native account on replay', async t => {
  const a=await installation()
  t.after(()=>a.close())
  const siteId=await a.addSite({origin})
  const endpoint='/api/vane/import-plausible-guests'
  const member=guests.guests[0], other=guests.guests[1]
  const post=(people,input={})=>a.post(endpoint,{siteId,sourceSite:'atelier.example.com',document:{guests:people,meta:guests.meta},...input},a.owner)
  const seed=await (await checked(await post([member]))).json()
  const created=await (await checked(await post([member],{fingerprint:seed.fingerprint}))).json()
  const people=[member,other]
  const review=await (await checked(await post(people))).json()
  const apply=await (await checked(await post(people,{fingerprint:review.fingerprint}))).json()
  assert.deepEqual(apply.counts,{in:2,carried:2,ready:0,reportedNotCarried:0})
  assert.equal(apply.fingerprint,review.fingerprint)
  await a.inspectDb.prepare('UPDATE oa_operators SET email=? WHERE id=?').bind('moved@example.com',created.carried[0].operatorId).run()
  const next=await (await checked(await post(people))).json()
  assert.deepEqual(next.omitted,[{row:1,reason:'previously_imported_account_changed'}])
  assert.equal(next.counts.ready,0)
})

test('a guest access change during apply rolls back the whole approved roster', async t => {
  const a=await installation()
  t.after(()=>a.close())
  const siteId=await a.addSite({origin})
  const [member,other]=guests.guests
  const post=(people,input={})=>a.post('/api/vane/import-plausible-guests',{siteId,sourceSite:'atelier.example.com',document:{guests:people,meta:guests.meta},...input},a.owner)
  const seed=await (await checked(await post([member]))).json()
  await checked(await post([member],{fingerprint:seed.fingerprint}))
  const review=await (await checked(await post([member,other]))).json()
  // Change a reviewed account between the native insert and the import's completion check.
  await a.inspectDb.prepare(`CREATE TRIGGER move_reviewed_viewer AFTER INSERT ON oa_operators
    BEGIN UPDATE oa_operators SET email='elsewhere@example.com' WHERE email='${member.email}'; END`).run()
  const result=await post([member,other],{fingerprint:review.fingerprint})
  assert.equal(result.status,409)
  assert.equal(await a.inspectDb.prepare('SELECT COUNT(*) AS n FROM oa_operators WHERE email=?').bind(other.email).first('n'),0)
  assert.equal(await a.inspectDb.prepare('SELECT COUNT(*) AS n FROM oa_operators WHERE email=?').bind(member.email).first('n'),1)
})

test('a site-relative property URL obeys segment redaction', async t=>{
 const a=await installation()
 t.after(()=>a.close())
 const siteId=await a.addSite({origin,paths:[]})
 const file='imported_custom_props_20261009_20261009.csv'
 const document={format:'vane-plausible-site-export/1',archiveName:'atelier_example_com_20261114.zip',files:{[file]:[
  'date,property,value,visitors,events','2026-10-09,previous_path,/about,1,1','2026-10-09,previous_path,/receipts/123456,1,1',
 ].join('\n')}}
 const resp=await a.post('/api/vane/import-preview',{siteId,document},a.owner)
 assert.equal(resp.status,200)
 const p=await resp.json()
 assert.deepEqual(p.reconciliation.counts[file],{in:2,carried:1,reportedNotCarried:1})
 assert.deepEqual(p.reconciliation.omitted,[{file,row:2,reason:'plausible_site_path'}])
})
