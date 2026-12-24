import { inScope, role, rows, site, type Actor, type Env } from './core'
import { pathAllowed, storedPath } from './paths'
import { passesConsent } from './consent'
// Verify installation (INSTALL-001): load a page of the site server-side, find this
// installation's script and name the exact cause of any failure, then wait up to
// 60 seconds for a first event from that page. The check reads the page's HTML and runs no script, so it can neither
// agree in a consent banner nor see a tag that another script adds. It says so instead of calling such a tag missing.
export interface InstallCheck { state:'verified'|'failed'; cause:string; message:string }
const fail=(cause:string,message:string):InstallCheck=>({state:'failed',cause,message})

async function load(start:URL,origins:string[]) {
 let page=start;
 for(let hop=0;hop<=5;hop++) {
  if(!/^https?:$/.test(page.protocol)||page.username||page.password)throw new Error('Invalid redirect URL.');
  if(!origins.includes(page.origin))return {page};
  const response=await fetch(page,{redirect:'manual',credentials:'omit',headers:{accept:'text/html','user-agent':'Vane installation check'},signal:AbortSignal.timeout(15000)});
  const next=response.headers.get('location');
  if(response.status>=300&&response.status<400&&next){page=new URL(next,page);continue}
  return {page,response};
 }
 throw new Error('Too many redirects.');
}

// Consent tools keep a script from running by its type, and some move its address to another attribute.
const HELD_SOURCES=['data-src','data-cookieblock-src','data-cmp-src','data-suppressedsrc'];
const sourceOf=(tag:string)=>attribute(tag,'src')??HELD_SOURCES.map(name=>attribute(tag,name)).find(value=>value!==undefined);
const waitsForConsent=(tag:string)=>attribute(tag,'src')===undefined||!/^(?:|module|(?:text|application)\/(?:x-)?(?:java|ecma)script)$/i.test((attribute(tag,'type')??'').trim());
const LOOK='Open the page yourself in a private window, agree in the banner, and look for your visit under Real-time.';
const attribute=(tag:string,name:string)=>tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`,'i'))?.slice(1).find(value=>value!==undefined);

// The effective source list for a fetch directive, from headers and meta tags; every policy must allow.
function policies(response:Response,html:string) {
 const header=response.headers.get('content-security-policy');
 const meta=[...html.matchAll(/<meta\b[^>]*>/gi)].map(m=>m[0]).filter(tag=>attribute(tag,'http-equiv')?.toLowerCase()==='content-security-policy').map(tag=>attribute(tag,'content')??'');
 return [...(header?header.split(','):[]),...meta].map(policy=>new Map(policy.split(';').map(part=>part.trim().split(/\s+/)).filter(([name])=>name).map(([name,...sources])=>[name!.toLowerCase(),sources.map(source=>source.toLowerCase())])));
}
function allows(policy:Map<string,string[]>,directives:string[],target:URL,page:URL) {
 const sources=directives.map(name=>policy.get(name)).find(Boolean);
 if(!sources)return true;
 return sources.some(source=>source==='*'||source===`${target.protocol}`||source===target.origin||source===target.host||source==="'self'"&&target.origin===page.origin);
}

export async function verifyInstallation(env:Env,actor:Actor,siteId:string,pagePath:unknown='/',waitMs=60000):Promise<InstallCheck> {
 role(actor,['owner','admin']);
 inScope(actor,siteId);
 const requested=typeof pagePath==='string'?pagePath.trim()||'/':null;
 if(!requested||requested.length>500||!/^\/(?!\/)[^\\?#\s]*$/.test(requested)||/[\x00-\x1f\x7f]/.test(requested))return fail('invalid_path','Enter a page path starting with one slash, such as / or /repository/.');
 const value=await site(env,siteId),installation=new URL(env.AUTH_ORIGIN).origin;
 const start=new URL(requested,value.origin),origins=[value.origin,...(value.config.origins??[])];
 let loaded;
 try { loaded=await load(start,origins) } catch { return fail('unreachable',`The page ${start.href} could not be loaded.`) }
 const {page,response}=loaded;
 if(!response)return fail('origin_mismatch',`The page moved to ${page.origin}, but this site is registered for ${value.origin}. Events from ${page.origin} are refused; register that origin instead.`);
 if(!response.ok)return fail('unreachable',`The page ${page.href} answered ${response.status}.`);
 const html=await response.text();
 const connections=await rows<{hostname:string;public_prefix:string}>(env,'SELECT hostname,public_prefix FROM vane_proxy_connections WHERE site_id=? AND site_origin=? AND revoked_at IS NULL',value.id,page.origin);
 const scripts=[...html.matchAll(/<script\b[^>]*>/gi)].map(m=>m[0]).flatMap(tag=>{
  const src=sourceOf(tag);if(!src)return[];
  try {
   const url=new URL(src,page),direct=url.origin===installation&&url.pathname==='/vane.js';
   const proxy=connections.find(connection=>url.hostname===connection.hostname&&url.pathname===connection.public_prefix+'/script.js'&&/^https?:$/.test(url.protocol));
   return direct||proxy?[{tag,url,proxy}]:[];
  }catch{return[]}
 });
 if(!scripts.length) {
  // A tag manager or a consent banner can add the tag in the browser. Then only a counted page load shows that it runs.
  const last=(await rows<{day:string|null}>(env,"SELECT MAX(day) AS day FROM vane_events WHERE site_id=? AND path=? AND kind='pageview' AND import_job IS NULL AND (hostname IS NULL OR hostname=?)",value.id,storedPath(value.config,page.pathname),page.hostname))[0]?.day;
  return fail('script_missing',`No script from ${installation}/vane.js was found on ${page.href}. The check reads the HTML only. If you put it there, copy the snippet again from these settings. If a tag manager or a consent banner adds it, this check cannot see it. ${LOOK} ${last?`Vane last counted a visit to this page on ${last}.`:'Vane has not counted a visit to this page yet.'}`);
 }
 const ids=scripts.map(script=>attribute(script.tag,'data-site')??'');
 if(!ids.includes(value.id))return fail('wrong_site_id',`The script on ${page.href} names site ID ${ids.map(id=>`"${id}"`).join(', ')}, not ${value.id}. Copy the snippet again from these settings.`);
 const matching=scripts.filter(script=>attribute(script.tag,'data-site')===value.id);
 const selected=matching.find(script=>!script.proxy||attribute(script.tag,'data-api')===script.proxy.public_prefix);
 if(!selected)return fail('proxy_api_mismatch',`The proxy script on ${page.href} must set data-api to its registered public path prefix. Copy the snippet again from these settings.`);
 const collection=selected.url.origin;
 for(const policy of policies(response,html)) {
  if(!allows(policy,['script-src-elem','script-src','default-src'],selected.url,page))return fail('csp_blocked',`The page's Content Security Policy does not allow scripts from ${collection}. Add it to script-src.`);
  if(!allows(policy,['connect-src','default-src'],new URL(collection),page))return fail('csp_blocked',`The page's Content Security Policy does not allow connections to ${collection}. Add it to connect-src.`);
 }
 const path=storedPath(value.config,page.pathname);
 if(!pathAllowed(value.config,path))return fail('path_excluded',`The ${page.pathname==='/'?'homepage':'page'} path ${page.pathname} is left out by this site's include or exclude paths, so its page loads are not collected.`);
 const held=waitsForConsent(selected.tag);
 // A page load that arrived with consent shows that a banner of its own passes the choice on.
 const agreed=async()=>(await rows(env,"SELECT 1 FROM vane_events WHERE site_id=? AND path=? AND kind='pageview' AND import_job IS NULL AND consent='granted' LIMIT 1",value.id,path)).length>0;
 if(value.config.consent==='required'&&!value.config.consentAdapter&&!passesConsent(html)&&!await agreed())return fail('consent_missing',`This site requires consent, but ${page.href} never sets window.vaneConsent in its HTML. Without it no page load is sent. A banner in a script of its own does not show in the HTML. ${LOOK} If nothing arrives, have the banner set window.vaneConsent, or choose your consent manager in these settings.`);
 // Only a live pageview can prove collection. A pre-hostname pageview is
 // usable when the site has just one origin to which it can be attributed.
 const arrived=()=>env.DB.prepare(`SELECT 1 FROM vane_events
  WHERE site_id=? AND path=? AND kind='pageview' AND import_job IS NULL
  AND (hostname=? OR (hostname IS NULL AND ?)) LIMIT 1`).bind(value.id,path,page.hostname,origins.length===1).first();
 for(const until=Date.now()+waitMs;;await new Promise(done=>setTimeout(done,1000))) {
  if(await arrived())return {state:'verified',cause:'verified',message:`Installation verified: the script is on ${page.href} and its first event has arrived.`};
  if(Date.now()>=until&&held)return fail('consent_waits',`The script is on ${page.href}, and the page holds it back until a visitor agrees in the consent banner. This check cannot agree for a visitor, so it cannot tell whether the script runs then. ${LOOK} Visitors who do not agree are not counted.`);
  if(Date.now()>=until)return fail('blocker_suspected',`The script is installed correctly on ${page.href}, but no event arrived within ${Math.round(waitMs/1000)} seconds of the check. Open the page in a browser without a content blocker, Do Not Track or Global Privacy Control, then verify again.`);
 }
}
