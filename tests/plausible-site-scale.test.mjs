import assert from 'node:assert/strict'
import test from 'node:test'
import { zip } from '../src/vane/zip.ts'
import { installation } from './harness.mjs'

test('an original Plausible ZIP at the 20,000-row limit publishes every reviewed row and replays as one job', async t => {
  const a = await installation()
  t.after(() => a.close())
  const siteId = await a.addSite({origin:'https://atelier.example.com',paths:[],retainForever:true})
  const n = 20_000, file = 'imported_custom_props_20261101_20261101.csv'
  const records = Array.from({length:n},(_,i) => '2026-11-01,edition,Edition '+i+',1,1')
  const bytes = zip([{name:file,text:['date,property,value,visitors,events',...records].join('\n')}],Date.UTC(2026,10,14))
  const form = new FormData()
  form.set('siteId',siteId)
  form.set('plausibleZip',new File([bytes],'atelier_example_com_20261114.zip'))
  const upload = new Request(a.origin,{method:'POST',body:form})
  const response = await a.request('/api/vane/import-preview',{method:'POST',headers:{cookie:a.owner,origin:a.origin,'content-type':upload.headers.get('content-type')},body:new Uint8Array(await upload.arrayBuffer())})
  assert.equal(response.status,200)
  const p = await response.json()
  assert.deepEqual(p.reconciliation.counts[file],{in:n,carried:n,reportedNotCarried:0})
  const apply = async input => {
    const r = await a.post('/api/vane/import-apply',{siteId,fingerprint:p.fingerprint,...input},a.owner)
    const value = await r.json()
    assert.equal(r.status,200,value.error)
    return value
  }
  let result = await apply({document:p.carry})
  const id = result.job.id
  assert.equal(result.job.total,n)
  while (!result.complete) {
    const previous = result.job.checkpoint
    result = await apply({jobId:id})
    assert.equal(result.job.id,id)
    assert.ok(result.job.checkpoint > previous)
  }
  const journal = await a.request('/api/vane/import-journal?siteId='+siteId+'&jobId='+id,{headers:{cookie:a.owner}})
  assert.equal(journal.status,200)
  const receipt = await journal.json()
  assert.equal(receipt.provenance.length,n)
  assert.deepEqual(receipt.discarded.reconciliation.counts,p.reconciliation.counts)
  const replay = await apply({document:p.carry})
  assert.equal(replay.job.id,id)
  assert.equal(replay.complete,true)
  const counts = await a.inspectDb.prepare(`SELECT COUNT(*) AS rows,COUNT(DISTINCT json_extract(dimensions_json,'$.value')) AS editions,
    SUM(json_extract(metrics_json,'$.events')) AS events FROM vane_import_reports WHERE site_id=? AND import_job=?`).bind(siteId,id).first()
  assert.deepEqual(counts,{rows:n,editions:n,events:n})
})
