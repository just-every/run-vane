import { consentedPage } from './consented'
import { insist, site, siteOrigin, statement, VaneError, type Env } from './core'
import { consentAccepted } from './consent'
import { clock } from './clock'
import { excludedTraffic } from './traffic'
import { propertiesMatch, cleanProps, droppedStatement, eventName, propStatements } from './properties'
import { checkoutOrderKey, cleanLines, lineStatements, minorDigits } from './ecommerce'
import { cleanRevenue, MICROS } from './revenue'
import { rawEventPredicate } from './raw'
import { countExclusion } from './exclusions'
import { localDay } from './visitors'
// CONV-002: a custom event, sent with vane('Signup', {props}) or by a vane-event-name=Signup class, names the page load it
// happened on (its ID as the script sent it), so it belongs to that page load's visitor, day and visit; no IP address
// or user agent is read for it. It is accepted from the site's registered origin with consent as configured, once
// per event ID, and refused for excluded traffic (COLLECT-003) without a second count. CONV-007: the standard
// ecommerce events also carry product lines and their currency. CONV-006: any custom event may carry revenue as
// {amount, currency}; a Purchase with product lines and no revenue carries the lines' total (units times unit price).
// orderId names the order of a Purchase or of any event with revenue: a site records each event name once per order.
export async function customEventResponse(request:Request,env:Env):Promise<Response|null> {
 if(new URL(request.url).pathname!=='/api/vane/custom')return null;
 let cors:Record<string,string>={'vary':'Origin','cache-control':'no-store'};
 if(request.method==='OPTIONS')return new Response(null,{status:204,headers:{...cors,'access-control-allow-origin':request.headers.get('origin')??'null','access-control-allow-methods':'POST','access-control-allow-headers':'content-type','access-control-max-age':'600'}});
 let admitted:{id:string,day:string}|null=null;
 try {
  insist(request.method==='POST','method','POST required.',405);
  const text=await request.text();insist(text.length<=8192,'body','Event too large.',413);
  const payload=JSON.parse(text),value=await site(env,String(payload?.siteId));
  const origin=siteOrigin(value,request);cors={...cors,'access-control-allow-origin':origin};
  insist(Object.keys(payload).every(key=>['id','siteId','page','name','props','items','currency','revenue','orderId','consent'].includes(key))&&/^[a-f0-9-]{36}$/.test(payload.id)&&/^[a-f0-9-]{36}$/.test(payload.page),'fields','Only the declared custom-event fields are accepted.');
  insist(consentAccepted(value.config,request,payload.consent),'consent','Consent is required for collection.',403);
  const excluded=excludedTraffic(request,value.config,null);insist(!excluded,'excluded',`This traffic is excluded from collection (${excluded}).`,403);
  admitted={id:value.id,day:localDay(clock(),value.config.timeZone??'UTC')};
  const name=eventName(payload.name),props=cleanProps(payload.props),{lines,currency}=cleanLines(name,payload.items,payload.currency),revenue=cleanRevenue(payload.revenue)??(name==='Purchase'&&lines.length?{micros:lines.reduce((n,l)=>n+l.quantity*l.priceMinor,0)*MICROS/10**minorDigits(currency!),currency:currency!}:null),id=value.id+':'+payload.id,pageId=value.id+':'+payload.page;
  insist(payload.orderId===undefined||name==='Purchase'||revenue,'order_id','Only a Purchase or an event with revenue carries an order ID.');
  admitted=null;
  const orderKey=payload.orderId===undefined?null:await checkoutOrderKey(value.id,payload.orderId);
  const raw=rawEventPredicate(pageId),page=await env.DB.prepare(`SELECT * FROM vane_events WHERE ${raw.sql} AND kind='pageview'`).bind(...raw.values).first<{day:string;visitor:string;path:string;source:string;campaign:string;hostname:string;consent:string;sample_rate:number;consented_visitor:string|null;consented_created_at:number|null;consented_expires_at:number|null}>();
  insist(page,'page_load','No page load of this site has this ID.',404);consentedPage(value.config,request,page,clock(),payload.consent);
  const existing=env.DB.prepare('SELECT 1 FROM vane_custom_events WHERE id=?').bind(id);
  const duplicate=(status=200)=>Response.json({accepted:true,duplicate:true},{status,headers:cors});
  if(await existing.first())return duplicate();
  // The same transaction that records an order's event refuses it when the order already has one that says as much: money,
  // else an amount of zero, else no amount. Whatever page, visitor, day or simultaneous request either came from.
  const recorded='SELECT 1 FROM vane_custom_events WHERE site_id=? AND order_key=? AND name=? AND (revenue_micros IS NOT NULL)+(COALESCE(revenue_micros,0)>0)>=?',order=[value.id,orderKey,name,revenue?revenue.micros?2:1:0];
  const once=orderKey?[statement(env,'DELETE FROM vane_guard'),statement(env,`INSERT INTO vane_guard(value) SELECT NOT EXISTS(${recorded})`,...order),statement(env,'DELETE FROM vane_guard')]:[];
  const event=statement(env,'INSERT INTO vane_custom_events(id,site_id,day,page_id,name,at,revenue_micros,currency,order_key) VALUES(?,?,?,?,?,?,?,?,?)',id,value.id,page.day,pageId,name,clock(),revenue?.micros??null,revenue?.currency??null,orderKey);
  const goals=Object.entries(value.config.customGoals??{})
    .filter(([,g])=>!g.path&&propertiesMatch(g.props,props.kept)&&g.event===name&&(!g.revenue||revenue&&revenue.currency===g.currency))
    .map(([goal])=>statement(env,"INSERT OR IGNORE INTO vane_events(id,site_id,day,kind,path,source,campaign,consent,sample_rate,visitor,at,hostname,consented_visitor,consented_created_at,consented_expires_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",pageId+':'+payload.id+':goal:'+goal,value.id,page.day,goal,page.path,page.source,page.campaign,page.consent,page.sample_rate,page.visitor,clock(),page.hostname,page.consented_visitor,page.consented_created_at,page.consented_expires_at));
  try {
   // A concurrent replay must abort the entire batch, including properties, lines and counters.
   await env.DB.batch([...once,event,...goals,...propStatements(env,id,value.id,page.day,props),...lineStatements(env,id,value.id,page.day,lines,currency),...droppedStatement(env,value.id,page.day,props)]);
  } catch(error) {
   if(await existing.first())return duplicate();
   if(orderKey&&await statement(env,recorded,...order).first())return duplicate(202);
   throw error;
  }
  return Response.json({accepted:true},{status:202,headers:cors});
 } catch(error) { const e=error instanceof VaneError?error:new VaneError('invalid_event','Event could not be accepted.');
  // A page never shows this refusal, and a goal that stops counting looks like nobody converting.
  if(admitted&&e.status===400)await countExclusion(env,admitted.id,admitted.day,'refused-event').run().catch(()=>{});
  return Response.json({error:e.code,message:e.message},{status:e.status,headers:cors}); }
}
