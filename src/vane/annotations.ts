import { alertName } from './traffic-alerts'
import { allow, atomic, day as utcDay, inScope, insist, rows, site, statement, uid, type Actor, type Config, type Env } from './core'
import { auditStatement } from './audit'
import { clock } from './clock'
import { definitionAnnotations, type Annotation } from './definitions'
import { localDay } from './visitors'
import { keptTag, visitSource } from './paths'
// DASH-009: the dated annotations of a set of sites over local dates [from, to): team members' notes,
// launch posts and integration events in vane_annotations, approved settings changes and completed imports and undos from the
// audit trail, and visit-definition versions (METRIC-004). Every kind marks every chart of its site except a
// definition version, which marks only the charts of visits, bounce rate and visit duration.
export const ANNOTATION_KINDS={note:'Note',launch:'Launch post',settings:'Settings change',definition:'Definition change',import:'Import',deploy:'Deploy',release:'Release',incident:'Uptime incident','error-spike':'Spool error spike',campaign:'Mango campaign send',maintenance:'Uptime maintenance','alert-held':'Held alert','agent-change':'Agent change'} as const
export type AnnotationKind=keyof typeof ANNOTATION_KINDS
type LaunchMatch=NonNullable<Annotation['launch']>

function launchPostUrl(value:unknown):string|null {
 if(typeof value!=='string'||value.length>500)return null
 let url:URL
 try{url=new URL(value)}catch{return null}
 if(url.protocol!=='https:'||url.username||url.password)return null
 // Hacker News identifies a public post by query parameter; discard every other query value.
 if(url.hostname==='news.ycombinator.com'&&url.pathname==='/item'){
  const item=url.searchParams.get('id')
  return item&&/^\d{1,12}$/.test(item)?url.origin+url.pathname+'?id='+item:null
 }
 return url.origin+url.pathname
}

export async function annotationsFor(env:Env,sites:{id:string,name:string,config:Config}[],from:string,to:string,named:boolean):Promise<Annotation[]> {
 const ids=JSON.stringify(sites.map(s=>s.id)),by=new Map(sites.map(s=>[s.id,s])),label=(id:string)=>named?{site:by.get(id)!.name}:{}
 const [stored,audited]=await Promise.all([
  rows<{id:string,site_id:string,day:string,kind:AnnotationKind,text:string,url:string|null,author:string|null,launch_dimension:LaunchMatch['dimension']|null,launch_value:string|null}>(env,'SELECT id,site_id,day,kind,text,url,author,launch_dimension,launch_value FROM vane_annotations WHERE site_id IN (SELECT value FROM json_each(?)) AND day>=? AND day<? ORDER BY day,at',ids,from,to),
  rows<{at:number,action:string,subject:string,detail:string}>(env,"SELECT at,action,subject,detail FROM vane_audit WHERE action IN ('settings.change','import.apply','import.undo') AND subject IN (SELECT value FROM json_each(?)) ORDER BY at",ids),
 ])
 // ALERT-001: an alert held by scheduled maintenance, a US federal holiday or a closed day shows on the chart with its reason.
 const held=(await rows<{site_id:string,metric:string,condition:string,direction:string,threshold:number,seen_at:number,outcome:string,currency:string|null}>(env,"SELECT site_id,metric,condition,direction,threshold,seen_at,outcome,currency FROM vane_alert_log WHERE site_id IN (SELECT value FROM json_each(?)) AND (outcome LIKE 'held: scheduled maintenance%' OR outcome LIKE 'held: %US federal holiday%' OR outcome LIKE 'held: %closed day%') ORDER BY seen_at",ids))
  .map(r=>({day:localDay(r.seen_at,by.get(r.site_id)!.config.timeZone??'UTC'),kind:'alert-held' as AnnotationKind,text:`${alertName(r,r.currency!)} ${r.outcome.split(';')[0]}.`,...label(r.site_id)})).filter(a=>a.day>=from&&a.day<to)
 const dated=audited.filter(r=>r.action==='settings.change'||r.detail.endsWith(', complete')).map(r=>({...r,day:localDay(r.at,by.get(r.subject)!.config.timeZone??'UTC')})).filter(r=>r.day>=from&&r.day<to)
 // Moving in takes a dozen files or more. A day's imports are one line, and History lists each.
 const files=new Map<string,number>(),sameDay=(r:{subject:string,action:string,day:string})=>JSON.stringify([r.subject,r.action,r.day])
 for(const r of dated)files.set(sameDay(r),(files.get(sameDay(r))??0)+1)
 const fromAudit=dated.filter((r,i)=>r.action==='settings.change'||dated.findIndex(o=>sameDay(o)===sameDay(r))===i).map(r=>{
  const n=files.get(sameDay(r))!,which=n>1?`${n} files`:r.detail.replace(/, complete$/,'')
  return {day:r.day,kind:(r.action==='settings.change'?'settings':'import') as AnnotationKind,text:r.action==='settings.change'?`Settings approved (${r.detail}).`:r.action==='import.apply'?`History imported (${which}).`:`Imported history removed (${which}).`,...label(r.subject)}
 })
 const notes=stored.map(r=>{
  // A restored archive can hold any text here: only a web address becomes a link.
  const url=r.kind==='launch'?launchPostUrl(r.url):/^https?:\/\//i.test(r.url??'')?r.url:null
  const launch=r.kind==='launch'&&r.launch_dimension&&r.launch_value?{dimension:r.launch_dimension,value:r.launch_value}:null
  return {day:r.day,kind:r.kind,text:r.text,id:r.id,...(url?{url}:{}),...(r.author?{author:r.author}:{}),...(launch?{launch}:{}),...label(r.site_id)}
 })
 return [...notes,...fromAudit,...held,...definitionAnnotations(sites,from,to,named)].sort((a,b)=>a.day.localeCompare(b.day))
}

// A plain-text line: no control characters or markup, at most `max` characters.
export function plainText(value:unknown,max:number,code:string,message:string):string {
 const text=String(value??'').trim();
 insist(text.length>0&&text.length<=max&&!/[\u0000-\u001f\u007f<>]/.test(text),code,message);
 return text;
}
export const localDate=(value:unknown)=>{const d=String(value??'');insist(/^\d{4}-\d{2}-\d{2}$/.test(d)&&utcDay(Date.parse(d))===d,'day','Choose a valid date.');return d}
export function noteInsert(env:Env,id:string,siteId:string,day:string,text:string,author:string,at:number) {
 return statement(env,"INSERT INTO vane_annotations(id,site_id,day,kind,text,url,author,at) VALUES(?,?,?,'note',?,NULL,?,?)",id,siteId,day,text,author,at)
}
// A note: any signed-in owner, administrator or member adds one (ct 06:25Z; TEAM-001 viewers too, ct 11:47Z); its author or the owner deletes it.
export async function addNote(env:Env,actor:Actor,input:any) {
 allow(actor,'viewer');
 const value=await site(env,String(input.siteId)),day=localDate(input.day),text=plainText(input.text,280,'note','Write a note of up to 280 characters, as plain text.'),id=uid();
 await env.DB.batch([noteInsert(env,id,value.id,day,text,actor.id,clock()),auditStatement(env,actor.id,'annotation.add',value.id,`note ${id} on ${day}`)]);
 return value.id;
}
export async function addLaunch(env:Env,actor:Actor,input:any) {
 allow(actor,'owner')
 const siteId=String(input.siteId??'')
 inScope(actor,siteId)
 const value=await site(env,siteId),day=localDate(input.day)
 const text=plainText(input.text,280,'launch','Write a launch post title of up to 280 characters, as plain text.')
 const url=launchPostUrl(input.url)
 insist(url,'url','Enter a public HTTPS link to the launch post, without credentials.')
 const dimension=input.dimension
 insist(dimension==='source'||dimension==='campaign','launch','Match traffic by source or UTM campaign.')
 const match=plainText(input.match,dimension==='source'?253:100,'launch','Enter the exact source or UTM campaign value. Campaign values can have up to 100 characters.')
 const referrer=dimension==='source'&&visitSource(null,null,match,[])===match
 insist((referrer||keptTag(match)===match)&&match!==(dimension==='source'?'direct':'none'),'launch','Use a named source or campaign value collected by Vane.')
 const id=uid()
 await atomic(env,actor,[
  statement(env,'INSERT INTO vane_guard(value) SELECT EXISTS(SELECT 1 FROM vane_sites WHERE id=?)',value.id),
  statement(env,"INSERT INTO vane_annotations(id,site_id,day,kind,text,url,author,at,launch_dimension,launch_value) VALUES(?,?,?,'launch',?,?,?,?,?,?)",id,value.id,day,text,url,actor.id,clock(),dimension,match),
  auditStatement(env,actor.id,'annotation.launch.add',value.id,`launch ${id} on ${day}`),
 ])
 return value.id
}
export async function deleteNote(env:Env,actor:Actor,id:string) {
 const note=(await rows<{site_id:string,author:string,day:string}>(env,"SELECT site_id,author,day FROM vane_annotations WHERE id=? AND kind='note'",id))[0];
 insist(note,'note','This note no longer exists.',404);inScope(actor,note.site_id);insist(note.author===actor.id||actor.role==='owner','forbidden','Only the note’s author or the owner deletes it.',403);
 await env.DB.batch([statement(env,'DELETE FROM vane_annotations WHERE id=?',id),auditStatement(env,actor.id,'annotation.delete',note.site_id,`note ${id} on ${note.day}`)]);
 return note.site_id;
}
export async function deleteLaunch(env:Env,actor:Actor,siteId:string,id:string) {
 allow(actor,'owner')
 inScope(actor,siteId)
 const [launch]=await rows<{day:string}>(env,"SELECT day FROM vane_annotations WHERE id=? AND site_id=? AND kind='launch'",id,siteId)
 insist(launch,'launch','This launch post no longer exists on this site.',404)
 await atomic(env,actor,[
  statement(env,"INSERT INTO vane_guard(value) SELECT EXISTS(SELECT 1 FROM vane_annotations WHERE id=? AND site_id=? AND kind='launch')",id,siteId),
  statement(env,"DELETE FROM vane_annotations WHERE id=? AND site_id=? AND kind='launch'",id,siteId),
  auditStatement(env,actor.id,'annotation.launch.delete',siteId,`launch ${id} on ${launch.day}`),
 ])
 return siteId
}
