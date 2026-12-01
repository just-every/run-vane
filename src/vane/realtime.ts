import { rows, type Env, type Site } from './core'
import { localDay } from './visitors'
import { sourceNameSql } from './sources'
import { timedFrom } from './visits'
import { metroKeySql } from './locations'
import { leadingPlace, metroNaming, named, type MetroNaming, type Place } from './metro-names'
// DASH-001: the real-time view. A visitor is current while their latest page load or engagement ping is under
// 5 minutes old. The live lists cover the current visitors: pages by each one's latest page load, sources by the
// first page load of that visit (DASH-004). Pageviews per minute fill 30 one-minute buckets ending with the
// current minute. DASH-005: live locations count each current visitor at their latest page load's city, region and
// country (Unknown location without Cloudflare geolocation), and the live US metro areas list counts them under their
// latest page load's metro code, named from the site's approved table at answer time (an unnamed code carries the
// city most of its current visitors are in, for display only). DASH-008: everything is compared with the same window
// 30 minutes earlier.
export const CURRENT_MS=300000
const MINUTE=60000,BUCKETS=30,WINDOW=BUCKETS*MINUTE
export interface LiveRow { label:string; visitors:number; previous:number; metro_code?:string|null; metro_name?:string|null; place?:Place|null }
const currentAt=(site:string,day:string,from:string,through:string)=>`SELECT DISTINCT day,visitor
 FROM vane_events e WHERE site_id=${site} AND kind='pageview' AND visitor IS NOT NULL AND day>=${day}
 AND ((at>${from} AND at<=${through}) OR (engaged_at>${from} AND engaged_at<=${through})
   OR (engaged_at>${through} AND EXISTS (
     SELECT 1 FROM vane_raw_engagement_history h WHERE h.raw_id=e._raw_id AND h.at>${from} AND h.at<=${through}
   )))`
const current=currentAt('?1','?2','?3','?4')
// The rail's live count beside the site name: the current visitors alone.
export async function currentVisitors(env:Env,value:Site,now:number):Promise<number> {
 return Number((await rows<{n:number}>(env,`SELECT COUNT(*) AS n FROM (${current})`,value.id,localDay(now-86400000,value.config.timeZone??'UTC'),now-CURRENT_MS,now))[0]?.n??0)
}
async function live(env:Env,value:Site,now:number,hosts:boolean) {
 const scope=JSON.stringify([value.id]),zone=value.config.timeZone??'UTC',from=localDay(now-86400000,zone),to=localDay(now+86400000,zone)
 const label=hosts?"COALESCE(hostname,'')||path":'path',place="COALESCE(trim(COALESCE(city||', ','')||COALESCE(region||', ','')||country,', '),'Unknown location')"
 const latest=(label:string)=>rows<{label:string,visitors:number}>(env,`WITH c AS (${current}),l AS (SELECT day,visitor,${label} AS label,ROW_NUMBER() OVER (PARTITION BY day,visitor ORDER BY at DESC,id DESC) AS r FROM vane_events WHERE site_id=?1 AND kind='pageview' AND visitor IS NOT NULL AND day>=?2 AND at<=?4) SELECT label,COUNT(*) AS visitors FROM l JOIN c USING(day,visitor) WHERE r=1 GROUP BY label`,value.id,from,now-CURRENT_MS,now)
 const [count,pages,locations,metros]=await Promise.all([
  rows<{n:number}>(env,`SELECT COUNT(*) AS n FROM (${current})`,value.id,from,now-CURRENT_MS,now),
  latest(label),latest(place),
  rows<{key:string,city:string|null,region:string|null,visitors:number}>(env,`WITH c AS (${current}),l AS (SELECT day,visitor,${metroKeySql('vane_events')} AS key,city,region,ROW_NUMBER() OVER (PARTITION BY day,visitor ORDER BY at DESC,id DESC) AS r FROM vane_events WHERE site_id=?1 AND kind='pageview' AND visitor IS NOT NULL AND day>=?2 AND at<=?4) SELECT key,city,region,COUNT(*) AS visitors FROM l JOIN c USING(day,visitor) WHERE r=1 AND key IS NOT NULL GROUP BY key,city,region`,value.id,from,now-CURRENT_MS,now),
 ])
 const sources=await env.DB.prepare(`${timedFrom('vane_events')},c AS (${currentAt('?5','?2','?6','?7')}),
cv AS (SELECT q.day,q.visitor,MAX(q.visit) AS visit FROM q JOIN c USING(day,visitor) WHERE q.at<=?7 GROUP BY q.day,q.visitor)
SELECT ${sourceNameSql(value.config.sourceRules)} AS label,COUNT(*) AS visitors FROM q JOIN cv USING(day,visitor,visit) WHERE q.starts=1 GROUP BY label`).bind(scope,from,to,null,value.id,now-CURRENT_MS,now).all<{label:string,visitors:number}>()
 const keys=[...new Set(metros.map(r=>r.key))]
 return {current:Number(count[0]?.n??0),pages,sources:sources.results,locations,metros:keys.map(key=>{const groups=metros.filter(r=>r.key===key).map(r=>({...r,visitors:Number(r.visitors)}));return {label:key,visitors:groups.reduce((n,r)=>n+r.visitors,0),place:leadingPlace(groups)}})}
}
const merged=(now:{label:string,visitors:number}[],then:{label:string,visitors:number}[]):LiveRow[]=>{
 const labels=[...new Set([...now,...then].map(r=>r.label))],find=(list:typeof now,label:string)=>Number(list.find(r=>r.label===label)?.visitors??0)
 return labels.map(label=>({label,visitors:find(now,label),previous:find(then,label)})).sort((a,b)=>b.visitors-a.visitors||b.previous-a.previous||a.label.localeCompare(b.label))
}
const metroRows=(now:{label:string,visitors:number,place:Place|null}[],then:{label:string,visitors:number,place:Place|null}[],naming:MetroNaming):LiveRow[]=>merged(now,then).map(row=>{const n=named(row.label,naming),place=now.find(r=>r.label===row.label)?.place??then.find(r=>r.label===row.label)?.place??null;return {...row,...n,place:n.metro_code&&!n.metro_name?place:null}})

async function visitorsByMinute(env:Env,value:Site,start:number,now:number,zone:string) {
 const earliest=start-CURRENT_MS
 // A signal makes its visitor active at the end of its own minute and the next four.
 // Deduplicate overlapping page loads and retained engagement timestamps by day and visitor,
 // the same identity used by the live count. Only aggregate counts leave D1.
 const buckets=await rows<{b:number,n:number}>(env,`WITH RECURSIVE recent AS MATERIALIZED (
  SELECT _raw_id AS raw_id,day,visitor,at,engaged_at FROM vane_events
  WHERE site_id=?1 AND kind='pageview' AND visitor IS NOT NULL AND day>=?2
    AND ((at BETWEEN ?3 AND ?4) OR engaged_at>=?3)
 ), activity AS (
  SELECT day,visitor,at AS signal FROM recent WHERE at BETWEEN ?3 AND ?4
  UNION ALL SELECT day,visitor,engaged_at FROM recent WHERE engaged_at BETWEEN ?3 AND ?4
  UNION ALL SELECT day,visitor,h.at FROM recent JOIN vane_raw_engagement_history h USING(raw_id) WHERE h.at BETWEEN ?3 AND ?4
 ), offsets(i) AS (
  SELECT 0 UNION ALL SELECT i+1 FROM offsets WHERE i+1<${CURRENT_MS/MINUTE}
 ), active AS (
  SELECT DISTINCT CAST((signal-?3)/${MINUTE} AS INTEGER)+i-${CURRENT_MS/MINUTE} AS b,day,visitor
  FROM activity CROSS JOIN offsets
 ) SELECT b,COUNT(*) AS n FROM active WHERE b>=0 AND b<${2*BUCKETS} GROUP BY b`,value.id,localDay(start-86400000,zone),earliest,now)
 return new Map(buckets.map(({b,n})=>[b,Number(n)]))
}

export async function realtime(env:Env,value:Site,now:number) {
 const hosts=(value.config.origins??[]).length>0,zone=value.config.timeZone??'UTC',start=Math.floor(now/MINUTE)*MINUTE-(BUCKETS-1)*MINUTE
 const [present,past,naming,visitors,minutes]=await Promise.all([live(env,value,now,hosts),live(env,value,now-WINDOW,hosts),metroNaming(env,[value.id]),visitorsByMinute(env,value,start-WINDOW,now,zone),
  rows<{b:number,n:number}>(env,`SELECT CAST((at-?2)/${MINUTE} AS INTEGER) AS b,COUNT(*) AS n FROM vane_events WHERE site_id=?1 AND kind='pageview' AND at>=?2 AND at<=?3 GROUP BY b`,value.id,start-WINDOW,now)])
 const format=new Intl.DateTimeFormat('en-US',{timeZone:zone,hourCycle:'h23',hour:'2-digit',minute:'2-digit'}),at=(b:number)=>Number(minutes.find(r=>Number(r.b)===b)?.n??0)
 const series=Array.from({length:BUCKETS},(_,i)=>({
  label:format.format(start+i*MINUTE),pageviews:at(i+BUCKETS),visitors:i===BUCKETS-1?present.current:visitors.get(i+BUCKETS)??0,
  previousLabel:format.format(start-WINDOW+i*MINUTE),previous:at(i),previousVisitors:i===BUCKETS-1?past.current:visitors.get(i)??0,
 }))
 return {now,timeZone:zone,currentVisitors:present.current,previousCurrentVisitors:past.current,pageviews:series.reduce((n,m)=>n+m.pageviews,0),previousPageviews:series.reduce((n,m)=>n+m.previous,0),minutes:series,pages:merged(present.pages,past.pages),sources:merged(present.sources,past.sources),locations:merged(present.locations,past.locations),metros:metroRows(present.metros,past.metros,naming),metroLabels:naming.labels}
}
export type Realtime = Awaited<ReturnType<typeof realtime>>
