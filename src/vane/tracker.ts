import { heatTracker } from './heat/tracker'
import { REFERRER_HOST } from './paths'
import { consentedStorage, consentedTracker, consentedUpdates, trackerQueue } from './tracker-consented'
import { pageFields } from './tracker-page'
import { incumbentCompatibility } from './tracker-compat'
import { incumbentOptions } from './tracker-compat-options'
// The script normalizes in the visitor's browser BEFORE transmitting. No cookie,
// storage or visitor/session identifier is used in default mode. The optional consented mode sends its declared random first-party identifier only after explicit consent; it is never persisted raw on the server. COLLECT-002: it sends the path, the
// referring hostname, the five UTM fields, the ref or source parameter, the site's kept query parameters and,
// for gclid, fbclid or msclkid, only a paid-click flag; the server redacts the path before storage.
// DASH-004: a referrer from another host is sent as its origin and path, without query or fragment. Under Do Not
// Track or Global Privacy Control it sends nothing, unless the snippet carries
// data-count-signals: then one field-free count for the site. The only storage it
// writes in default mode is the owner's own-browser exclusion: opening a page with
// #vane-ignore=on stores vane_ignore=true (no identifier); #vane-ignore=off removes it. COLLECT-003: while the flag
// is set each page load sends only one empty count for the site, so the owner's own browser is counted, not collected.
// METRIC-003: once the page has been visible for 10 seconds in all, it sends a field-free
// engagement ping (the site and page-load IDs only), and another each time the page is then hidden.
// METRIC-006: each ping carries the deepest scroll reached on the page as a whole percentage.
// PERF-001: when the page is hidden it reports the page load's LCP, INP (the longest interaction, or the 98th
// percentile once there are 50), CLS (the largest session window of shifts without recent input) and load time.
// DASH-006: the page load carries the viewport width; the server derives a screen-size class from it.
// DASH-012: only when the owner names a site-search parameter does it send that parameter's term.
// COVERAGE-001: with the owner's declined-consent counter on, a page load without consent sends one empty count.
// PRIVACY-003: where this visitor's region requires consent (the configuration door says), consent is read once as the
// page loads, first from window.vaneConsent (true or false), then from the last Google Consent Mode v2 analytics_storage
// default or update in dataLayer, then from the site's one consent manager through its public JavaScript API
// (OneTrust group C0002, Cookiebot statistics, Termly analytics, Osano ANALYTICS, Iubenda purpose 4, CookieYes
// analytics); no answer means no consent. Consent updates through vane('consent', boolean), vane:consent or a supported manager's event revoke linkage immediately; every later send rechecks consent.
// CONV-003: the automatic events the site turned on: outbound and download clicks, a page marked
// <meta name="vane-404"> (missing path and referring hostname), and form submissions (the form's ID or action path, never field values).
// INSTALL-007: a pageview on the document load and on every History API navigation (pushState and back/forward),
// and with data-hash on the snippet on every hash route change, where #/about (or #!/about) on /app/ is recorded as
// /app/about and a fragment that is not a route is not a navigation. With data-manual the site sends pageviews itself
// with vane('pageview') or vane('pageview', {url}), a path or address on the site; calls made before the script loads
// wait in vane.q. A manual view's optional onAccepted() runs only for its own, still-current admission.
// A navigation to the path just recorded is not counted again. Only the document's first pageview
// carries the referrer; each pageview has its own ID, engagement pings and scroll depth, and page timings belong to
// the document's first pageview.
// CONV-009: the site's no-code events from its configuration: click (on or inside a matching element), submit (of a
// matching form), visible (a matching element present at the pageview first half visible, once per element per
// pageview) and pageview (a recorded pageview whose path matches the pattern) send the named custom event.
// CONV-002: vane('Signup', {props}) and a click on (or submit of) an element with the class vane-event-name=Signup
// (property classes vane-event-plan=pro, + for a space) send a custom event on the current page load; pageviews carry
// props from vane('pageview', {props}) or, when automatic, from data-prop-<name> attributes on the snippet.
// CONV-007: vane('Purchase', {items: [{sku, name, category, quantity, price}], currency: 'USD'}) and the other standard
// ecommerce events send their product lines with the event. Events called early wait for the automatic
// pageview to be accepted. Purchase and Add to cart can carry a stable eventId (a UUID) for idempotent retries. CONV-006: vane('Signup', {revenue: {amount, currency}})
// sends revenue with any custom event, and orderId beside it names the order, so a receipt opened again counts once. An
// empty orderId is left out, so its event still counts. EXPERIMENT-001: vane('experiment', 'pricing', variant => ...) calls back with
// the current page load's variant (null where the test does not run) once its pageview is accepted, and reports the
// exposure. Consented mode also uses its declared, explicitly consented storage exception.
// INSTALL-005: GTM can inject a URL but cannot attach data attributes. Bind its
// bootstrap to the full script URL and wait for Vane's own pageview before
// forwarding mapped events through the regular custom-event path.
const gtmBootstrap = `
const scriptUrl=s?.src?new URL(s.src):null;
const gtmSource=!s?.dataset.site&&scriptUrl?.pathname==='/vane.js'&&scriptUrl.searchParams.has('gtm')?scriptUrl.href:null;
const gtmConfig=()=>window.vaneGtmConfig?.src===gtmSource?window.vaneGtmConfig:null;
const id=s?.dataset.site||(gtmSource&&gtmConfig()&&scriptUrl.searchParams.get('gtm'));
if(!id||(gtmSource&&window.vaneGtm))return;
const gtmGranted=()=>gtmConfig()?.analytics===true&&window.vaneConsent!==false;
let gtmCustom,gtmRevoke;
`

// A container passes on whatever amount and currency the shop pushed. Collection refuses an event whose revenue it cannot
// read, so an unknown currency code or an impossible amount is left out here and the purchase still counts.
const gtmRelay = `
const ready=run().catch(()=>{});
const readable=o=>{const r=o&&o.revenue;return !r||r.amount<=1e9&&(!Intl.supportedValuesOf||Intl.supportedValuesOf('currency').includes(r.currency))?o:undefined};
if(gtmSource)window.vaneGtm=(source,name,props,options)=>{
 if(source!==gtmSource)return;
 if(name===undefined){(gtmRevoke||dropConsent)();return}
 if(gtmGranted())ready.then(()=>{if(gtmGranted())gtmCustom?.(name,props,readable(options))});
};
`

// Install History listeners before ready. Native calls during ready and while
// a view is being accepted join the same queue. Consent always acts immediately.
export const tracker = `(()=>{const s=document.currentScript;${gtmBootstrap}${consentedStorage}let hash=s.hasAttribute('data-hash'),manual=s.hasAttribute('data-manual');const prefix=s.dataset.api||'';if(prefix&&!new RegExp('^/[A-Za-z0-9_-]+(?:/[A-Za-z0-9_-]+)*$').test(prefix))return;const endpoint=p=>new URL(s.src).origin+(prefix?prefix+p.slice('/api/vane'.length):p);${trackerQueue}try{const o=location.hash.match(/^#vane-ignore=(on|off)$/);if(o)o[1]==='on'?localStorage.setItem('vane_ignore','true'):localStorage.removeItem('vane_ignore');if(localStorage.getItem('vane_ignore')==='true'){dropConsent();fetch(endpoint('/api/vane/ignored/'+encodeURIComponent(id)),{method:'POST',credentials:'omit',referrerPolicy:'origin',keepalive:true}).catch(()=>{});return}}catch{}const base=new URL(s.src).origin;const run=async()=>{if(navigator.doNotTrack==='1'||navigator.globalPrivacyControl){dropConsent();if(s.hasAttribute('data-count-signals'))await fetch(endpoint('/api/vane/signal/'+encodeURIComponent(id)),{method:'POST',credentials:'omit',referrerPolicy:'origin',keepalive:true});return}const c=await fetch(endpoint('/api/vane/config/'+encodeURIComponent(id)),{credentials:'omit',referrerPolicy:'origin'}).then(r=>r.ok?r.json():null);
if(!c||!['required','not-required'].includes(c.consent)||!Number.isFinite(c.sampleRate)||c.sampleRate<=0||c.sampleRate>100)return;
${pageFields}${consentedTracker}const auto=[...(c.autoEvents||[])];${incumbentOptions}const missing=auto.includes('404')&&document.querySelector('meta[name="vane-404"]')!==null;
let missingReferrerHost='';
if(missing)try{
 const referrer=new URL(document.referrer),hostname=referrer.hostname.replace(/[.]$/,'');
 if(/^https?:$/.test(referrer.protocol)&&${REFERRER_HOST}.test(hostname))missingReferrerHost=hostname;
}catch{}
const send=(kind,prop,referrerHost)=>{
 if(canCollect()&&incumbentAllowed())fetch(endpoint('/api/vane/event'),{method:'POST',credentials:'omit',referrerPolicy:'origin',keepalive:true,headers:{'Content-Type':'application/json'},body:JSON.stringify({id:crypto.randomUUID(),siteId:id,kind,prop,consent:consentValue(),...(referrerHost?{referrerHost}:{})})}).catch(()=>{})
};
if(missing)send('404',location.pathname,missingReferrerHost);
document.addEventListener('click',e=>{const a=e.target instanceof Element&&e.target.closest('a[href]');if(!a)return;let u;try{u=new URL(a.href)}catch{return}if(!/^https?:$/.test(u.protocol))return;if(auto.includes('download')&&isDownload(u))send('download',u.origin+u.pathname);else if(auto.includes('outbound')&&u.host!==location.host)send('outbound',u.origin+u.pathname)},true);document.addEventListener('submit',e=>{if(!auto.includes('form'))return;const f=e.target;if(f instanceof HTMLFormElement)send('form',f.id||new URL(f.getAttribute('action')||location.pathname,location.href).pathname)},true);if(!canCollect()){if(c.declinedCounter)fetch(endpoint('/api/vane/declined/'+encodeURIComponent(id)),{method:'POST',credentials:'omit',referrerPolicy:'origin',keepalive:true}).catch(()=>{})}if(Math.random()*100>=c.sampleRate)return;
const canPost=()=>canCollect()&&navigator.doNotTrack!=='1'&&!navigator.globalPrivacyControl&&(!linkedPage||(explicitConsent()&&Date.now()<linkedUntil));
const post=(path,body,keepalive=false)=>{if(!canPost()){resetConsent();return Promise.resolve(new Response(null,{status:403}))}return fetch(endpoint(path),{method:'POST',credentials:'omit',referrerPolicy:'origin',keepalive,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})};const pathOf=u=>{if(hash){const m=u.hash.match(/^#!?(\\/[^?#]*)/);if(m)return u.pathname.replace(/\\/$/,'')+m[1]}return u.pathname};let page=null,last=null,views=0,perfId=null,lastPid=null;const pageProps={};if(incumbent)for(const attribute of s.attributes)if(attribute.name.startsWith('event-'))pageProps[attribute.name.slice(6)]=attribute.value;for(const [k,v] of Object.entries(s.dataset))if(/^prop[A-Z]/.test(k))pageProps[k.slice(4).replace(/[A-Z]/g,c=>'-'+c.toLowerCase()).slice(1)]=v;${heatTracker}let assigned={};const waiting=[],early=[];const joinedLinks=new Map(),restoreJoin=()=>{for(const [a,h] of joinedLinks)a.setAttribute('href',h);joinedLinks.clear()};const stampJoin=async(pid,generation)=>{if(!document.querySelector('a[data-vane-join]'))return;const r=await post('/api/vane/join',{siteId:id,id:pid}).catch(()=>null);const j=r&&r.ok?await r.json().catch(()=>null):null;if(!j||typeof j.source!=='string'||generation!==consentGeneration||lastPid!==pid)return;for(const a of document.querySelectorAll('a[data-vane-join]')){const h=joinedLinks.get(a)??a.getAttribute('href');let u;try{u=new URL(h,location.href)}catch{continue}if(u.searchParams.has('utm_source'))continue;u.searchParams.set('utm_source',j.source);if(j.medium)u.searchParams.set('utm_medium',j.medium);if(j.campaign)u.searchParams.set('utm_campaign',j.campaign);joinedLinks.set(a,h);a.setAttribute('href',u.href)}};${consentedUpdates}
const deferEarly=(name,options)=>{
  if(lastPid||manual||!canCollect())return false;
  if(early.length<50)early.push({name,options,path:pathOf(new URL(location.href)),generation:consentGeneration});
  return true;
};
const eventId=(name,options)=>{
  const supplied=options?.eventId;
  const reusable=name==='Purchase'||name==='Add to cart';
  return reusable&&typeof supplied==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(supplied)
    ? supplied
    : crypto.randomUUID();
};
const localUrl=href=>{
 try{const u=new URL(href,location.href);if(u.origin===location.origin)return u}catch{}
};
// A later route can already be waiting in replay. Keep the view and its queued
// events in order, but never arm a handler for a page the visitor has left.
const superseded=path=>queued.some(({args:[name,options]})=>{
 if(name!=='pageview')return false;
 const u=localUrl(options?.url);
 return u&&pathOf(u)!==path;
});
const flush=()=>{if(!lastPid)return;for(const [n,cb] of waiting.splice(0)){const v=assigned[n]||null;if(v)post('/api/vane/exposure',{page:lastPid,siteId:id,experiment:n,consent:consentValue()},true).catch(()=>{});try{if(typeof cb==='function')cb(v)}catch{}}};const custom=(name,props,o)=>{if(lastPid&&incumbentAllowed())return post('/api/vane/custom',{id:eventId(name,o),siteId:id,page:lastPid,name:String(name),...(props&&Object.keys(props).length?{props}:{}),...(o&&o.items?{items:o.items,currency:o.currency}:{}),...(o&&o.revenue?{revenue:o.revenue}:{}),...(o&&(o.orderId??'')!==''?{orderId:o.orderId}:{}),consent:consentValue()},true).catch(()=>{})};if(gtmSource){gtmCustom=custom;gtmRevoke=resetConsent}const defs=c.eventDefinitions||[],wild=t=>new RegExp('^'+t.split('**').map(x=>x.split('*').map(y=>y.replace(/\\./g,'\\\\.')).join('[^/]*')).join('.*')+'$');for(const d of defs){if(d.kind==='click')document.addEventListener('click',e=>{if(e.target instanceof Element&&e.target.closest(d.target))custom(d.name)},true);else if(d.kind==='submit')document.addEventListener('submit',e=>{if(e.target instanceof HTMLFormElement&&e.target.matches(d.target))custom(d.name)},true)}let io=null;const watch=()=>{if(io)io.disconnect();const vis=defs.filter(d=>d.kind==='visible');if(!vis.length||!('IntersectionObserver' in window))return;io=new IntersectionObserver(es=>{for(const e of es)if(e.isIntersecting){io.unobserve(e.target);for(const d of vis)if(e.target.matches(d.target))custom(d.name)}},{threshold:.5});for(const d of vis)document.querySelectorAll(d.target).forEach(el=>io.observe(el))};const classed=el=>{const props={};let name='';for(const k of el.classList){const m=k.match(/^vane-event-([a-z0-9_-]+)=(.+)$/);if(m){const v=m[2].replace(/\\+/g,' ');if(m[1]==='name')name=v;else props[m[1]]=v}}if(name)custom(name,props)};document.addEventListener('click',e=>{const el=e.target instanceof Element&&e.target.closest('[class*="vane-event-name="]');if(el&&!(el instanceof HTMLFormElement))classed(el)},true);document.addEventListener('submit',e=>{if(e.target instanceof HTMLFormElement&&/(^|\\s)vane-event-name=/.test(e.target.className))classed(e.target)},true);const measure=()=>{heatHandle();if(!page)return;const h=document.documentElement.scrollHeight;page.depth=Math.max(page.depth,h?Math.min(100,Math.round((scrollY+innerHeight)/h*100)):100)};const seen=p=>p.shown+(p.since?Date.now()-p.since:0),ping=p=>{p.engaged=true;if(p===page)measure();post('/api/vane/engage',{siteId:id,id:p.pid,scroll:p.depth},true).catch(()=>{})},wait=()=>{const p=page;if(!p)return;clearTimeout(p.timer);if(p.since&&!p.engaged)p.timer=setTimeout(()=>seen(p)>=1e4?ping(p):wait(),1e4-seen(p))};const hide=()=>{const p=page;if(!p)return;if(p.since){p.shown+=Date.now()-p.since;p.since=0}clearTimeout(p.timer);if(p.shown>=1e4)ping(p)};
const view=async(href,props,acceptance)=>{
if(linkedPage&&(!explicitConsent()||Date.now()>=linkedUntil))resetConsent();
if(!canCollect()||!incumbentAllowed())return;
const generation=consentGeneration;
props=pageProperties({...incumbentProperties('pageview'),...props});
const u=localUrl(href);
if(!u)return;
const path=pathOf(u);
if(path===last)return;
last=path;hide();page=null;lastPid=null;
const viewNumber=++views,first=viewNumber===1;
let ref='',rurl='';if(first){if(missing)ref=missingReferrerHost;else[ref,rurl]=referring()}const q=u.searchParams,v=k=>(q.get(k)||'').slice(0,100),utm={},keep={};for(const k of['source','medium','term','content'])if(v('utm_'+k))utm[k]=v('utm_'+k);for(const k of c.queryKeys||[])if(v(k))keep[k]=v(k);const term=c.searchParam?v(c.searchParam).trim().toLowerCase():'';const token=identity(),pid=crypto.randomUUID(),p={pid,shown:0,since:document.visibilityState==='visible'?Date.now():0,timer:0,engaged:false,depth:0};const r=await post('/api/vane/collect',{id:pid,siteId:id,path,source:ref&&ref!==location.hostname?ref:'direct',...(rurl&&ref!==location.hostname?{referrer:rurl.slice(0,1000)}:{}),campaign:v('utm_campaign')||'none',...(Object.keys(utm).length?{utm}:{}),...(v('ref')||v('source')?{ref:v('ref')||v('source')}:{}),...(['gclid','fbclid','msclkid'].some(k=>q.has(k))?{click:true}:{}),...(Object.keys(keep).length?{query:keep}:{}),consent:consentValue(),...(token?{consented:token}:{}),width:innerWidth,...(term?{search:term}:{}),...(props&&Object.keys(props).length?{props}:{})});
if(r.status!==202||viewNumber!==views||generation!==consentGeneration)return;
const body=await r.json().catch(()=>({}));
if(generation!==consentGeneration||viewNumber!==views)return;
page=p;linkedPage=Boolean(token);linkedUntil=token?identityExpiry(token.createdAt):0;lastPid=pid;
assigned=body.experiments||{};flush();stampJoin(pid,generation).catch(()=>{});
for(const entry of early.splice(0)){
  if(entry.path===path&&entry.generation===consentGeneration&&lastPid===pid){
    await custom(entry.name,entry.options?.props,entry.options);
  }
}
if(generation!==consentGeneration||lastPid!==pid)return;
if(first)perfId=pid;
for(const d of defs)if(d.kind==='pageview'&&wild(d.target).test(path))custom(d.name);watch();measure();wait();
if(!acceptance||body.accepted!==true||body.duplicate)return;
refreshConsent();
// An explicit URL can describe a virtual route while the browser stays put.
const {onAccepted,from}=acceptance,here=pathOf(location);
if(here!==path&&here!==pathOf(from))return;
if(superseded(path)||generation!==consentGeneration||lastPid!==pid||!canPost()||!incumbentAllowed())return;
// A callback can itself return a queued vane() call. Let replay keep draining.
Promise.resolve(onAccepted()).catch(()=>{});
};
const perf={},report=()=>{const n=performance.getEntriesByType('navigation')[0];if(n&&n.loadEventEnd>0)perf.load=Math.round(n.loadEventEnd);if(perfId&&Object.keys(perf).length)post('/api/vane/perf',{siteId:id,id:perfId,...perf},true).catch(()=>{})};try{new PerformanceObserver(l=>{const e=l.getEntries().pop();if(e)perf.lcp=Math.round(e.startTime)}).observe({type:'largest-contentful-paint',buffered:true});let w=0,ws=0,wl=0;new PerformanceObserver(l=>{for(const e of l.getEntries()){if(e.hadRecentInput)continue;if(w&&e.startTime-wl<1e3&&e.startTime-ws<5e3)w+=e.value;else{w=e.value;ws=e.startTime}wl=e.startTime;perf.cls=Math.max(perf.cls||0,Math.round(w*1e3)/1e3)}}).observe({type:'layout-shift',buffered:true});const d=[];new PerformanceObserver(l=>{for(const e of l.getEntries())if(e.interactionId){d.push(e.duration);d.sort((a,b)=>b-a);perf.inp=Math.round(d[Math.min(d.length-1,Math.floor(d.length/50))])}}).observe({type:'event',buffered:true,durationThreshold:40})}catch{}document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden'){report();hide()}else if(page){page.since=Date.now();wait()}});addEventListener('pagehide',report);addEventListener('scroll',measure,{passive:true});
const call=(name,o,cb)=>{
 if(name==='consent')return updateConsent(o);
 if(name==='experiment'){waiting.push([String(o),cb]);flush()}
 else if(name==='pageview')return view(o&&o.url?String(o.url):location.href,o&&o.props,cb).catch(()=>{});
 else if(name&&!deferEarly(name,o))return custom(name,o&&o.props,o)
};
if(!manual){
 const push=history.pushState,nav=()=>{
  initialView=false;
  enqueue('pageview',{url:location.href,props:pageProps});
 };
 history.pushState=function(...a){const r=push.apply(this,a);nav();return r};
 addEventListener('popstate',nav);
 if(hash)addEventListener('hashchange',nav);
}
let replaying=true;
const replay=async()=>{
 replaying=true;
 while(queued.length||(!manual&&initialView)){
  refreshConsent();
  const entry=queued.shift();
  if(entry){
   const result=await call(...entry.args);
   entry.resolve?.(result);
  }else if(!manual&&initialView){
   initialView=false;
   await view(location.href,pageProps);
  }
 }
 replaying=false;
};
dispatch=args=>{
 if(!replaying&&args[0]!=='pageview')return call(...args);
 return new Promise(resolve=>{
  queued.push({args,resolve});
  if(!replaying)replay();
 });
};
window.dispatchEvent(new Event('vane:ready'));
await replay();
${incumbentCompatibility}};${gtmRelay}})();`
