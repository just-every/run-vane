import { insist, rows, site, siteOrigin, statement, VaneError, type Env } from './core'
import { localDay } from './visitors'
import { clock } from './clock'
import type { TrafficReason } from './traffic'
// COVERAGE-001: page loads that reached Vane but were not collected are counted by reason, with no field
// about the page load. consent-declined: when a site requires consent, the owner may turn on a counter, and
// the script then sends one empty request for a page load whose visitor has not granted consent.
// excluded-path: collection counts each page load it refuses because the site excludes that path.
// COLLECT-003 adds the traffic reasons: excluded IP, excluded country, bot, data-centre and referrer spam.
// collection-error (ALERT-002): page loads refused as malformed, from an unregistered origin or conflicting.
// removed-tag:FIELD: admitted page loads whose UTM or ref value looked personal, so the value was removed and the load kept.
// refused-event: custom events of an accepted visitor that Vane refused for their name, properties or revenue. Not page loads.
export const REMOVED_TAG = 'removed-tag:'
/** Page loads over site-local days whose tag of this field was removed. Null when none was counted: loads collected before
 * Vane counted them, or before the days kept here, leave no trace. Counts cover the site, whatever a report filters. */
export async function removedTags(env:Env,siteId:string,field:string,from:string,to:string) {
 const [row]=await rows<{n:number|null}>(env,'SELECT SUM(count) AS n FROM vane_exclusions WHERE site_id=? AND day>=? AND day<? AND reason=?',siteId,from,to,REMOVED_TAG+field)
 return {page_loads:row?.n??null}
}
export const MAX_DAILY_EXCLUSION_COUNT = 100000
export const countExclusion=(env:Env,siteId:string,day:string,reason:'consent-declined'|'excluded-path'|'own-browser'|'collection-error'|'refused-event'|TrafficReason)=>statement(env,'INSERT INTO vane_exclusions(site_id,day,reason,count) VALUES(?,?,?,1) ON CONFLICT(site_id,day,reason) DO UPDATE SET count=count+1 WHERE count<?',siteId,day,reason,MAX_DAILY_EXCLUSION_COUNT)
// COLLECT-003: own-browser, one empty count for each page load of a browser the owner opted out with vane_ignore.
export async function declinedResponse(request:Request,env:Env):Promise<Response|null> {
 const match=new URL(request.url).pathname.match(/^\/api\/vane\/(declined|ignored)\/([\w-]+)$/),own=match?.[1]==='ignored';
 if(!match)return null;
 let cors:Record<string,string>={'vary':'Origin','cache-control':'no-store'};
 try {
  insist(request.method==='POST','method','POST required.',405);
  const value=await site(env,match[2]!);
  cors={...cors,'access-control-allow-origin':siteOrigin(value,request)};
  insist(own||value.config.consent==='required'&&value.config.declinedCounter===true,'declined_counter_off','This site does not count declined consent.',403);
  insist((await request.text())==='','fields','The count carries no fields.');
  await countExclusion(env,value.id,localDay(clock(),value.config.timeZone??'UTC'),own?'own-browser':'consent-declined').run();
  return Response.json({counted:true},{status:202,headers:cors});
 } catch(error) { const e=error instanceof VaneError?error:new VaneError('invalid_count','The count could not be recorded.'); return Response.json({error:e.code,message:e.message},{status:e.status,headers:cors}); }
}
/** What a reader sees for each reason, in the report, in its mail and in an alert. */
export const reasons: Record<string, string> = { 'dropped-property': 'Dropped properties', 'refused-event': 'Refused events', ...Object.fromEntries(['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'ref'].map(field => [REMOVED_TAG + field, `Removed ${field} tags`])), 'consent-declined': 'Declined consent', 'excluded-path': 'Excluded paths', 'excluded-ip': 'Excluded IP addresses', 'excluded-country': 'Excluded countries', bot: 'Bots and automation', 'data-centre': 'Data-centre networks', 'referrer-spam': 'Referrer spam', 'own-browser': 'Own browser (opted out)', 'collection-error': 'Collection errors', 'privacy-signals': 'Privacy signals', imported: 'Imported events' }
