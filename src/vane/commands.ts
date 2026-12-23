import { allow, atomic, day, everySite, inScope, insist, role, rows, site, statement, uid, type Actor, type Env, type Site } from './core'
import { cleanSite } from './privacy'
import { eraseSite } from './movein/index'
import { deletionFence } from './deletion-fence'
import { auditSql, auditStatement } from './audit'
import { versioned } from './definitions'
import { localDay } from './visitors'
import { clock } from './clock'
import { approveMetroNames } from './metro-names'
import { categoryLabel, customization } from './customization'
import { retentionChoice } from './retention'
import { deleteSiteEvents } from './raw/store'
// TEAM-001: an analyst's settings proposal changes only goals (with scroll goals), funnels and no-code events; every
// other setting is carried over from the site as it stands. The owner still approves it.
function analystChange(value:Site,input:any) {
 const config:any={...value.config};
 if('customGoals' in input)config.customGoals=input.customGoals;
 if('goals' in input){config.goals=input.goals;config.scrollGoals=input.scrollGoals}
 for(const key of ['funnels','eventDefinitions','propertyNames','propertySources'])if(key in input)config[key]=input[key];
 return {name:value.name,origin:value.origin,config};
}
// Settings history and native measurements use the same product clock.
const proposalTime=(command:string)=>command==='site.create'||command==='site.configure'?clock():Date.now();

export function proposedSite(input:any,current?:Site) {
 const config=input.config??input;
 const timeZone=config.timeZone??(current?current.config.timeZone:customization.defaultSiteTimeZone);
 const proposed=cleanSite({...input,config:{...config,timeZone}},current?retentionChoice(current.config):customization.newSiteRetention);
 const previous=current?.config.siteCategory;
 if(previous&&!Object.hasOwn(input.config??input,'siteCategory'))proposed.config.siteCategory=previous;
 const category=proposed.config.siteCategory;
 if(category&&category!==previous)insist(customization.siteCategory?.options.includes(category),'site_category',`Choose a configured ${categoryLabel} or leave it empty.`);
 return proposed;
}
// The command API is the agent door: proposals it prepares are audited as agent actions.
export async function prepare(env:Env,actor:Actor,command:string,input:any,channel:'app'|'command API'|`key:${string}`,definitionEvidence?:{name:string;callSites:{url:string;at:number;kind:string;rewrite:string}[]}[],instrumentationApproval?:{diffHash:string;files:string[]}) {
 allow(actor,'analyst');
 // DASH-005: a metro-name table is uploaded only on the site's settings page by a signed-in owner or administrator.
 insist(command!=='metro.names','forbidden','Metro names are uploaded on the site’s settings page by its owner or an administrator; the command API cannot prepare them.',403);
 insist(['site.create','site.configure','history.erase','site.delete'].includes(command),'command','Unknown preparation command.');
 // TEAM-001: an analyst prepares only settings changes, and a new site needs installation-wide access.
 if(actor.access==='analyst')insist(command==='site.configure','forbidden','An analyst prepares only goal, funnel and no-code event changes.',403);
 if(command==='site.create')everySite(actor);else inScope(actor,String(input.siteId));
 let payload:any;
 if(command==='site.create')payload={...proposedSite(input),siteId:uid()};
 else { const value=await site(env,String(input.siteId)); payload={siteId:value.id,version:value.version,...(command==='site.configure'?proposedSite(actor.access==='analyst'?analystChange(value,input):input,value):{})}; }
 if(instrumentationApproval){allow(actor,'owner');payload.instrumentationApproval=instrumentationApproval}
 if(definitionEvidence?.length)payload.definitionEvidence=definitionEvidence;
 const id=uid();
 await atomic(env,actor,[statement(env,"INSERT INTO vane_proposals(id,command,payload_json,state,prepared_by,created_at) VALUES(?,?,?,'pending',?,?)",id,command,JSON.stringify(payload),actor.id,proposalTime(command)),auditStatement(env,actor.id,channel==='command API'?'agent.prepare':'proposal.prepare',id,`${command} for site ${payload.siteId} via ${channel}`)],actor.access==='analyst'?['owner','admin','member']:['owner','admin']);
 return {id,command,payload,state:'pending'};
}
// Native owner decisions and delegated changes commit the same dated settings
// against the version that was reviewed. The caller batches authority and history.
export function configurationUpdate(env:Env,current:Site,next:Pick<Site,'name'|'origin'|'config'>,at:number) {
 const config=versioned(current.config,next.config,localDay(at,next.config.timeZone??'UTC'),at)
 return statement(env,'UPDATE vane_sites SET name=?,origin=?,config_json=?,version=version+1 WHERE id=? AND version=?',
  next.name,next.origin,JSON.stringify(config),current.id,current.version)
}
export async function decide(env:Env,actor:Actor,id:string,approve:boolean) {
 role(actor);
 const p=(await rows(env,'SELECT * FROM vane_proposals WHERE id=?',id))[0];
 insist(p&&p.state==='pending','proposal','This proposal is no longer awaiting approval.',409);
 const payload=JSON.parse(p.payload_json),at=proposalTime(p.command);
 const guard=statement(env,"INSERT INTO vane_guard(value) SELECT CASE WHEN EXISTS(SELECT 1 FROM vane_proposals WHERE id=? AND state='pending') THEN 1 ELSE 0 END",id);
 const change=statement(env,"UPDATE vane_proposals SET state=?,approved_by=?,approved_at=? WHERE id=? AND state='pending'",approve?'approved':'rejected',actor.id,at,id);
 if(approve&&p.command==='metro.names')return approveMetroNames(env,actor,p,payload);
 const operations=[guard];
 // METRIC-004: an approved visit-timeout change becomes a definition version dated the site's local day of approval.
 const dated=(before:any,next:any)=>versioned(before,next,localDay(clock(),next.timeZone??'UTC'),clock());
 if(approve&&p.command==='site.create') { operations.push(statement(env,'INSERT INTO vane_sites(id,name,origin,config_json,created_at) VALUES(?,?,?,?,?)',payload.siteId,payload.name,payload.origin,JSON.stringify(dated(null,payload.config)),at)); }
 if(approve&&p.command!=='site.create') {
  const current=await site(env,payload.siteId); insist(current.version===payload.version,'stale','Site settings changed; prepare a new proposal.',409);
  operations.push(statement(env,'INSERT INTO vane_guard(value) SELECT CASE WHEN EXISTS(SELECT 1 FROM vane_sites WHERE id=? AND version=?) THEN 1 ELSE 0 END',current.id,payload.version));
  if(p.command==='site.configure'){for(const [name,g] of Object.entries(payload.config.customGoals??{}) as [string,any][])if(g.source&&JSON.stringify(current.config.customGoals?.[name])!==JSON.stringify(g))operations.push(statement(env,"INSERT INTO vane_annotations(id,site_id,day,kind,text,url,author,at) VALUES(?,?,?,'settings',?,NULL,?,?)",uid(),current.id,localDay(clock(),payload.config.timeZone??'UTC'),`Goal ${name} approved; recovered source: ${g.source}.`,actor.id,clock()));for(const name of payload.config.propertyNames??[])if(payload.config.propertySources?.[name]&&current.config.propertySources?.[name]!==payload.config.propertySources[name])operations.push(statement(env,"INSERT INTO vane_annotations(id,site_id,day,kind,text,url,author,at) VALUES(?,?,?,'settings',?,NULL,?,?)",uid(),current.id,localDay(clock(),payload.config.timeZone??'UTC'),`Property ${name} approved; recovered source: ${payload.config.propertySources[name]}.`,actor.id,clock()))}
  if(p.command==='site.configure')operations.push(configurationUpdate(env,current,payload,at));
  // SITE-001: deleting a site first erases its history exactly as history.erase does, then removes the site with its
  // counters and salts. Import custody checks the site at the end of its erasure, so the site goes in a second batch;
  // until it commits the proposal stays pending and approving again finishes the deletion.
  if(p.command==='history.erase'||p.command==='site.delete') {
   const remove=p.command==='site.delete',erasedThrough=localDay(clock(),current.config.timeZone??'UTC');
   await eraseSite(env,actor,current.id,[
    ...await deletionFence(env),
    {sql:"INSERT INTO vane_guard(value) SELECT CASE WHEN EXISTS(SELECT 1 FROM vane_proposals WHERE id=? AND state='pending') THEN 1 ELSE 0 END",params:[id]},
    {sql:'INSERT INTO vane_guard(value) SELECT CASE WHEN EXISTS(SELECT 1 FROM vane_sites WHERE id=? AND version=?) THEN 1 ELSE 0 END',params:[current.id,payload.version]},
    {sql:"DELETE FROM vane_annotations WHERE site_id=? AND kind='note' AND id GLOB 'manual:*'",params:[current.id]},
    deleteSiteEvents(current.id),
    {sql:'DELETE FROM vane_signals WHERE site_id=?',params:[current.id]},
    {sql:'DELETE FROM vane_exclusions WHERE site_id=?',params:[current.id]},
    // ALERT-002: the latest tracking-health result is derived from that history; the owner's check time stays.
    {sql:'UPDATE vane_health SET checked_day=NULL,checked_at=NULL,result_json=NULL WHERE site_id=?',params:[current.id]},
    {sql:'DELETE FROM vane_auto_events WHERE site_id=?',params:[current.id]},
    {sql:'DELETE FROM vane_custom_events WHERE site_id=?',params:[current.id]},
    {sql:'DELETE FROM vane_event_props WHERE site_id=?',params:[current.id]},
    {sql:'DELETE FROM vane_ecommerce_lines WHERE site_id=?',params:[current.id]},
    {sql:'DELETE FROM vane_exposures WHERE site_id=?',params:[current.id]},
    ...['vane_checkout_orders','vane_agent_work','vane_instrumentation_prs','vane_movement_investigations','vane_agent_evidence','vane_instrumentation_fixes','vane_instrumentation_runs','vane_cutover_scans','vane_bing_rows','vane_search_rows','vane_search_days'].map(table=>({sql:`DELETE FROM ${table} WHERE site_id=?`,params:[current.id]})),
    ...(remove?[]:[auditSql(actor.id,'proposal.approve',id,`history.erase for site ${current.id}`),auditSql(actor.id,'history.erase',current.id,`version ${payload.version}`),{sql:"UPDATE vane_proposals SET state='approved',approved_by=?,approved_at=? WHERE id=? AND state='pending'",params:[actor.id,at,id]}]),
    {sql:'INSERT INTO vane_deletions(id,site_id,before_day,at,actor,reason) VALUES(?,?,?,?,?,?)',params:[uid(),current.id,day(Date.parse(erasedThrough)+86400000),at,actor.id,remove?'site-deletion':'owner-erasure']},
    {sql:'DELETE FROM vane_guard',params:[]},
   ]);
   if(!remove)return {id,state:'approved',siteId:current.id};
   const late=deleteSiteEvents(current.id);
   await atomic(env,actor,[guard,operations[1]!,...['vane_agent_dismissals','vane_instrumentation_github','vane_instrumentation_prs','vane_agent_evidence_keys','vane_movement_investigations','vane_agent_evidence','vane_instrumentation_fixes','vane_instrumentation_runs','vane_agency_sites','vane_cutover_scans','vane_bing_connections','vane_bing_rows','vane_ga4_connections','vane_ga4_oauth_states','vane_search_oauth_states','vane_search_connections','vane_search_rows','vane_search_days','vane_signals','vane_exclusions','vane_auto_events','vane_import_events','vane_import_reports','vane_admission','vane_salts','vane_annotations','vane_annotation_hooks','vane_github_keys','vane_exports','vane_webhooks','vane_webhook_deliveries','vane_webhook_attempts','vane_report_subscriptions','vane_report_sends','vane_alerts','vane_alert_log','vane_health','vane_maintenance','vane_closed_days','vane_follow_policy','vane_follow_items','vane_follow_events','vane_segments','vane_share_links','vane_custom_events','vane_event_props','vane_ecommerce_lines','vane_exposures','vane_metro_names','vane_metro_tables'].map(table=>statement(env,`DELETE FROM ${table} WHERE site_id=?`,current.id)),statement(env,late.sql,...late.params),statement(env,'DELETE FROM vane_sites WHERE id=?',current.id),change,auditStatement(env,actor.id,'proposal.approve',id,`site.delete for site ${current.id}`),auditStatement(env,actor.id,'site.delete',current.id,`version ${payload.version}`)]);
   return {id,state:'approved'};
  }
 }
 operations.push(change,auditStatement(env,actor.id,approve?'proposal.approve':'proposal.reject',id,`${p.command} for site ${payload.siteId}`));
 if(approve&&p.command==='site.create')operations.push(auditStatement(env,actor.id,'site.create',payload.siteId,payload.origin));
 if(approve&&p.command==='site.configure')operations.push(auditStatement(env,actor.id,'settings.change',payload.siteId,`version ${payload.version} to ${payload.version+1}`));
 await atomic(env,actor,operations);
 return {id,state:approve?'approved':'rejected',siteId:payload.siteId,command:String(p.command)};
}
