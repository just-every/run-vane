import { insist, rows, site, siteOrigin, VaneError, type Env } from './core'
import { consentAccepted } from './consent'
import { clock } from './clock'
import { localDay } from './visitors'
import { excludedTraffic } from './traffic'
import { goalMatches } from './goals'
import { redactPath, REFERRER_HOST } from './paths'
import { filtered, type HostFilter } from './hosts'
import { upTo } from './periods'
// CONV-003: automatic events, each turned on per site. Outbound links record the destination without its
// query, downloads the file URL for common document and media extensions, 404 pages (marked by the site
// with <meta name="vane-404">) the missing path and referring hostname, and form submissions the form's ID or action path, never
// field values. A path a page load would not store as it is (an email address, a long number, a token, a UUID) or that
// the owner excluded is stored as (redacted).
export const AUTO_EVENTS=['outbound','download','404','form'] as const
export const DOWNLOAD=/\.(pdf|docx?|xlsx?|pptx?|csv|txt|rtf|odt|ods|zip|gz|dmg|exe|msi|apk|epub|mp3|wav|mp4|mov|avi|mkv)$/i
const redact=(path:string,excluded:string[])=>/@|\d{6,}/.test(path)||redactPath(path)!==path||excluded.some(rule=>goalMatches(rule,path))?'(redacted)':path
const web=(value:string)=>{let url:URL;try{url=new URL(value)}catch{throw new VaneError('prop','Send an absolute web address.')}insist(['http:','https:'].includes(url.protocol)&&!url.username&&!url.password&&!url.search&&!url.hash&&value.length<=300,'prop','Send the address without its query, fragment or credentials.');return url}
function detail(kind:string,prop:string,origins:string[],excluded:string[],compatibility=false):string {
 if(kind==='outbound'){const url=web(prop);insist(!origins.includes(url.origin),'prop','An outbound link leaves the site.');return url.origin+url.pathname}
 if(kind==='download'){const url=web(prop);insist(DOWNLOAD.test(url.pathname)||compatibility&&/\.[a-z0-9]{1,20}$/i.test(url.pathname),'prop','A download is a document or media file.');return url.origin+url.pathname}
 if(kind==='form'&&/^[A-Za-z][\w-]{0,63}$/.test(prop))return prop;
 insist(/^\/[^?#\s]{0,199}$/.test(prop),'prop','Send a path without its query.');
 return redact(prop,excluded);
}
export async function autoEventResponse(request:Request,env:Env):Promise<Response|null> {
 if(new URL(request.url).pathname!=='/api/vane/event')return null;
 let cors:Record<string,string>={'vary':'Origin','cache-control':'no-store'};
 if(request.method==='OPTIONS')return new Response(null,{status:204,headers:{...cors,'access-control-allow-origin':request.headers.get('origin')??'null','access-control-allow-methods':'POST','access-control-allow-headers':'content-type','access-control-max-age':'600'}});
 try {
  insist(request.method==='POST','method','POST required.',405);
  const text=await request.text();insist(text.length<=2048,'body','Event too large.',413);
  const payload=JSON.parse(text),value=await site(env,String(payload?.siteId));
  const origin=siteOrigin(value,request);cors={...cors,'access-control-allow-origin':origin};
  insist(Object.keys(payload).every(key=>['id','siteId','kind','prop','consent','referrerHost'].includes(key))&&/^[a-f0-9-]{36}$/.test(payload.id)&&typeof payload.prop==='string','fields','Only the declared automatic-event fields are accepted.');
  insist(AUTO_EVENTS.includes(payload.kind)&&((value.config.autoEvents??[]).includes(payload.kind)||value.config.incumbentCompatibility===true&&payload.kind!=='404'),'kind','This automatic event is not turned on for the site.',403);
  let referrerHost:string|null=null;
  if(payload.referrerHost!==undefined) {
   insist(payload.kind==='404'&&typeof payload.referrerHost==='string'&&payload.referrerHost.trim()===payload.referrerHost&&REFERRER_HOST.test(payload.referrerHost),'referrer','Only 404 events accept a referring hostname.');
   referrerHost=payload.referrerHost.toLowerCase();
  }
  insist(consentAccepted(value.config,request,payload.consent),'consent','Consent is required for collection.',403);
  // COLLECT-003: excluded traffic is refused here too; its page load was already counted by reason.
  const excluded=excludedTraffic(request,value.config,referrerHost);insist(!excluded,'excluded',`This traffic is excluded from collection (${excluded}).`,403);
  const now=clock();
  await env.DB.prepare('INSERT OR IGNORE INTO vane_auto_events(id,site_id,day,kind,prop,at,hostname,referrer_host) VALUES(?,?,?,?,?,?,?,?)').bind(value.id+':'+payload.id,value.id,localDay(now,value.config.timeZone??'UTC'),payload.kind,detail(payload.kind,payload.prop,[value.origin,...(value.config.origins??[])],value.config.excludePaths??[],value.config.incumbentCompatibility===true),now,new URL(origin).hostname.toLowerCase(),referrerHost).run();
  return Response.json({accepted:true},{status:202,headers:cors});
 } catch(error) { const e=error instanceof VaneError?error:new VaneError('invalid_event','Event could not be accepted.'); return Response.json({error:e.code,message:e.message},{status:e.status,headers:cors}); }
}

type AutomaticEventCount = {kind:string;label:string;referrerHost:string|null;count:number;total:number}
export type AutomaticEventRow = {kind:string;label:string;count:number;previous:number}
export type MissingPathReferrer = {path:string;hostname:string|null;count:number;previous:number}

export async function automaticEventCounts(env:Env,scope:string,from:string,to:string,host:HostFilter|null,hasVisitFilters:boolean,cut?:{day:string;at:number}):Promise<AutomaticEventCount[]> {
 if(hasVisitFilters)return [];
 const events=filtered('vane_auto_events',host);
 return rows<AutomaticEventCount>(env,`SELECT kind,prop AS label,CASE WHEN kind='404' THEN referrer_host END AS referrerHost,
  COUNT(*) AS count,SUM(COUNT(*)) OVER (PARTITION BY kind,prop) AS total
  FROM ${cut?upTo(events,cut.day,cut.at):events}
  WHERE site_id IN (SELECT value FROM json_each(?)) AND day>=? AND day<?
  GROUP BY kind,prop,referrerHost ORDER BY kind,total DESC,prop,count DESC,referrerHost`,scope,from,to);
}

export function automaticEventReport(current:AutomaticEventCount[],before:AutomaticEventCount[]) {
 const totalKey=(row:AutomaticEventCount)=>JSON.stringify([row.kind,row.label]);
 const referrerKey=(row:AutomaticEventCount)=>JSON.stringify([row.label,row.referrerHost]);
 const previousTotals=new Map(before.map(row=>[totalKey(row),row.total]));
 const previousReferrers=new Map(before.filter(row=>row.kind==='404').map(row=>[referrerKey(row),row.count]));
 const events=new Map<string,AutomaticEventRow>();
 const missingPathReferrers:MissingPathReferrer[]=[];
 for(const row of current) {
  const {kind,label,referrerHost,count,total}=row,key=totalKey(row);
  if(!events.has(key))events.set(key,{kind,label,count:total,previous:previousTotals.get(key)??0});
  if(kind==='404')missingPathReferrers.push({path:label,hostname:referrerHost,count,previous:previousReferrers.get(referrerKey(row))??0});
 }
 return {automaticEvents:[...events.values()],missingPathReferrers};
}
