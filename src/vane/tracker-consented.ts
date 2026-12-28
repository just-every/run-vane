// METRIC-005: a first-party localStorage entry scoped to the site. It has fixed expiry and is only created
// while the visitor explicitly grants analytics consent; failed storage simply leaves this page cookie-free.
export const consentedStorage = `const consentKey='vane_consent_'+id,dropConsent=()=>{try{localStorage.removeItem(consentKey)}catch{}};`
// Consent is control input even before configuration arrives. Process the original
// snippet queue and subsequent calls alike, without sending anything on a grant.
// Keep the last observed choice separate from a flag the banner may already
// have updated. Undefined leaves the configured manager to decide the prior grant.
export const trackerQueue = `
const declaredConsent=()=>{
 if(gtmSource)return gtmGranted();
 if(typeof window.vaneConsent==='boolean')return window.vaneConsent;
 let choice;
 if(!Array.isArray(window.dataLayer))return;
 for(const e of window.dataLayer)if(e&&e[0]==='consent'&&(e[1]==='default'||e[1]==='update')&&typeof e[2]?.analytics_storage==='string')choice=e[2].analytics_storage==='granted';
 return choice;
};
const queued=[];
let initialView=true,clearPage,dispatch,readConsent=declaredConsent,observed=readConsent(),pendingGrant;
const resetConsent=()=>{
 dropConsent();
 pendingGrant=undefined;
 for(const entry of queued.splice(0))entry.resolve?.();
 clearPage?.();
};
const changeConsent=(value,declared=false)=>{
 if(!value)initialView=false;
 if(!value||observed===false)resetConsent();
 else if(observed===undefined)pendingGrant={prefix:queued.length,declared};
 observed=value;
};
const refreshConsent=()=>{
 const value=readConsent();
 if(value!==undefined&&value!==observed)changeConsent(value,true);
};
const updateConsent=value=>{
 if(typeof value!=='boolean')return;
 if(value)refreshConsent();
 window.vaneConsent=value;
 changeConsent(value);
};
const enqueue=(...args)=>{
 if(args[0]==='consent')return updateConsent(args[1]);

 refreshConsent();
 if(args[0]==='pageview'){
  // Bind the callback and route to this call, even while configuration is pending.
  const options=args[1],onAccepted=manual&&options?.onAccepted;
  args[2]=typeof onAccepted==='function'?{onAccepted,from:{pathname:location.pathname,hash:location.hash}}:undefined;
  if(!options?.url||args[2])args[1]={...options,url:options?.url||location.href};
 }
 if(dispatch)return dispatch(args);
 queued.push({args});
};
for(const args of window.vane?.q||[])enqueue(...args);
window.vane=enqueue;
addEventListener('vane:consent',e=>updateConsent(e.detail));
`
// Reconcile the last observable flag or Google change before resolving the
// configured manager. A returning grant preserves storage, but cannot authorize
// earlier calls unless the selected manager already grants analytics.
export const consentedTracker = `
const managerGranted=()=>{
 const w=window;
 const read={
  onetrust:()=>typeof w.OnetrustActiveGroups==='string'?w.OnetrustActiveGroups.split(',').includes('C0002'):undefined,
  cookiebot:()=>w.Cookiebot&&w.Cookiebot.hasResponse?w.Cookiebot.consent.statistics===true:undefined,
  termly:()=>{const t=w.Termly&&w.Termly.getConsentState&&w.Termly.getConsentState();return t?t.analytics===true:undefined},
  osano:()=>{const o=w.Osano&&w.Osano.cm&&w.Osano.cm.getConsent&&w.Osano.cm.getConsent();return o&&o.ANALYTICS?o.ANALYTICS==='ACCEPT':undefined},
  iubenda:()=>{const p=w._iub&&w._iub.cs&&w._iub.cs.api&&w._iub.cs.api.getPreferences&&w._iub.cs.api.getPreferences();return p&&p.purposes?p.purposes[4]===true:undefined},
  cookieyes:()=>{const y=w.getCkyConsent&&w.getCkyConsent();return y&&y.isUserActionCompleted&&y.categories?y.categories.analytics===true:undefined}
 }[c.consentAdapter];
 try{return read?read()===true:false}catch{return false}
};
refreshConsent();
if(pendingGrant&&!managerGranted()){
 if(!pendingGrant.declared)dropConsent();
 queued.splice(0,pendingGrant.prefix);
}
pendingGrant=undefined;
const explicitConsent=()=>declaredConsent()??managerGranted();
readConsent=explicitConsent;
if(observed===undefined)observed=explicitConsent();
else refreshConsent();
const canCollect=()=>c.consent!=='required'||explicitConsent(),identityExpiry=at=>{const d=new Date(at),last=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+c.consentLifetimeMonths+1,0)).getUTCDate(),e=new Date(at);e.setUTCDate(1);e.setUTCMonth(e.getUTCMonth()+c.consentLifetimeMonths);e.setUTCDate(Math.min(d.getUTCDate(),last));return e.getTime()},identity=()=>{if(!c.consentedVisitors||!explicitConsent()||navigator.doNotTrack==='1'||navigator.globalPrivacyControl){dropConsent();return null}try{const now=Date.now();let token;try{token=JSON.parse(localStorage.getItem(consentKey)||'null')}catch{}if(!token||typeof token.id!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(token.id)||!Number.isSafeInteger(token.createdAt)||token.createdAt>now||now>=identityExpiry(token.createdAt)){token={id:crypto.randomUUID(),createdAt:now};localStorage.setItem(consentKey,JSON.stringify(token))}return token}catch{dropConsent();return null}},consentValue=()=>(c.consent==='required'||c.consentedVisitors)&&explicitConsent()?'granted':'not-required';if(!c.consentedVisitors||!observed)dropConsent();`
// Consent updates clear all references to the previous page before any more event can inherit its linkage.
// CMPs can dispatch vane:consent with a boolean detail; vane('consent', boolean) has the same meaning.
export const consentedUpdates = `let consentGeneration=0,linkedPage=false,linkedUntil=0;
clearPage=()=>{
 linkedPage=false;linkedUntil=0;consentGeneration++;
 if(page)clearTimeout(page.timer);
 page=null;lastPid=null;perfId=null;last=null;assigned={};
 waiting.length=0;early.length=0;restoreJoin();
};
for(const event of ['OneTrustGroupsUpdated','CookiebotOnDecline','CookiebotOnAccept','cookieyes_consent_update','Termly.consentSaveDone','osano-cm-consent-changed','iubenda_consent_updated'])addEventListener(event,refreshConsent);if(c.consentedVisitors&&Array.isArray(window.dataLayer)){const push=window.dataLayer.push;window.dataLayer.push=function(...items){const result=push.apply(this,items);refreshConsent();return result}};`
