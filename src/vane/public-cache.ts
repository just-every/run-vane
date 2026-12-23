import { clock } from './clock'
import { insist, VaneError, type Env, type Site } from './core'
// SHARE-001, SHARE-002: a public stats page or shared link reads its site's report at most once a minute for each period.
// The Worker keeps the finished figures in memory, never in a store. Every request still reads the site, the link and its
// password first, so turning a page off, revoking a link, its expiry and its password act at once. The key names
// everything the figures depend on, so nothing kept for one site, link, choice of reports or period answers for another;
// the site's latest audit entries are part of it, so an approved setting, a changed segment, an import or an erasure
// shows at once and only new visits wait. The page itself stays no-store: browsers and proxies keep nothing.
export const PUBLIC_CACHE_MS=60_000
const WAIT_MS=10_000,MAX_CHARACTERS=8_000_000
const kept=new Map<string,{at:number,body:string}>(),working=new Map<string,{since:number}>()
const fresh=(key:string)=>{const found=kept.get(key),now=clock();return found&&now>=found.at&&now-found.at<PUBLIC_CACHE_MS?found.body:null}
function keep(key:string,at:number,body:string) {
 kept.delete(key);kept.set(key,{at,body});
 let characters=0;for(const [name,value] of kept)characters+=name.length+value.body.length;
 // Oldest first, so the memory this takes stays bounded however many periods are asked for.
 for(const [name,value] of kept){if(characters<=MAX_CHARACTERS)break;kept.delete(name);characters-=name.length+value.body.length}
}
// Every other period a reader asks for is a full read of the history, so one page or link reads at most this many of them
// a minute. Its own period never counts and always answers, so nobody can ask a page away from its readers.
export const OTHER_PERIODS=12
const asked=new Map<string,number[]>()
function countOther(page:string) {
 const now=clock(),recent=(at:number)=>now>=at&&now-at<PUBLIC_CACHE_MS
 for(const [name,times] of asked)if(!times.some(recent))asked.delete(name);
 const times=(asked.get(page)??[]).filter(recent)
 insist(times.length<OTHER_PERIODS,'public_periods','Too many different periods were asked for. Try again in a minute.',429)
 asked.set(page,[...times,now])
}
/** A public page's answer to a request it cannot serve, such as a date that does not exist. Anything else is a fault. */
export function publicRefusal(error:unknown):Response {
 if(!(error instanceof VaneError))throw error
 return new Response(error.status===404?'Not found':error.message,{status:error.status,headers:{'content-type':'text/plain; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff',...(error.status===429?{'retry-after':String(PUBLIC_CACHE_MS/1000)}:{})}})
}
/** `page` is the site or link; `parts` is every other choice that shapes the body besides the site and its settings. */
export async function publicBody(env:Env,site:Site,page:string,otherPeriod:boolean,parts:unknown[],build:()=>Promise<string>):Promise<string> {
 // Audit times are real time. Twice the keeping time, so an entry outlives every body made before it.
 const changed=await env.DB.prepare("SELECT COUNT(*) AS entries,MAX(at) AS last FROM vane_audit WHERE at>? AND subject IN (?,'installation')").bind(Date.now()-2*PUBLIC_CACHE_MS,site.id).first<{entries:number,last:number|null}>();
 const key=JSON.stringify([site.id,page,site.version,changed?.entries,changed?.last,...parts]);
 // Requests that arrive while the figures are being read wait for them. Each waits on its own timer: a Worker must not
 // await another request's promise. If that read fails or takes too long, the request reads for itself.
 const ahead=working.get(key);
 while(ahead&&working.get(key)===ahead&&Date.now()-ahead.since<WAIT_MS)await new Promise(done=>setTimeout(done,50));
 const ready=fresh(key);if(ready!==null)return ready;
 if(otherPeriod)countOther(page);
 const mine={since:Date.now()},at=clock();
 for(const [name,other] of working)if(mine.since-other.since>=WAIT_MS)working.delete(name);
 working.set(key,mine);
 try{const body=await build();keep(key,at,body);return body}finally{if(working.get(key)===mine)working.delete(key)}
}
