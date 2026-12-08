import test from 'node:test'
import assert from 'node:assert/strict'
import { installation } from './harness.mjs'

const json=async response=>{assert.equal(response.status,200,await response.clone().text());return response.json()}
// What src/vane/first-run.ts writes for the company's website: the site, its approved installer proposal and two audit rows.
async function installerDraft(app) {
 const siteId=crypto.randomUUID(),proposalId=crypto.randomUUID(),at=Date.now()
 const config=JSON.stringify({paths:[],goals:{},scrollGoals:{},consent:'required',sampleRate:100,retentionDays:90,signalCounter:false,timeZone:'UTC',currency:'USD',version:1})
 const db=app.inspectDb
 await db.batch([
  db.prepare('INSERT INTO vane_sites(id,name,origin,config_json,created_at) VALUES(?,?,?,?,?)').bind(siteId,'Company','https://company.example',config,at),
  db.prepare("INSERT INTO vane_proposals(id,command,payload_json,state,prepared_by,created_at,approved_by,approved_at) VALUES(?,'site.create',?,'approved','installer',?,'installer',?)").bind(proposalId,JSON.stringify({siteId}),at,at),
  db.prepare("INSERT INTO vane_audit(id,at,actor,action,subject,detail) VALUES(?,?,'installer','proposal.approve',?,'site.create')").bind(crypto.randomUUID(),at,proposalId),
  db.prepare("INSERT INTO vane_audit(id,at,actor,action,subject,detail) VALUES(?,?,'installer','site.create',?,'https://company.example')").bind(crypto.randomUUID(),at,siteId),
 ])
 return siteId
}

test('moving history into an installation set up for a company replaces its untouched first site, and refuses once anyone has added a site', async t=>{
 const opened=[];t.after(()=>Promise.all(opened.map(app=>app.close())))
 const source=await installation();opened.push(source)
 const id=await source.addSite({name:'Moved site',origin:'https://moved.example',paths:[],goals:{}})
 for(const path of ['/','/pricing','/'])assert.equal((await source.collect(source.event(id,{path}),'https://moved.example')).status,202)
 const archive=await source.archive()

 const company=await installation();opened.push(company)
 const draft=await installerDraft(company)
 await json(await company.post('/api/vane/restore',{archive},company.owner))
 const sites=await json(await company.request('/api/vane/sites',{headers:{cookie:company.owner}}))
 assert.deepEqual(sites.map(site=>site.id),[id],'the archive\'s site keeps its id, and the draft is gone')
 assert.notEqual(draft,id)
 assert.equal((await json(await company.request(`/api/vane/summary?siteId=${id}`,{headers:{cookie:company.owner}}))).pageviews,3)

 const touched=await installation();opened.push(touched)
 await installerDraft(touched);await touched.addSite({name:'Owner site',origin:'https://owner.example',paths:[],goals:{}})
 assert.equal((await touched.post('/api/vane/restore',{archive},touched.owner)).status,409,'a second site is the owner\'s data: nothing is replaced')
})
