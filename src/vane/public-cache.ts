import { clock } from './clock'
import type { Env, Site } from './core'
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
/** `parts` is every choice that shapes the body besides the site and its settings. */
export async function publicBody(env:Env,site:Site,parts:unknown[],build:()=>Promise<string>):Promise<string> {
 // Audit times are real time. Twice the keeping time, so an entry outlives every body made before it.
 const changed=await env.DB.prepare("SELECT COUNT(*) AS entries,MAX(at) AS last FROM vane_audit WHERE at>? AND subject IN (?,'installation')").bind(Date.now()-2*PUBLIC_CACHE_MS,site.id).first<{entries:number,last:number|null}>();
 const key=JSON.stringify([site.id,site.version,changed?.entries,changed?.last,...parts]);
 // Requests that arrive while the figures are being read wait for them. Each waits on its own timer: a Worker must not
 // await another request's promise. If that read fails or takes too long, the request reads for itself.
 const ahead=working.get(key);
 while(ahead&&working.get(key)===ahead&&Date.now()-ahead.since<WAIT_MS)await new Promise(done=>setTimeout(done,50));
 const ready=fresh(key);if(ready!==null)return ready;
 const mine={since:Date.now()},at=clock();
 for(const [name,other] of working)if(mine.since-other.since>=WAIT_MS)working.delete(name);
 working.set(key,mine);
 try{const body=await build();keep(key,at,body);return body}finally{if(working.get(key)===mine)working.delete(key)}
}
