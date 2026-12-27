import { checkoutEnabled, configureCheckout } from './checkout-webhook'
import * as ga4 from './ga4/oauth'
import { readHistory as readGa4 } from './ga4/reader'
import { connection as ga4Connection } from './ga4/storage'
import { hostingUse } from './hosting'
import { resendLink, type GrowthOpportunity } from './agent/brief-view'
import { changeRedirect, draftChange, redirectHistory, refuseShipping, work as agentWork } from './agent/drafts'
import { growthBrief, dismissOpportunity } from './agent/growth'
import { measureChange } from './agent/results'
import { pursueAnomaly } from './agent/pursuit'
import { configureGitHub, publishGitHubDraft } from './instrumentation/github'
import { investigateMovement, movementHistory } from './movement'
import { configureEvidence, evidenceSetting, sourceEvidence } from './movement/evidence'
import { localDate } from './annotations'
import { instrumentationHistory, investigateInstrumentation, prepareInstrumentationFix, verifyInstrumentationFix } from './instrumentation'
import { configureHeat, heatReport } from './heat'
import { ask, askSetting, configureAsk } from './ask'
import { agencyAction, agencyData, uploadLogo } from './agency/service'
import { reportFrame, reportOrigin } from './agency/branding'
import { listConnections } from './proxy/connections'
import { proxyCommand, proxySetup } from './proxy/management'
import { resume } from './movein/resume'
import { parallelRun } from './movein/parallel'
import { scan, scans } from './cutover/scan'
import * as chat from './chat/connections'
import * as chatDelivery from './chat/delivery'
import { importedDefinitions, prepareImportedDefinition, prepareRebuiltFunnel } from './movein/import-definitions'
import { readPlausibleExport } from './movein/plausible-export'
import { readPlausibleHistory } from './movein/plausible-history'
import { readPlausible } from './movein/plausible-reader'
import * as bing from './bing'
import * as searchConsole from './search-console'
import { operatorAuth, runtimeBindings, type Bindings } from '../auth.server'
import { everySite, inScope, insist, role, rows, site, sites, VaneError, type Actor } from './core'
import { managers, setManagement } from './management'
import { invite, readmit, regrant, remove, team, teamActor, transferOwnership } from './team'
import { inviteNotice, ONLY_OWNER, removedPeople } from './removed'
import { apiKeys, createKey, revokeKey } from './api-keys'
import { campaignCsv, csvTables, toCsv } from './csv'
import { isDay, siteZip } from './site-zip'
import { deleteExport, exportOf, runExportNow, saveExport } from './warehouse'
import { createWebhook, deleteWebhook, deliveryLog, webhooks } from './webhooks'
import { eraseAddress, reportSends, reportSubscriptions, subscribe, unsubscribe } from './email-reports'
import { eventsConnected, mailStops } from './mail-events'
import { alertLog, createAlert, deleteAlert, siteAlerts, sitePeople } from './traffic-alerts'
import { healthOf, setHealthTime } from './tracking-health'
import { correctTrackingOutage, recordTrackingOutage, removeTrackingOutage, siteTrackingOutages } from './tracking-outages'
import { followAction, followHistory, followItems, policyOf, savePolicy, trackingPeople } from './follow-up'
import { addClosedDay, addWindow, closedDays, deleteClosedDay, deleteWindow, siteWindows } from './alert-baseline'
import { createInsightsService } from './reports'
import { periodNotes, publicNotes, segmentNotes, type Periods } from './period-notes'
import { prepare } from './commands'
import { readMatomo } from './movein/matomo-reader'
import { prepareImportedGoal } from './movein/aggregate-reports'
import { preview, journal, MoveinError } from './movein/index'
import { apply, audit, auditLog, exportHistory, restoreHistory, undo } from './audit'
import { renderApp, type ViewData } from './views/index'
import { input } from './input'
import { action } from './actions'
import { verifyInstallation } from './install-check'
import { metroSetting } from './metro-names'
import { clock } from './clock'
import { exportSite, importSite } from './transfer'
import { inventory } from './inventory'
import { storeUse } from './capacity'
import { awaitsOwner, confirmLive } from './live-copy'
import { createRollup, rollup, rollupReport, rollups } from './rollups'
import { matchingSites, overview } from './overview'
import { customization } from './customization'
import { currentVisitors, realtime } from './realtime'
import { saveSegment, segments } from './segments'
import { previewSelector } from './event-definitions'
import { shareLinks } from './share'
import { pushSubscriptions, subscribePush, testPush, unsubscribePush, vapidKey } from './push'
import { AuthError } from '../modules/operator-auth/index.mjs'
const ACCOUNT_REFUSALS:Record<string,string>={forbidden:'Your role cannot make this team change.',owner_restores_access:ONLY_OWNER,invitation_conflict:'This email address already belongs to a team member or a pending invitation.',step_up_required:'Confirm it is you first: sign in again, then repeat the ownership transfer within a few minutes.',last_owner:'The installation keeps one owner.',invalid_email:'Enter a valid email address.'};
const headers={'cache-control':'no-store','x-content-type-options':'nosniff','referrer-policy':'same-origin'};
const json=(value:unknown,status=200)=>Response.json(value,{status,headers});
const redirect=(path:string)=>new Response(null,{status:303,headers:{...headers,location:path}});
const withoutPlaces=({metroPlaces,...report}:any)=>report;
export async function vaneResponse(request:Request,original:Bindings):Promise<Response|null> {
 const url=new URL(request.url),path=url.pathname;
 if(path!=='/app'&&!path.startsWith('/app/')&&!path.startsWith('/api/vane/'))return null;
 const env=runtimeBindings(original);
 const siteInPath=path.match(/^\/app\/sites\/([\w-]+)$/)?.[1];
 const briefId=url.searchParams.get('brief'),draftId=url.searchParams.get('resend');
 const resendReview=siteInPath&&briefId&&draftId&&url.searchParams.get('section')==='settings'
  ?{briefId,draftId,returnTo:resendLink(siteInPath,briefId,draftId)}:null;
 const range={from:url.searchParams.get('from'),to:url.searchParams.get('to'),journey:url.searchParams.get('journey'),journeyHost:url.searchParams.get('journeyHost'),journeyMode:url.searchParams.get('journeyMode'),period:url.searchParams.get('period'),compare:url.searchParams.get('compare'),compareFrom:url.searchParams.get('compareFrom'),compareTo:url.searchParams.get('compareTo'),weekdays:url.searchParams.get('weekdays'),interval:url.searchParams.get('interval'),metric:url.searchParams.get('metric'),group:url.searchParams.get('group'),goal:url.searchParams.get('goal'),host:url.searchParams.get('host'),hostOp:url.searchParams.get('hostOp'),filters:[...url.searchParams.getAll('filter'),...(url.searchParams.get('filterValue')?[`${url.searchParams.get('filterDimension')==='prop'?'prop.'+url.searchParams.get('filterKey'):url.searchParams.get('filterDimension')}:${url.searchParams.get('filterOp')}:${url.searchParams.get('filterValue')}`]:[])],segment:url.searchParams.get('segment'),searchQuery:url.searchParams.get('searchQuery'),searchProvider:url.searchParams.get('searchProvider'),imported:url.searchParams.get('imported')};
 // A notice follows one of Vane's own redirects; a link from another site or a message cannot put words in it.
 const ownNotice=['same-origin',null].includes(request.headers.get('sec-fetch-site'))?url.searchParams.get('notice')??undefined:undefined;
 let actor:Actor|undefined;
 const open=(id:string)=>!actor!.sites||actor!.sites.includes(id);
 const visibleProposals=(list:any[])=>list.filter(p=>open(JSON.parse(p.payload_json).siteId));

 async function view(siteId?:string,extra:Partial<ViewData>={}) {
  // The site a page renders is itself in scope, whatever siteId the query names.
  if(siteId)inScope(actor!,siteId);
  const selected=siteId?await site(env,siteId):undefined;
  const proposals=actor!.role==='member'?[]:visibleProposals(await rows(env,'SELECT p.*,po.display_name AS prepared_name,ao.display_name AS approved_name FROM vane_proposals p LEFT JOIN oa_operators po ON po.id=p.prepared_by LEFT JOIN oa_operators ao ON ao.id=p.approved_by ORDER BY p.created_at DESC LIMIT 100'));
  // An error page passes section undefined, so a refused section is not rendered again.
  const asked='section' in extra?extra.section:url.searchParams.get('section');
  const audit=!selected&&asked==='audit'?(everySite(actor!),await auditLog(env,actor!)):undefined;
  const people=!selected&&asked==='team'?await team(env,actor!):undefined;
  const management=people&&actor!.role==='owner'?await managers(env,actor!):undefined,removed=people&&await removedPeople(env,actor!);
  const keys=!selected&&asked==='api'?await apiKeys(env,actor!):undefined;
  const push=!selected&&asked==='alerts'?{pushKey:await vapidKey(env),pushSubscriptions:await pushSubscriptions(env,actor!)}:{};
  const imports=selected&&actor!.role==='owner'?await rows(env,'SELECT j.id,j.state,(SELECT COUNT(*) FROM ik_provenance p WHERE p.job_id=j.id) AS count FROM ik_jobs j JOIN vane_import_approvals a ON a.job_id=j.id WHERE a.site_id=? ORDER BY a.approved_at DESC',selected.id):[];
  const agency=asked==='agency'?await agencyData(env,actor!):undefined;
  const all=(await sites(env)).filter(s=>open(s.id)),list=!selected&&!extra.rollup&&!extra.error&&['report','agency'].includes(url.searchParams.get('section')??'report')?await overview(env,all,clock(),{period:url.searchParams.get('period'),sort:url.searchParams.get('sort'),q:url.searchParams.get('q')}):undefined;
  const live=selected&&url.searchParams.get('section')==='realtime';
  const settings=selected&&(extra.section??url.searchParams.get('section'))==='settings',metroTable=settings?await metroSetting(env,selected.id):undefined,hook=settings?(await rows<{created_at:number}>(env,'SELECT created_at FROM vane_annotation_hooks WHERE site_id=?',selected.id))[0]??null:undefined,github=settings?(await rows<{created_at:number}>(env,'SELECT created_at FROM vane_github_keys WHERE site_id=?',selected.id))[0]??null:undefined,warehouse=settings&&actor!.role==='owner'?await exportOf(env,selected.id):undefined,hooks=settings&&['owner','admin'].includes(actor!.role)?{webhooks:await webhooks(env,selected.id),webhookLog:await deliveryLog(env,selected.id)}:{},reports=settings?{reportSubscriptions:(await reportSubscriptions(env,selected.id)).filter(s=>['owner','admin'].includes(actor!.role)||s.operator_id===actor!.id),reportSends:['owner','admin'].includes(actor!.role)?await reportSends(env,selected.id):[],mailEvents:eventsConnected(env)}:{};if(reports.reportSubscriptions)(reports as any).mailStops=await mailStops(env,reports.reportSubscriptions.map(s=>s.email));if(settings&&(['owner','admin'].includes(actor!.role)||actor!.access==='analyst'))Object.assign(reports,{alerts:await siteAlerts(env,selected.id),alertLog:await alertLog(env,selected.id),health:await healthOf(env,selected.id),maintenance:await siteWindows(env,selected.id),closedDays:await closedDays(env,selected.id),followItems:await followItems(env,selected.id),followHistory:await followHistory(env,selected.id),followPolicy:await policyOf(env,selected.id),trackingPeople:await trackingPeople(env,selected.id),alertPeople:await sitePeople(env,selected.id)});
  const recovered=selected&&(extra.section??url.searchParams.get('section'))==='history'?await importedDefinitions(env,actor!,selected.id):undefined;
  const chatData=settings?{connections:(await chat.connections(env,selected.id)).map(({sealed_secret,created_by,...c})=>c),schedules:await chatDelivery.schedules(env,selected.id),log:await chatDelivery.deliveryLog(env,selected.id)}:undefined;
  const heat=selected&&asked==='heat'?await heatReport(env,actor!,{siteId:selected.id,path:url.searchParams.get('heatPath')??undefined,from:range.from??new Date(clock()-6*86400000).toISOString().slice(0,10),to:range.to??new Date(clock()+86400000).toISOString().slice(0,10),width:url.searchParams.has('heatWidth')?Number(url.searchParams.get('heatWidth')):undefined}):undefined;
  const askData=selected&&asked==='ask'?{setting:await askSetting(env,actor!,selected.id),result:extra.ask?.result}:undefined;
  const report=selected&&!live?await createInsightsService(env,selected,clock(),{...range,dashboardPages:true}).list():undefined;
  // A filter, a hostname or a segment has no usual hours of its own, so such a report names only what is on record.
  const notes=report&&(!asked||asked==='report')?report.filters.length||report.segment||report.host||report.searchQuery?segmentNotes(await publicNotes(env,selected!,report as Periods)):await periodNotes(env,selected!,report as Periods,clock()):undefined;
  const bingReport=selected&&!live?await bing.report(env,actor!,selected.id,report!.from,report!.to):undefined;
  const search=selected&&!live?await searchConsole.report(env,actor!,selected.id,report!.from,report!.to):undefined;
  const proxyConnections=settings&&actor!.role==='owner'?await listConnections(env,actor!,selected.id):undefined,proxyPlatform=url.searchParams.get('proxyPlatform')??'nextjs',setup=settings&&actor!.role==='owner'&&url.searchParams.get('proxyId')?await proxySetup(env,actor!,selected.id,url.searchParams.get('proxyId')!,proxyPlatform):undefined;
  const trackingOutages=settings&&actor!.role==='owner'?await siteTrackingOutages(env,selected.id):undefined;
  const growth=settings&&actor!.role==='owner'?(await agentWork(env,actor!,selected.id,resendReview?.briefId)).filter(r=>r.kind==='brief'):undefined;
  const resendMissing=resendReview&&growth&&!growth.some(b=>b.opportunities.some((o:GrowthOpportunity)=>o.draftId===resendReview.draftId&&o.resend));
  return renderApp({removed,checkoutEnabled:settings?await checkoutEnabled(env,selected.id):undefined,growth,ga4:selected&&actor!.role==='owner'?await ga4Connection(env,selected.id):undefined,hosting:asked==='history'&&actor!.role==='owner'?await hostingUse(env):undefined,movement:selected&&actor!.role==='owner'&&!settings&&!live?await movementHistory(env,actor!,selected.id):undefined,agentEvidence:settings&&actor!.role==='owner'?await evidenceSetting(env,actor!,selected.id):undefined,instrumentation:settings&&actor!.role==='owner'?await instrumentationHistory(env,actor!,selected.id):undefined,agency,heat,reportOrigin:selected?await reportOrigin(env,selected.id):undefined,reportFrame:selected&&(!asked||asked==='report')?await reportFrame(env,selected.id):undefined,proxyConnections,proxyPlatform,proxySetup:setup,metroTable,redirects:proxyConnections?await redirectHistory(env,actor!,selected!.id):undefined,brokenPath:url.searchParams.get('brokenPath')?.slice(0,120),cutoverScans:settings?await scans(env,actor!,selected.id):undefined,actor:actor as ViewData['actor'],origin:env.AUTH_ORIGIN,store:await storeUse(env),awaitsOwner:actor!.role==='owner'&&await awaitsOwner(env),sites:all,overview:list,rollups:await rollups(env,actor!,all),site:selected,trackingOutages,hook,github,...hooks,...reports,warehouse:warehouse?{endpoint:warehouse.endpoint,bucket:warehouse.bucket,region:warehouse.region,prefix:warehouse.prefix,accessKeyId:warehouse.access_key_id,lastDay:warehouse.last_day,lastResult:warehouse.last_result,createdAt:warehouse.created_at}:warehouse,shares:settings?await shareLinks(env,selected.id):undefined,segments:selected&&!live?await segments(env,selected.id):undefined,live:live?await realtime(env,selected,clock()):undefined,liveVisitors:selected?await currentVisitors(env,selected,clock()):undefined,report,periodNotes:notes,chat:chatData,bing:bingReport,bingKeywordPage:url.searchParams.get('bingKeywordPage'),searchConsole:search,googleKeywordPage:url.searchParams.get('googleKeywordPage'),proposals,imports,importDefinitions:recovered,audit,people,management,apiKeys:keys,...push,section:url.searchParams.get('section')??undefined,notice:resendMissing?'This newsletter resend draft is no longer available.':ownNotice,...extra,ask:askData});
 }
 try {
  const session=await operatorAuth(env).getSession(request);
  if(!session)return path.startsWith('/app')&&request.method==='GET'?redirect('/signin?'+new URLSearchParams({returnTo:resendReview?.returnTo??'/app'})):json({error:'authentication_required'},401);
  actor=await teamActor(env,session.operator);role(actor,['owner','admin','member']);
  if(request.method==='POST')insist(request.headers.get('origin')===env.AUTH_ORIGIN&&request.headers.get('sec-fetch-site')!=='cross-site','origin',`Send this from ${env.AUTH_ORIGIN} in a signed-in browser; cross-site requests and agents are refused here.`,403);
  // TEAM-001: every door that names a site, by query, path or form, answers only for a site the person may open.
  const named=url.searchParams.get('siteId')??siteInPath;if(named)inScope(actor,named);
  if(request.method==='POST'&&path==='/app/agency/logo'){await uploadLogo(env,actor,request);return redirect('/app?section=agency&notice=Logo+uploaded.')}
  if(request.method==='GET') {
   if(path==='/api/vane/agent/work')return json(await agentWork(env,actor,url.searchParams.get('siteId')??'',url.searchParams.get('id')??undefined));
   if(path==='/api/vane/heat')return json(await heatReport(env,actor,{siteId:url.searchParams.get('siteId')??'',path:url.searchParams.get('path')??undefined,from:range.from??'',to:range.to??'',width:url.searchParams.has('width')?Number(url.searchParams.get('width')):undefined}));
   if(path==='/api/vane/proxy-connections')return json(await listConnections(env,actor,url.searchParams.get('siteId')??''));
   if(path==='/api/vane/proxy-setup')return json(await proxySetup(env,actor,url.searchParams.get('siteId')??'',url.searchParams.get('connectionId')??'',url.searchParams.get('platform')??'nextjs'));
   if(path==='/api/vane/ga4/callback')return await ga4.callback(request,env,actor);
   if(path===chat.CALLBACK)return await chat.callback(request,env,actor);
   if(path===searchConsole.CALLBACK_PATH)return await searchConsole.callback(request,env,actor);
   if(path==='/api/vane/bing/report'){
    const source=await bing.report(env,actor,url.searchParams.get('siteId')??'',url.searchParams.get('from')??'',url.searchParams.get('to')??'');
    if(url.searchParams.get('format')==='csv'){const table=url.searchParams.get('table')??'queries';insist(['queries','pages','queryPages','dates','rows','landingPages'].includes(table),'table','Choose a search report table.');const native=table==='landingPages'?await createInsightsService(env,await site(env,url.searchParams.get('siteId')??''),clock(),range).list():null;const data=table==='landingPages'?source.queryPages.filter(r=>r.query===range.searchQuery).map(r=>({...r,vaneVisitors:r.path?native!.entryPages!.find(p=>p.path===r.path)?.visitors??0:null})):source[table as 'queries'];return new Response(toCsv(data),{headers:{...headers,'content-type':'text/csv; charset=utf-8','content-disposition':`attachment; filename="bing-${table}-${source.from}-${source.to}.csv"`}})}
    return json(source);
   }
   if(path==='/api/vane/search-console/report'){
    const source=await searchConsole.report(env,actor,url.searchParams.get('siteId')??'',url.searchParams.get('from')??'',url.searchParams.get('to')??'');
    if(url.searchParams.get('format')==='csv'){const table=url.searchParams.get('table')??'queries';insist(['queries','pages','queryPages','days','landingPages'].includes(table),'table','Choose a search report table.');const native=table==='landingPages'?await createInsightsService(env,await site(env,url.searchParams.get('siteId')??''),clock(),range).list():null;const data=table==='landingPages'?source.queryPages.filter(r=>r.query===range.searchQuery).map(r=>({...r,vaneVisitors:r.path?native!.entryPages!.find(p=>p.path===r.path)?.visitors??0:null})):source[table as 'queries'];return new Response(toCsv(data),{headers:{...headers,'content-type':'text/csv; charset=utf-8','content-disposition':`attachment; filename="google-${table}-${source.from}-${source.to}.csv"`}})}
    return json(source);
   }
   if(path==='/api/vane/movement')return json(await movementHistory(env,actor,url.searchParams.get('siteId')??''));
   if(path==='/api/vane/movement-evidence'){const id=url.searchParams.get('siteId')??'';await evidenceSetting(env,actor,id);const from=localDate(range.from),to=localDate(range.to);insist(from<to&&Date.parse(to)-Date.parse(from)<=3660*86400000,'range','Choose a range of up to ten years.');return json(await sourceEvidence(env,id,from,to));}
   if(path==='/api/vane/instrumentation')return json(await instrumentationHistory(env,actor,url.searchParams.get('siteId')??''));
   if(path==='/api/vane/cutover-scans')return json(await scans(env,actor,url.searchParams.get('siteId')??''));
   if(path==='/api/vane/import-definitions')return json(await importedDefinitions(env,actor,url.searchParams.get('siteId')??''));
   if(path==='/api/vane/agency')return json(await agencyData(env,actor));
   if(path==='/api/vane/sites')return json((await sites(env)).filter(s=>open(s.id)));
   // DASH-005: an unnamed metro's observed place is drawn on the page only; these JSON doors never return it.
   if(path==='/api/vane/summary'&&url.searchParams.has('rollupId'))return json(withoutPlaces(await rollupReport(env,await rollup(env,actor,url.searchParams.get('rollupId')!),range,url.searchParams.get('split')==='site')));
   if(path==='/api/vane/summary')return json(withoutPlaces(await createInsightsService(env,await site(env,url.searchParams.get('siteId')??''),clock(),range).list()));
   // API-002: one report table as CSV, with the dashboard's range, comparison, filters and segment.
   if(path==='/api/vane/csv'){
    const value=await site(env,url.searchParams.get('siteId')??''),report=await createInsightsService(env,value,clock(),{...range,dashboardPages:true}).list()
    const table=url.searchParams.get('table')??'',tables=csvTables(report)
    insist(Object.hasOwn(tables,table),'table','Choose one of the report’s tables.',404)
    const body=table==='campaignComparison'||table==='utmCampaigns'?campaignCsv(table,tables[table]!,value.id,report):toCsv(tables[table]!)
    // Distinguish successive goal selections. Keep the exact name in the file.
    const goal=table==='campaignComparison'&&report.goal?'-'+report.goal.replace(/[^a-zA-Z0-9_-]+/g,'_').slice(0,48):''
    return new Response(body,{headers:{...headers,'content-type':'text/csv; charset=utf-8','content-disposition':`attachment; filename="vane-${value.id}${goal}-${table}-${report.from}-${report.to}.csv"`}})
   }
   // API-002: the whole site as a ZIP of CSVs in Plausible's export layout, for anyone who may open the site.
   if(path==='/api/vane/site-zip'){const value=await site(env,url.searchParams.get('siteId')??''),from=url.searchParams.get('first')||undefined;insist(from===undefined||isDay(from),'first','Choose the first day as YYYY-MM-DD.');const file=await siteZip(env,value,clock(),range.imported!=='off',from);return new Response(file.bytes,{headers:{...headers,'content-type':'application/zip','content-disposition':`attachment; filename="${file.name}"`}})}
   if(path==='/api/vane/realtime'){const live=await realtime(env,await site(env,url.searchParams.get('siteId')??''),clock());return json({...live,metros:live.metros.map(({place,...row})=>row)})}
   if(path==='/api/vane/inventory'){const id=url.searchParams.get('siteId')??'',value=await site(env,id),connected=Boolean((await rows(env,'SELECT 1 FROM vane_search_connections WHERE site_id=?',id)).length);const bingConnected=Boolean((await rows(env,'SELECT 1 FROM vane_bing_connections WHERE site_id=?',id)).length);return json(inventory(value,connected,bingConnected,[...new Set((await chat.connections(env,id)).map(c=>c.provider))],await checkoutEnabled(env,id)));}
   if(path==='/api/vane/audit'){everySite(actor);return json(await auditLog(env,actor));}
   if(path==='/api/vane/proposals') {role(actor,['owner','admin']);return json(visibleProposals(await rows(env,'SELECT * FROM vane_proposals ORDER BY created_at DESC')));}
   if(path==='/api/vane/import-journal')return json(await journal(env,actor,{siteId:url.searchParams.get('siteId')??'',jobId:url.searchParams.get('jobId')??''}));
   if(path==='/api/vane/export'&&url.searchParams.has('siteId')) { const id=url.searchParams.get('siteId')!; return new Response(JSON.stringify(await exportSite(env,actor,id),null,2),{headers:{...headers,'content-type':'application/json','content-disposition':`attachment; filename="vane-site-${id}.json"`}}); }
   if(path==='/api/vane/export')return new Response(JSON.stringify(await exportHistory(env,actor),null,2),{headers:{...headers,'content-type':'application/json','content-disposition':'attachment; filename="vane-history.json"'}});
   if(path==='/app')return await view();
   const match=path.match(/^\/app\/sites\/([\w-]+)$/);if(match)return await view(match[1]);
   const rolled=path.match(/^\/app\/rollups\/([\w-]+)$/);if(rolled){const r=await rollup(env,actor,rolled[1]!);return view(undefined,{rollup:r,report:await rollupReport(env,r,range,url.searchParams.get('split')==='site')})}
  }
  if(request.method==='POST') {
   const p=await input(request);
   for(const id of [p.siteId,p.input?.siteId])if(id!==undefined&&id!=='')inScope(actor,String(id));
   if(path==='/api/vane/sites'&&customization.siteCategory&&url.searchParams.get('format')==='csv') {
    role(actor);
    const records=matchingSites((await sites(env)).filter(s=>open(s.id)),p.q).map(({id,name,origin,config})=>({id,name,origin,category:config.siteCategory??''}));
    await audit(env,actor.id,'site.directory.export','installation',`${records.length} ${records.length===1?'row':'rows'}`);
    return new Response(toCsv(records,['id','name','origin','category']),{headers:{...headers,'content-type':'text/csv; charset=utf-8','content-disposition':'attachment; filename="vane-sites.csv"'}});
   }
   if(path==='/api/vane/agent/draft')return json(await draftChange(env,actor,p),201);
   if(path==='/api/vane/agent/ship'){
    if(p.target!=='nextjs')return json(await refuseShipping(env,actor,p));
    role(actor);
    insist(Object.keys(p).every(k=>['siteId','id','target','approved'].includes(k)),'fields','Approve only the saved redirect draft.');
    insist(p.approved===true,'redirect_approval','Explicitly approve the exact redirect draft.',409);
    return json(await changeRedirect(env,actor,p,'approved'));
   }
   if(path==='/api/vane/agent/redirect/verify')return json(await changeRedirect(env,actor,p,'verified'));
   if(path==='/api/vane/agent/redirect/revoke')return json(await changeRedirect(env,actor,p,'revoked'));
   if(path==='/api/vane/agent/brief')return json(await growthBrief(env,actor,p));
   if(path==='/api/vane/agent/dismiss')return json(await dismissOpportunity(env,actor,p));
   if(path==='/api/vane/agent/measure')return json(await measureChange(env,actor,p));
   if(path==='/api/vane/agent/pursue')return json(await pursueAnomaly(env,actor,p));
   if(path==='/api/vane/agency'){await agencyAction(env,actor,request,p);return json({ok:true});}
   if(path==='/api/vane/heat-settings')return json(await configureHeat(env,actor,p));
   if(path==='/api/vane/ask-settings')return json(await configureAsk(env,actor,p));
   if(path==='/api/vane/ask')return json(await ask(env,{siteId:String(p.siteId??''),question:p.question,query:p.query,actor:actor.id}));
   if(path==='/api/vane/commands')return json(await prepare(env,actor,p.command,p.input??{},'command API'),201);
   if(path==='/api/vane/proxy-connections')return json(await proxyCommand(env,actor,p));
   if(path==='/api/vane/parallel-run')return json(await parallelRun(env,actor,p));
   if(path==='/api/vane/import-preview')return json(await preview(env,actor,{siteId:p.siteId,cutover:p.cutover,preferNew:p.preferNew,document:p.ga4?await readGa4(env,actor,{...p.ga4,siteId:p.siteId}):p.plausible?await (p.plausible.history?readPlausibleHistory:readPlausible)(env,actor,{...p.plausible,siteId:p.siteId}):p.matomo?await readMatomo(env,actor,{siteId:p.siteId,...p.matomo}):p.document}));
   if(path==='/api/vane/import-apply'){
    if(p.jobId!==undefined){if(p.document!==undefined||p.cutover!==undefined||p.preferNew!==undefined)throw new MoveinError('AMBIGUOUS_IMPORT_RESUME');return json(await resume(env,actor,{siteId:p.siteId,jobId:p.jobId,fingerprint:p.fingerprint}));}
    return json(await apply(env,actor,{siteId:p.siteId,cutover:p.cutover,preferNew:p.preferNew,document:p.document,fingerprint:p.fingerprint}));
   }
   if(path==='/api/vane/import-undo')return json(await undo(env,actor,{siteId:p.siteId,jobId:p.jobId}));
   if(path==='/api/vane/movement')return json(await investigateMovement(env,actor,p));
   if(path==='/api/vane/movement-evidence/settings')return json(await configureEvidence(env,actor,p));
   if(path==='/api/vane/instrumentation/github')return json(await configureGitHub(env,actor,p)??{connected:p.enabled==='on'});
   if(path==='/api/vane/instrumentation/github-pr')return json(await publishGitHubDraft(env,actor,p));
   if(path==='/api/vane/instrumentation/run')return json(await investigateInstrumentation(env,actor,p));
   if(path==='/api/vane/instrumentation/prepare')return json(await prepareInstrumentationFix(env,actor,p),201);
   if(path==='/api/vane/instrumentation/verify')return json(await verifyInstrumentationFix(env,actor,p));
   if(path==='/api/vane/cutover-scan')return json(await scan(env,actor,{siteId:String(p.siteId),pageLimit:p.pageLimit}));
   if(path==='/api/vane/install-check')return json(await verifyInstallation(env,actor,p.siteId,p.path));
   if(path==='/api/vane/site-import')return json(await importSite(env,actor,p.archive),201);
   if(path==='/api/vane/restore')return json(await restoreHistory(env,actor,p.archive,p.journal));
   // MOBILE-001: the alerts page's script sends this browser's push subscription, or turns it off.
   if(path==='/api/vane/push/subscribe')return json(await subscribePush(env,actor,p),201);
   if(path==='/api/vane/push/unsubscribe')return json(await unsubscribePush(env,actor,p));
   if(path==='/app/action') {
    if(p.operation?.startsWith('agency.')){const notice=await agencyAction(env,actor,request,p)??'Agency settings saved.';return redirect('/app?'+new URLSearchParams({section:'agency',notice}))}

    // Approval has a deliberately separate human form surface. The command API
    // can prepare and inspect; it cannot apply pending configuration or erasure.
    if(p.operation?.startsWith('proposal.')||p.operation==='restore.live')insist(request.headers.get('content-type')?.includes('application/x-www-form-urlencoded'),'approval','Review and approve the proposal using its form.');
    if(p.operation==='import.definition.prepare'||p.operation==='import.funnel.prepare'){if(p.operation==='import.definition.prepare')await prepareImportedDefinition(env,actor,p);else await prepareRebuiltFunnel(env,actor,p);return redirect('/app?section=approvals&notice=Definition+prepared+for+approval.')}
    if(p.operation==='import.goal.prepare'){await prepareImportedGoal(env,actor,p);return redirect('/app?section=approvals&notice=Goal+prepared+for+approval.')}
    if(p.operation==='restore.live'){await confirmLive(env,actor,clock());return redirect('/app?notice=This+copy+is+the+live+one.+What+comes+due+from+now+on+is+sent.')}
    if(p.operation==='agent.dismiss'){await dismissOpportunity(env,actor,p);return redirect(`/app/sites/${encodeURIComponent(p.siteId)}?section=settings`)}
    if(p.operation==='ga4.begin')return await ga4.begin(request,env,actor,String(p.siteId));
    if(p.operation==='ga4.property'){await ga4.selectProperty(env,actor,{siteId:String(p.siteId),property:String(p.property)});return redirect(`/app/sites/${encodeURIComponent(p.siteId)}?section=history`)}
    if(p.operation==='ga4.disconnect'){await ga4.disconnect(env,actor,String(p.siteId));return redirect(`/app/sites/${encodeURIComponent(p.siteId)}?section=history`)}
    if(p.operation==='import.parallel')return view(p.siteId,{section:'history',parallelReport:await parallelRun(env,actor,p)});
    if(['import.preview','import.ga4.preview','import.matomo.preview','import.matomo.csv.preview','import.plausible.export.preview','import.plausible.api.preview','import.fathom.preview'].includes(p.operation)) {
     let document=p.document;
     switch(p.operation) {
      case 'import.ga4.preview':document=await readGa4(env,actor,p);break;
      case 'import.plausible.export.preview':document=await readPlausibleExport(p.plausibleZip,p.day,p.currency);break;
      case 'import.plausible.api.preview':document=await (p.history?readPlausibleHistory:readPlausible)(env,actor,p);break;
      case 'import.matomo.preview':document=await readMatomo(env,actor,p);break;
      case 'import.matomo.csv.preview':document={format:'vane-matomo-reports/1',day:p.day,currency:p.currency,reports:{[String(p.report)]:p.document}};break;
      case 'import.fathom.preview':document={format:'vane-fathom-csv/1',traffic:p.traffic,breakdown:p.breakdown,events:p.events,day:p.day,currency:p.currency,valueUnit:p.valueUnit};break;
     }
     const result=await preview(env,actor,{siteId:p.siteId,cutover:p.cutover,preferNew:p.preferNew,document});
     return view(p.siteId,{section:'history',importPreview:{fingerprint:result.fingerprint,count:result.normalized.length+result.aggregates.length,aggregates:result.aggregates,skipped:result.skipped,cutover:result.cutover,overlap:result.overlap,preferNew:result.preferNew,warnings:['Visitor identifiers, titles and raw URLs were discarded before custody. Historical consent and sampling are unknown.'],rows:result.normalized.map(e=>({date:e.day,path:e.path,visits:e.kind==='pageview'?1:0,source:e.source,campaign:e.campaign,goal:e.kind==='pageview'?'':e.kind}))},importCarry:JSON.stringify(result.carry)});
    }
    if(p.operation==='ask.configure'){await configureAsk(env,actor,{siteId:p.siteId,enabled:p.enabled});return redirect(`/app/sites/${encodeURIComponent(p.siteId)}?${new URLSearchParams({section:'ask',notice:'Question setting saved.'})}`)}
    if(p.operation==='ask.question'||p.operation==='ask.run'){const result=await ask(env,{siteId:p.siteId,actor:actor.id,...(p.operation==='ask.run'?{query:JSON.parse(String(p.query??'null'))}:{question:p.question})});return view(p.siteId,{section:'ask',ask:{setting:undefined as never,result}})}
    if(p.operation==='heat.configure'){await configureHeat(env,actor,{siteId:p.siteId,path:p.path,enabled:p.enabled});return redirect(`/app/sites/${encodeURIComponent(p.siteId)}?${new URLSearchParams({section:'heat',heatPath:p.path,notice:'Page choice saved.'})}`)}
    if(p.operation==='instrumentation.github.configure'){await configureGitHub(env,actor,p);return redirect(`/app/sites/${encodeURIComponent(p.siteId)}?section=settings&notice=GitHub+source+connection+updated.#instrumentation`)}
    if(p.operation==='instrumentation.github.publish'){const result=await publishGitHubDraft(env,actor,p);return redirect(`/app/sites/${encodeURIComponent(p.siteId)}?${new URLSearchParams({section:'settings',notice:result.state==='published'?'Draft PR confirmed. Review and deploy it through your own repository workflow.':'The provider outcome remains uncertain; inspect the source repository. No write was replayed.'})}#instrumentation`)}
    if(p.operation==='movement.explain'){const {operation,...input}=p;const result=await investigateMovement(env,actor,input);return redirect(`/app/sites/${encodeURIComponent(result.siteId)}?${new URLSearchParams({from:result.from,to:result.to,compare:'custom',compareFrom:result.comparedFrom,compareTo:result.comparedTo,imported:'off'})}#movement`)}
    if(p.operation==='checkout.configure'){
     const id=String(p.siteId??''),key=await configureCheckout(env,actor,id,p.enabled);
     return view(id,{section:'settings',checkoutKey:key,notice:key?'Checkout webhook enabled. Copy the signing key now.':'Checkout webhook disabled.'});
    }
    if(p.operation==='movement.evidence.configure'){const result=await configureEvidence(env,actor,p);return view(result.siteId,{section:'settings',agentEvidenceToken:result.token,notice:result.token?'Aggregate evidence enabled. Copy the credential now.':'Aggregate evidence credential revoked.'});}
    if(p.operation==='instrumentation.measure'){
     const result=await measureChange(env,actor,p);
     return redirect(`/app/sites/${encodeURIComponent(result.siteId)}?section=settings#measurement-${encodeURIComponent(result.id)}`);
    }
    if(p.operation==='instrumentation.run'||p.operation==='instrumentation.prepare'||p.operation==='instrumentation.verify'){const result:any=await (p.operation==='instrumentation.run'?investigateInstrumentation:p.operation==='instrumentation.prepare'?prepareInstrumentationFix:verifyInstrumentationFix)(env,actor,p);return redirect(`/app/sites/${encodeURIComponent(p.siteId)}?${new URLSearchParams({section:'settings',notice:result.state==='unverified'?result.missing.join(' '):result.state==='verified'?'Instrumentation fix verified.':p.operation==='instrumentation.run'?'Investigation complete; review the evidence and unknowns.':'Fix prepared for owner approval.'})}#instrumentation`)}
    if(p.operation==='install.scan'){await scan(env,actor,{siteId:p.siteId,pageLimit:p.pageLimit});return redirect(`/app/sites/${encodeURIComponent(p.siteId)}?section=settings`)}
    if(p.operation==='chat.slack.begin')return view(p.siteId,{section:'settings',chatAuthorize:await chat.begin(request,env,actor,p)});
    if(p.operation==='chat.nook.connect'){const id=await chat.nook(env,actor,p);return redirect(chat.settings(id))}
    if(p.operation==='chat.teams.connect'){const id=await chat.teams(env,actor,p);return redirect(chat.settings(id))}
    if(p.operation==='chat.disconnect'){const result=await chat.disconnect(env,actor,String(p.id));return redirect(chat.settings(result.siteId).replace('#chat-reports','')+'&'+new URLSearchParams({notice:result.outcome})+'#chat-reports')}
    if(p.operation==='chat.test'){const id=await chatDelivery.testDelivery(env,actor,String(p.id));return redirect(chat.settings(id))}
    if(p.operation==='chat.schedule'){const id=await chatDelivery.subscribe(env,actor,p);return redirect(chat.settings(id))}
    if(p.operation==='chat.unschedule'){const id=await chatDelivery.unsubscribe(env,actor,String(p.id));return redirect(chat.settings(id))}
    if(p.operation==='search.bing.connect'){await bing.connect(env,actor,{siteId:String(p.siteId),property:String(p.property),apiKey:String(p.apiKey)});return redirect(`/app/sites/${encodeURIComponent(p.siteId)}?section=settings&notice=Bing+connected.`)}
    if(p.operation==='search.bing.sync'){await bing.runNow(env,actor,String(p.siteId));return redirect(`/app/sites/${encodeURIComponent(p.siteId)}?section=settings&notice=Bing+source+checked.`)}
    if(p.operation==='search.bing.disconnect'){await bing.disconnect(env,actor,String(p.siteId));return redirect(`/app/sites/${encodeURIComponent(p.siteId)}?section=settings&notice=Bing+disconnected.`)}
    if(p.operation==='search.google.begin')return await searchConsole.begin(request,env,actor,String(p.siteId));
    if(p.operation==='search.google.property'){await searchConsole.selectProperty(env,actor,{siteId:String(p.siteId),property:String(p.property)});await searchConsole.runNow(env,actor,String(p.siteId));return redirect(`/app/sites/${encodeURIComponent(p.siteId)}?section=settings&notice=Google+property+connected.`)}
    if(p.operation==='search.google.sync'){await searchConsole.runNow(env,actor,String(p.siteId),p.from&&p.to?{from:p.from,to:p.to}:undefined);return redirect(`/app/sites/${encodeURIComponent(p.siteId)}?section=settings&notice=Google+source+checked.`)}
    if(p.operation==='search.google.disconnect'){await searchConsole.disconnect(env,actor,String(p.siteId));return redirect(`/app/sites/${encodeURIComponent(p.siteId)}?section=settings&notice=Google+disconnected.`)}
    // Only the filters are saved. Reopen the same report with those
    // conditions supplied once, by the new segment.
    if(p.operation==='segment.save'){
     const saved=await saveSegment(env,actor,p)
     const query=new URLSearchParams({section:'report',segment:saved.id,notice:'Segment saved for the team.'})
     for(const key of Object.keys(range)){
      if(key!=='filters'&&key!=='segment'&&Object.hasOwn(p,key)&&typeof p[key]==='string')query.set(key,p[key])
     }
     return redirect(`/app/sites/${encodeURIComponent(saved.siteId)}?${query}`)
    }
    // CONV-009: a selector preview renders on the settings page; nothing is stored.
    if(p.operation==='event.preview')return view(p.siteId,{section:'settings',eventPreview:await previewSelector(env,actor,p)});
    // TEAM-001: invitations, grants, removal and ownership transfer go through Base's account doors with this request.
    if(p.operation==='team.invite'){const notice=inviteNotice(env,await invite(env,actor,request,p));return redirect('/app?'+new URLSearchParams({section:'team',notice}))}
    if(p.operation==='team.readmit'){const notice=inviteNotice(env,await readmit(env,actor,request,p));return redirect('/app?'+new URLSearchParams({section:'team',notice}))}
    if(p.operation==='team.management'){await setManagement(env,actor,session,p);return redirect('/app?'+new URLSearchParams({section:'team',notice:p.mode==='revoke'?'Delegation ended.':'Delegation saved. Company policy still applies.'}))}
    if(p.operation==='team.grant'){const {uninvited}=await regrant(env,actor,request,p);return redirect('/app?'+new URLSearchParams({section:'team',notice:uninvited?'Access changed. The invitation they were sent no longer works: invite this person again.':'Access changed. It applies at once.'}))}
    if(p.operation==='team.remove'){await remove(env,actor,request,String(p.operatorId??''));return redirect('/app?'+new URLSearchParams({section:'team',notice:'Removed. Their sessions have ended.'}))}
    if(p.operation==='team.transfer'){await transferOwnership(env,actor,request,p);return redirect('/signin?returnTo=%2Fapp')}
    // API-001: a new key is rendered once in this response, never put in a redirect URL.
    if(p.operation==='apikey.create')return view(undefined,{section:'api',notice:'Key created. Copy it now: it is not shown again.',apiToken:await createKey(env,actor,p)});
    if(p.operation==='apikey.revoke'){await revokeKey(env,actor,String(p.id??''));return redirect('/app?'+new URLSearchParams({section:'api',notice:'Key revoked. It is refused from now on.'}))}
    // MOBILE-001: a browser removed from the alerts page, and a test alert to the person's own browsers.
    if(p.operation==='push.remove'){await unsubscribePush(env,actor,{id:p.id});return redirect('/app?'+new URLSearchParams({section:'alerts',notice:'That browser no longer receives alerts.'}))}
    if(p.operation==='push.test'){const sent=await testPush(env,actor,String(p.siteId??''));return redirect('/app?'+new URLSearchParams({section:'alerts',notice:sent?`Test alert sent to ${sent===1?'one browser':`${sent} browsers`}.`:'No push service accepted the test alert.'}))}
    // ALERT-001: traffic alerts.
    if(p.operation==='alert.create'){const id=await createAlert(env,actor,p);return redirect(`/app/sites/${encodeURIComponent(id)}?${new URLSearchParams({section:'settings',notice:'Alert added.'})}`)}
    // ALERT-002: the owner sets the daily tracking-health check's local time.
    if(p.operation==='health.time'){const id=await setHealthTime(env,actor,p);return redirect(`/app/sites/${encodeURIComponent(id)}?${new URLSearchParams({section:'settings',notice:'Tracking-health check time saved.'})}`)}
    if(['tracking-outage.record','tracking-outage.correct','tracking-outage.remove'].includes(String(p.operation))){
     const siteId=String(p.siteId??''),id=String(p.id??'');let notice='Tracking outage recorded.';
     if(p.operation==='tracking-outage.record')await recordTrackingOutage(env,actor,siteId,p);
     else if(p.operation==='tracking-outage.correct'){await correctTrackingOutage(env,actor,siteId,id,p);notice='Tracking outage corrected.'}
     else{await removeTrackingOutage(env,actor,siteId,id);notice='Tracking outage removed.'}
     return redirect(`/app/sites/${encodeURIComponent(siteId)}?${new URLSearchParams({section:'settings',notice})}#tracking-outages`);
    }
    // FOLLOW-001: follow-up items and the owner's reminder policy.
    if(['follow.ack','follow.assign','follow.comment','follow.resolve'].includes(String(p.operation))){const id=await followAction(env,actor,p);return redirect(`/app/sites/${encodeURIComponent(id)}?${new URLSearchParams({section:'settings',notice:'Follow-up item updated.'})}#follow-up`)}
    if(p.operation==='follow.policy'){const id=await savePolicy(env,actor,p);return redirect(`/app/sites/${encodeURIComponent(id)}?${new URLSearchParams({section:'settings',notice:'Follow-up policy saved.'})}#follow-up`)}
    if(p.operation==='calendar.close'){const id=await addClosedDay(env,actor,p);return redirect(`/app/sites/${encodeURIComponent(id)}?${new URLSearchParams({section:'settings',notice:'Closed day added to the business calendar.'})}`)}
    if(p.operation==='calendar.open'){const id=await deleteClosedDay(env,actor,p);return redirect(`/app/sites/${encodeURIComponent(id)}?${new URLSearchParams({section:'settings',notice:'Closed day removed.'})}`)}
    if(p.operation==='maintenance.add'){const id=await addWindow(env,actor,p);return redirect(`/app/sites/${encodeURIComponent(id)}?${new URLSearchParams({section:'settings',notice:'Maintenance window added.'})}`)}
    if(p.operation==='maintenance.delete'){const id=await deleteWindow(env,actor,String(p.id??''));return redirect(`/app/sites/${encodeURIComponent(id)}?${new URLSearchParams({section:'settings',notice:'Maintenance window deleted.'})}`)}
    if(p.operation==='alert.delete'){const id=await deleteAlert(env,actor,String(p.id??''));return redirect(`/app/sites/${encodeURIComponent(id)}?${new URLSearchParams({section:'settings',notice:'Alert deleted.'})}`)}
    // REPORT-001: email report subscriptions.
    if(p.operation==='report.subscribe'){const made=await subscribe(env,actor,p);return redirect(`/app/sites/${encodeURIComponent(made.siteId)}?${new URLSearchParams({section:'settings',notice:made.visitorsOnly?'Subscribed to the email report, with visitors only.':'Subscribed to the email report, with goals and revenue.'})}`)}
    if(p.operation==='report.unsubscribe'){const id=await unsubscribe(env,actor,String(p.id??''));return redirect(`/app/sites/${encodeURIComponent(id)}?${new URLSearchParams({section:'settings',notice:'Unsubscribed from the email report.'})}`)}
    if(p.operation==='address.erase'){const notice=await eraseAddress(env,actor,p);return redirect(`/app/sites/${encodeURIComponent(String(p.siteId))}?${new URLSearchParams({section:'settings',notice})}`)}
    // API-003: a signing secret is rendered once in this response, never put in a redirect URL.
    if(p.operation==='webhook.create'){const made=await createWebhook(env,actor,p);return view(made.siteId,{section:'settings',notice:'Webhook added. Copy its signing secret now: it is not shown again.',webhookSecret:made.secret})}
    if(p.operation==='webhook.delete'){const id=await deleteWebhook(env,actor,String(p.id??''));return redirect(`/app/sites/${encodeURIComponent(id)}?${new URLSearchParams({section:'settings',notice:'Webhook deleted; its pending deliveries are dropped.'})}`)}
    // API-002: the owner's scheduled warehouse export.
    if(p.operation==='export.save'){const id=await saveExport(env,actor,p);return redirect(`/app/sites/${encodeURIComponent(id)}?${new URLSearchParams({section:'settings',notice:'Scheduled export saved. The secret key is sealed and not shown again.'})}`)}
    if(p.operation==='export.delete'){const id=await deleteExport(env,actor,String(p.siteId??''));return redirect(`/app/sites/${encodeURIComponent(id)}?${new URLSearchParams({section:'settings',notice:'Scheduled export stopped and its key erased.'})}`)}
    if(p.operation==='export.run'){const siteId=String(p.siteId??''),sent=await runExportNow(env,actor,siteId),refused=(await exportOf(env,siteId))?.next_attempt_at;return redirect(`/app/sites/${encodeURIComponent(String(p.siteId))}?${new URLSearchParams({section:'settings',notice:sent.length?`Exported ${sent.join(', ')}.`:refused?'The export was refused: see the last result below.':'Nothing new to export: every ended day has been sent.'})}`)}
    if(p.operation==='rollup.create')return redirect('/app/rollups/'+encodeURIComponent(await createRollup(env,actor,p))+'?'+new URLSearchParams({notice:'Roll-up created.'}));
    if(p.operation?.startsWith('proxy.')){const made=await proxyCommand(env,actor,p);return view(p.siteId,{section:'settings',notice:'Proxy connection updated. Server credentials are shown only once.',proxyCredential:made?.credential??undefined});}
    if(p.operation==='redirect.draft'||p.operation==='redirect.approve'||p.operation==='redirect.verify'||p.operation==='redirect.revoke'){
     const siteId=String(p.siteId??'');let id:string;
     if(p.operation==='redirect.draft'){
      ({id}=await draftChange(env,actor,{siteId,target:'nextjs',source:p.source,destination:p.destination,from:p.from,to:p.to,connectionId:p.connectionId}));
     }else{
      ({id}=await changeRedirect(env,actor,p,p.operation==='redirect.approve'?'approved':p.operation==='redirect.verify'?'verified':'revoked'));
     }
     return redirect(`/app/sites/${encodeURIComponent(siteId)}?section=settings#redirect-${encodeURIComponent(id)}`);
    }
    const result=await action(env,actor,p),query=new URLSearchParams({notice:result.notice,...(result.section?{section:result.section}:{})});
    if(p.operation==='annotation.launch.add'||p.operation==='annotation.launch.delete'){
     const destination='/app/sites/'+encodeURIComponent(result.siteId!)
     const referer=request.headers.get('referer')??''
     const previous=URL.canParse(referer)?new URL(referer):null
     const range=previous?.origin===url.origin&&previous.pathname===destination?previous.searchParams:query
     range.set('notice',result.notice)
     return redirect(`${destination}?${range}#notes`)
    }
    if(result.continueImport){const reviewed=await preview(env,actor,{siteId:p.siteId,cutover:p.cutover,preferNew:p.preferNew,document:JSON.parse(p.document)});return view(p.siteId,{section:'history',notice:result.notice,importPreview:{fingerprint:reviewed.fingerprint,count:reviewed.aggregates.length+reviewed.normalized.length,aggregates:reviewed.aggregates,cutover:reviewed.cutover,overlap:reviewed.overlap},importCarry:JSON.stringify(reviewed.carry)});}
    // DASH-009: a new annotation secret is rendered once in this response, never put in a redirect URL.
    if(result.secret)return view(result.siteId,{section:result.section,notice:result.notice,secret:result.secret});
    // SHARE-001: a new shared link's URL is rendered once in this response, never put in a redirect URL.
    if(result.sharePath)return view(result.siteId,{section:result.section,notice:result.notice,sharePath:result.sharePath,reportOrigin:await reportOrigin(env,result.siteId!)});
    return redirect((result.siteId?'/app/sites/'+encodeURIComponent(result.siteId):'/app')+'?'+query);
   }
  }
  return json({error:'not_found'},404);
 } catch(caught) {
  // TEAM-001: Base's account doors refuse with a code; the team page names the reason.
  const error=caught instanceof AuthError?new VaneError(caught.code,ACCOUNT_REFUSALS[caught.code]??'The team change was refused: '+caught.code.replaceAll('_',' ')+'.',caught.status):caught;
  const known=error instanceof VaneError||error instanceof MoveinError;
  const message=known?error.message:'The operation could not complete. Check the document and refresh before trying again.';
  const status=known?error.status:400;
  if((path.startsWith('/app')||path===chat.CALLBACK)&&actor) {const response=await view(undefined,{error:message,section:undefined});return new Response(response.body,{status,headers:response.headers});}
  return json({error:known?error.code:'invalid_operation',message},status);
 }
}
