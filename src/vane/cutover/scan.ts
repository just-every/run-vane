import { allow, inScope, insist, rows, site, uid, type Actor, type Env } from '../core'
import { clock } from '../clock'
import { auditStatement } from '../audit'
import { findings, type Finding } from './findings'
import { robots } from './robots'
import { namedPath, pathAllowed } from '../paths'
export interface ScanPage {url:string;at:number;findings:Finding[];status?:number;native?:import('../instrumentation/page').NativePage}
export interface Scan {id:string;site_id:string;actor_id:string;at:number;page_limit:number;fetched:number;refused:number;state:string;pages:ScanPage[];unread?:UnreadAddress[]}
/** `to` is the other origin the address sends its visitors to. */
export interface UnreadAddress {url:string;why:string;to?:string}
// Why an address was not read, in words a person can act on.
export class Unread extends Error {constructor(message:string,readonly to?:string){super(message)}}
export const reason=(e:unknown)=>e instanceof Unread?e.message:(e as Error)?.name==='TimeoutError'?'did not answer in time':'could not be reached'
// Only the origin of an address and the plain part of its path are ever named.
const web=(raw:string,base?:string)=>{try{const u=new URL(raw,base);return ['http:','https:'].includes(u.protocol)?u:null}catch{return null}}
export const named=(raw:string,base?:string)=>{const u=web(raw,base);return u?(u.origin+namedPath(u.pathname)).slice(0,200):'an unreadable address'}
export async function scans(env:Env,actor:Actor,siteId:string):Promise<Scan[]> {
 allow(actor,'viewer');inScope(actor,siteId);
 return (await rows<any>(env,'SELECT * FROM vane_cutover_scans WHERE site_id=? ORDER BY at DESC,id LIMIT 20',siteId)).map(({findings_json,...scan})=>({...scan,pages:JSON.parse(findings_json)}));
}
// One pass, so what an escaped ampersand stands before is never decoded a second time.
const entities={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"};
const locations=(xml:string)=>[...xml.matchAll(/<loc\b[^>]*>\s*(?:<!\[CDATA\[([\s\S]*?)\]\]>|([^<]*))\s*<\/loc>/gi)].map(m=>(m[1]??m[2]??'').trim().replace(/&(amp|lt|gt|quot|apos);/g,(_,name:keyof typeof entities)=>entities[name]));
export async function body(response:Response) {
 const reader=response.body?.getReader();if(!reader)return '';const parts:Uint8Array[]=[];let size=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>2_000_000)throw new Unread('is larger than this check reads');parts.push(value)}}finally{await reader.cancel()}
 const bytes=new Uint8Array(size);let offset=0;for(const part of parts){bytes.set(part,offset);offset+=part.length}return new TextDecoder().decode(bytes);
}
export async function scan(env:Env,actor:Actor,input:{siteId:string,pageLimit:unknown,pages?:string[]},inspect?:(html:string)=>Promise<import('../instrumentation/page').NativePage>,transient=false,beforeFetch?:()=>Promise<void>):Promise<Scan> {
 allow(actor,'admin');inScope(actor,input.siteId);const current=await site(env,input.siteId),limit=Number(input.pageLimit);
 insist(Number.isInteger(limit)&&limit>=1&&limit<=500,'scan_limit','Choose a page limit from 1 to 500.');
 const result:Scan={id:uid(),site_id:current.id,actor_id:actor.id,at:clock(),page_limit:limit,fetched:0,refused:0,state:'running',pages:[],...(inspect?{unread:[]}:{})};
 // The home page matters most and is often asked last, so its reason comes first and is never cut off by the bound.
 const refuse=(url:string,cause:unknown,first=false)=>{
  const to=cause instanceof Unread?cause.to:undefined,entry={url:named(url),why:typeof cause==='string'?cause:reason(cause),...(to?{to}:{})};
  result.refused++;if(first)result.unread?.unshift(entry);else if(result.unread&&result.unread.length<5)result.unread.push(entry)};
 if(!transient)await env.DB.prepare("INSERT INTO vane_cutover_scans(id,site_id,actor_id,at,page_limit,fetched,refused,state,findings_json) VALUES(?,?,?,?,?,0,0,'running','[]')").bind(result.id,current.id,actor.id,result.at,limit).run();
 const origin=new URL(current.origin).origin,valid=(raw:string,base=origin)=>{try{const u=new URL(raw,base);return u.origin===origin&&!u.username&&!u.password&&['http:','https:'].includes(u.protocol)?u:null}catch{return null}};
 let policy=robots('');
 let denied: {cause:unknown}|undefined
 const load=async(url:URL,check=true):Promise<Response>=>{
  if(check&&!policy.allows(url))throw new Unread('is closed to crawlers by robots.txt');
  // Network failures can yield partial coverage. An authority refusal
  // ends the entire scan, even inside a best-effort page loop.
  if(denied)throw denied.cause
  try{await beforeFetch?.()}catch(cause){denied={cause};throw cause}
  // No browser cookies, authorization, body or redirect credentials are forwarded.
  const r=await fetch(url.href,{redirect:'manual',credentials:'omit',headers:{accept:'text/html, application/xml, text/plain','user-agent':'Vane'},signal:AbortSignal.timeout(10000)});
  if(r.status>=300&&r.status<400){await r.body?.cancel();const next=r.headers.get('location')??'',other=web(next,url.href)?.origin;throw new Unread(`redirects to ${named(next,url.href)}, which this check does not follow`,other===origin?undefined:other)}
  return r;
 };
 try {
  const robotsResponse=await load(new URL('/robots.txt',origin),false);
  if(robotsResponse.status!==404&&!robotsResponse.ok)throw new Unread(`answered HTTP ${robotsResponse.status}`);
  policy=robots(robotsResponse.status===404?'':await body(robotsResponse));
  const queue=policy.sitemaps.length?[...policy.sitemaps]:[origin+'/sitemap.xml'],seenMaps=new Set<string>(),seenPages=new Set<string>();
  const script=`<script defer src="${new URL('/vane.js',env.AUTH_ORIGIN).href}" data-site="${current.id}"></script>`;
  const home=new URL('/',origin);
  const visit=async(url:URL)=>{
   const first=url.href===home.href;
   if(result.fetched>=limit||!policy.allows(url)){refuse(url.href,result.fetched>=limit?`is over the limit of ${limit} pages`:'is closed to crawlers by robots.txt',first);return}
   result.fetched++;
   try{const r=await load(url);if(!r.ok){await r.body?.cancel();refuse(url.href,`answered HTTP ${r.status}`,first);if(inspect)result.pages.push({url:url.href,at:clock(),status:r.status,findings:[]});return}const html=await body(r);result.pages.push({url:url.href,at:clock(),findings:transient?[]:findings(html,script,current.config.currency??'USD'),...(inspect?{native:await inspect(html)}:{})})}catch(e){refuse(url.href,e,first)}
  };
  // Pages Vane has counted come first: a sitemap often leaves out the campaign pages that paid traffic lands on.
  // One that asks for a sign-in is no fault, so it stays unverified unless the sitemap lists it too. No page is asked twice.
  const signIn=new Map<string,ScanPage>();
  for(const path of input.pages??[]) {
   const url=valid(path);if(!url||seenPages.has(url.href))continue;seenPages.add(url.href);await visit(url);
   const last=result.pages.at(-1);if(last?.url===url.href&&(last.status===401||last.status===403))signIn.set(url.href,result.pages.pop()!);
  }
  for(let index=0;index<queue.length&&seenMaps.size<30;index++) {
   const map=valid(queue[index]!);if(!map){refuse(queue[index]!,`is outside ${origin}`);continue}if(seenMaps.has(map.href))continue;seenMaps.add(map.href);
   let xml:string;try{const r=await load(map);if(!r.ok)throw new Unread(`answered HTTP ${r.status}`);xml=await body(r)}catch(e){refuse(map.href,e);continue}
   if(/<sitemapindex\b/i.test(xml)){queue.push(...locations(xml));continue}
   if(!/<urlset\b/i.test(xml)){refuse(map.href,'is not a sitemap');continue}
   for(const raw of locations(xml)) {
    const url=valid(raw,map.href);if(!url){refuse(raw,`is outside ${origin}`);continue}url.hash='';const listed=signIn.get(url.href);if(listed){signIn.delete(url.href);result.pages.push(listed)}if(seenPages.has(url.href))continue;seenPages.add(url.href);
    await visit(url);
   }
  }
  // A new site often has no sitemap and no counted page yet, which is when its tag is first looked for. Its home page is
  // read last, so it never displaces another. It is a guess: a failure is no fault on the site, only an unread address.
  if(inspect&&!seenPages.has(home.href)&&result.fetched<limit&&pathAllowed(current.config,'/')) {
   await visit(home);if(result.pages.at(-1)?.url===home.href&&result.pages.at(-1)!.status)result.pages.pop();
  }
  result.state='complete';
 } catch(e) {refuse(origin+'/robots.txt',e);result.state='failed'}
 if(denied)throw denied.cause
 if(!transient)await env.DB.batch([env.DB.prepare('UPDATE vane_cutover_scans SET fetched=?,refused=?,state=?,findings_json=? WHERE id=?').bind(result.fetched,result.refused,result.state,JSON.stringify(result.pages),result.id),auditStatement(env,actor.id,'install.scan',current.id,`${result.id}: ${result.fetched} pages fetched, ${result.refused} refused`)]);
 return result;
}
