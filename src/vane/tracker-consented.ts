// METRIC-005: a first-party localStorage entry scoped to the site. It has fixed expiry and is only created
// while the visitor explicitly grants analytics consent; failed storage simply leaves this page cookie-free.
export const consentedStorage = `const consentKey='vane_consent_'+id,dropConsent=()=>{try{localStorage.removeItem(consentKey)}catch{}};`
// Consent is control input even before configuration arrives. Process the original
// snippet queue and subsequent calls alike, without sending anything on a grant.
export const trackerQueue = `
const queued=[];
let initialView=true,clearPage,explicitConsent=()=>window.vaneConsent===true;
const resetConsent=()=>{
 dropConsent();
 queued.length=0;
 clearPage?.();
};
const updateConsent=value=>{
 if(typeof value!=='boolean')return;
 const wasGranted=explicitConsent();
 window.vaneConsent=value;
 if(!value)initialView=false;
 if(!value||!wasGranted)resetConsent();
};
const enqueue=(...args)=>{
 if(args[0]==='consent')updateConsent(args[1]);
 else queued.push(args);
};
for(const args of window.vane?.q||[])enqueue(...args);
window.vane=enqueue;
addEventListener('vane:consent',e=>updateConsent(e.detail));
`
export const consentedTracker = `explicitConsent=()=>granted(c.consentAdapter)===true;const canCollect=()=>c.consent!=='required'||explicitConsent(),identityExpiry=at=>{const d=new Date(at),last=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+c.consentLifetimeMonths+1,0)).getUTCDate(),e=new Date(at);e.setUTCDate(1);e.setUTCMonth(e.getUTCMonth()+c.consentLifetimeMonths);e.setUTCDate(Math.min(d.getUTCDate(),last));return e.getTime()},identity=()=>{if(!c.consentedVisitors||!explicitConsent()||navigator.doNotTrack==='1'||navigator.globalPrivacyControl){dropConsent();return null}try{const now=Date.now();let token;try{token=JSON.parse(localStorage.getItem(consentKey)||'null')}catch{}if(!token||typeof token.id!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(token.id)||!Number.isSafeInteger(token.createdAt)||token.createdAt>now||now>=identityExpiry(token.createdAt)){token={id:crypto.randomUUID(),createdAt:now};localStorage.setItem(consentKey,JSON.stringify(token))}return token}catch{dropConsent();return null}},consentValue=()=>(c.consent==='required'||c.consentedVisitors)&&explicitConsent()?'granted':'not-required';if(!c.consentedVisitors||!explicitConsent())dropConsent();`
// Consent updates clear all references to the previous page before any more event can inherit its linkage.
// CMPs can dispatch vane:consent with a boolean detail; vane('consent', boolean) has the same meaning.
export const consentedUpdates = `let consentGeneration=0,linkedPage=false,linkedUntil=0;
clearPage=()=>{
 linkedPage=false;linkedUntil=0;consentGeneration++;
 if(page)clearTimeout(page.timer);
 page=null;lastPid=null;perfId=null;last=null;assigned={};
 waiting.length=0;commerce.length=0;
};
const refreshConsent=()=>{if(!explicitConsent())resetConsent()};
for(const event of ['OneTrustGroupsUpdated','CookiebotOnDecline','CookiebotOnAccept','cookieyes_consent_update','Termly.consentSaveDone','osano-cm-consent-changed','iubenda_consent_updated'])addEventListener(event,refreshConsent);if(c.consentedVisitors&&Array.isArray(window.dataLayer)){const push=window.dataLayer.push;window.dataLayer.push=function(...items){const result=push.apply(this,items);refreshConsent();return result}};`
