import { createInsightsService } from '../reports'
import { readGitHubDiff, githubSetting, githubDrafts, githubObservationGuard, rememberGitHubHead, prepareGitHubDraft, prepareGitHubSource, type GitHubObservation } from './github'
import { agentHistoryStamp, agentCommitGuard } from '../agent-fence'
import { measurementHistory } from '../agent/results'
import { allow, atomic, inScope, insist, rows, site, statement, uid, type Actor, type Env, type Site } from '../core'
import { auditStatement } from '../audit'
import { clock } from '../clock'
import { localDay } from '../visitors'
import { localMidnight } from '../periods'
import { unmeasured } from '../tracking-outages'
import { goalVisits } from '../goal-counts'
import { closedAddresses } from '../closed-addresses'
import { silentHostnames, silentHostnamesText, silentPages, silentPagesText } from '../silent-hostnames'
import { silentHours, silentHoursText } from '../silent-hours'
import { recordedDays } from '../recorded-days'
import { siteWindows } from '../alert-baseline'
import { localDate } from '../annotations'
import { prepare } from '../commands'
import { scan, scans, type UnreadAddress } from '../cutover/scan'
import { inspectPage, nativeScriptUrls } from './page'
import { publicAddress, redactPath, storedPath } from '../paths'
import { analyticsCellsSource } from '../analytics'
import { trackingSnippet } from '../views/script-copy'
export interface Problem {kind:'silent-hours'|'silent-page'|'missing-script'|'consent-missing'|'duplicate-script'|'missing-selector'|'invalid-selector'|'silent-event'|'possible-duplicate'|'misnamed-event'|'missing-funnel-step'|'deploy-diff'|'silent-hostname'|'silent-goal'|'silent-funnel-step'|'unreachable-page';page?:string;name?:string;detail:string;evidence:string;replacement?:string;target?:string}
export interface InstrumentationReport {
 id:string;siteId:string;at:number;github?:GitHubObservation;scanId:string;siteVersion:number;inspectedPages:number;unread?:UnreadAddress[];countedLately?:boolean;taggedElsewhere?:string[];lapsedSince?:string;tagManager?:true;from:string;to:string;problems:Problem[];unknown:string[]
 goals:{name:string;count:number;previous:number;visits?:number}[];funnels:{name:string;steps:{label:string;visits:number;previous:number}[]}[];pageviews:{count:number;previous:number};comparedFrom:string;comparedTo:string;runningComparison:boolean
 draft:{title:string;body:string;manual:string[];changes:{page:string;before:string;after:string}[];state:'draft-only'}
}
const owner=async(env:Env,actor:Actor,siteId:string)=>{allow(actor,'owner');inScope(actor,siteId);return site(env,siteId)}
const path=(url:string)=>redactPath(new URL(url).pathname)
const evidence=(siteId:string,scanId:string)=>`/app/sites/${encodeURIComponent(siteId)}?section=settings#scan-${encodeURIComponent(scanId)}`
export async function instrumentationHistory(env:Env,actor:Actor,siteId:string) {
 const value=await owner(env,actor,siteId)
 const [runs,fixes,measurements]=await Promise.all([
  rows<{report_json:string}>(env,'SELECT report_json FROM vane_instrumentation_runs WHERE site_id=? ORDER BY at DESC,id LIMIT 10',siteId),
  rows<any>(env,'SELECT * FROM vane_instrumentation_fixes WHERE site_id=? ORDER BY created_at DESC,id LIMIT 10',siteId),
  measurementHistory(env,value),
 ])
 return {measurements,github:await githubSetting(env,actor,siteId),githubDrafts:await githubDrafts(env,actor,siteId),runs:runs.map(r=>JSON.parse(r.report_json) as InstrumentationReport),fixes:fixes.map(({draft_json,...f})=>({...f,draft:JSON.parse(draft_json)}))}
}
export interface TrackingFence { beforeFetch?:()=>Promise<void>; check(): Promise<D1PreparedStatement>; write: import('../core').NativeBatch }
// Pages of the primary origin with at least five page loads in the last 28 days, the busiest first. The crawl reads the
// site as it is now, whatever window is asked about. A rarely opened page may be private, so it is not requested.
async function countedPages(env:Env,value:Site,limit:number) {
 const today=localDay(clock(),value.config.timeZone??'UTC')
 const found=await rows<{path:string;last:string}>(env,`SELECT path,MAX(day) AS last FROM ${analyticsCellsSource()}
  WHERE site_id=? AND day>date(?,'-28 days') AND day<=? AND kind='pageview' AND (hostname IS NULL OR hostname=?)
  GROUP BY path HAVING SUM(occurrence_count)>=5 ORDER BY SUM(occurrence_count) DESC,path`,value.id,today,today,new URL(value.origin).hostname)
 const pages=found.filter(p=>publicAddress(value.config,p.path))
 // Leave at least half of the crawl to the sitemap, which can list a page that has never been counted.
 return {pages:pages.slice(0,Math.floor(limit/2)).map(p=>p.path),last:new Map(pages.map(p=>[p.path,p.last])),withheld:found.length-pages.length}
}
export async function investigateInstrumentation(env:Env,actor:Actor,p:any,door?:{capture:boolean; fence:TrackingFence}):Promise<InstrumentationReport> {
 const siteId=String(p.siteId??'')
 allow(actor,door?(door.capture?'admin':'viewer'):'owner');inScope(actor,siteId)
 const value=await site(env,siteId),from=localDate(p.from),to=localDate(p.to)
 insist(from<to&&Date.parse(to)-Date.parse(from)<=31*86400000,'range','Investigate between 1 and 31 whole local days.')
 const stamp=await agentHistoryStamp(env,value.id)
 const crawl=!door||actor.access==='owner'||actor.access==='admin'
 const history=crawl?(await scans(env,actor,value.id)).filter(s=>s.state==='complete'):[]
 const prior=history.map(s=>new Map(s.pages.filter(p=>p.native&&new URL(p.url).origin===value.origin).map(p=>[path(p.url),p.native])))
 const scriptUrls=crawl?await nativeScriptUrls(env,value):[]
 const counted=crawl?await countedPages(env,value,Number(p.pageLimit??50)):{pages:[],last:new Map<string,string>(),withheld:0}
 const current=crawl?await scan(env,actor,{siteId:value.id,pageLimit:p.pageLimit??50,pages:counted.pages},html=>inspectPage(html,value,scriptUrls),!!door,door?.fence.beforeFetch)
  :{id:'',pages:[],state:'uninspected',refused:0,unread:undefined,at:clock(),page_limit:0,fetched:0}
 let github:GitHubObservation|null=null,githubUnavailable=false
 if(!door)try{github=await readGitHubDiff(env,actor,value.id)}catch{githubUnavailable=true}
 const problems:Problem[]=[],link=evidence(value.id,current.id)
 // Another script, such as a tag manager, can add the tag, and then the page's own HTML never shows it. Page loads that
 // arrived within the last day are the evidence that it runs. A page without any other script simply lost its tag, and
 // loads of a page that has the tag say nothing about another one stored under the same name.
 const label=(p:{url:string})=>storedPath(value.config,path(p.url)),tagged=new Set(current.pages.filter(p=>p.native?.scripts).map(label))
 const bare=current.pages.filter(p=>p.native&&!p.native.scripts&&p.native.otherScripts&&!tagged.has(label(p))).map(p=>path(p.url)),today=localDay(clock(),value.config.timeZone??'UTC')
 const arrived=new Set(bare.length?(await rows<{path:string}>(env,`SELECT DISTINCT path FROM vane_events WHERE site_id=? AND kind='pageview' AND import_job IS NULL AND day>=date(?,'-1 day') AND at>?
  AND (hostname IS NULL OR hostname=?) AND path IN (SELECT value FROM json_each(?))`,value.id,today,clock()-86400000,new URL(value.origin).hostname,JSON.stringify(bare.map(p=>storedPath(value.config,p))))).map(r=>r.path):[])
 const taggedElsewhere=bare.filter(p=>arrived.has(storedPath(value.config,p)))
 // Counted before, silent for a day, and still running another script: the tag may have gone from a tag manager.
 // A recorded tracking outage within that day leaves open whether it ran.
 const quiet=bare.filter(p=>counted.last.has(p)&&!taggedElsewhere.includes(p)),lastDay=[clock()-86400000,clock()+1] as const
 const unmeasuredDay=quiet.length>0&&(await unmeasured(env,value.id,...lastDay))(...lastDay),lapsed=unmeasuredDay?[]:quiet
 const seen=(page:string)=>counted.last.has(page)?` Vane last counted this page on ${counted.last.get(page)}.`:''
 for(const page of current.pages) {
  const pagePath=path(page.url)
  if(page.status&&page.status>=400){problems.push({kind:'unreachable-page',page:pagePath,detail:`The page answered HTTP ${page.status}; its body was not inspected.${seen(pagePath)}`,evidence:link});continue}
  const native=page.native!
  // Repeated failed observations must not displace the last healthy control.
  const earlier=prior.map(pages=>pages.get(pagePath))
  if(native.scripts!==1)problems.push({kind:native.scripts?'duplicate-script':'missing-script',page:pagePath,detail:`${native.scripts} matching native script tags on this page; expected one.${!native.scripts&&counted.last.has(pagePath)?`${seen(pagePath)} While the tag is missing, visits that land here are not counted, or start at their next page as direct without their campaign.`:''}${taggedElsewhere.includes(pagePath)?' A page load arrived from here within the last day, so another script, such as a tag manager, may add the tag. Check that before adding one: two tags count every page load twice.':''}${lapsed.includes(pagePath)?' No page load arrived from here within the last day. If a tag manager added the tag, look there first, at what was last published.':''}${unmeasuredDay&&quiet.includes(pagePath)?' A recorded tracking outage covers part of the last day, so whether another script, such as a tag manager, adds the tag is unknown. Check that before adding one: two tags count every page load twice.':''} Static HTML does not prove execution.`,evidence:link})
  for(const d of native.selectors)if(d.matches===0||d.matches===null) {
   const base=earlier.find(n=>n?.selectors.some(s=>s.name===d.name&&s.kind===d.kind&&s.target===d.target&&s.matches===1))
   const old=base?.controls.find(c=>c.selector===d.target),candidates=old?native.controls.filter(c=>c.tag===old.tag&&c.ordinal===old.ordinal):[]
   const replacement=candidates.length===1&&candidates[0]!.selector!==d.target?candidates[0]!.selector:undefined
   problems.push({kind:d.matches===null?'invalid-selector':'missing-selector',page:pagePath,name:d.name,target:d.target,...(replacement?{replacement}:{}),detail:`${d.name}: ${d.target} ${d.matches===null?'could not be parsed':'matched no element'}${replacement?`; ${replacement} is a structural candidate, not proof of semantic equivalence`:''}.`,evidence:link})
  }
 }
 const [arrivals,loads]=await Promise.all([
  rows<{name:string;n:number;pages:number}>(env,'SELECT name,COUNT(*) AS n,COUNT(DISTINCT page_id) AS pages FROM vane_custom_events WHERE site_id=? AND day>=? AND day<? GROUP BY name',value.id,from,to),
  rows<{n:number}>(env,"SELECT COUNT(*) AS n FROM vane_events WHERE site_id=? AND day>=? AND day<? AND kind='pageview'",value.id,from,to),
 ])
 const lately=async(granted='')=>(await rows(env,`SELECT 1 FROM vane_events WHERE site_id=? AND kind='pageview' AND import_job IS NULL AND day>date(?,'-28 days') ${granted} LIMIT 1`,value.id,localDay(clock(),value.config.timeZone??'UTC'))).length>0
 const countedLately=await lately()
 // The same cause as the owner's Verify installation. A page load that arrived with consent shows that the site passes it on.
 let silent=value.config.consent==='required'&&!value.config.consentAdapter?current.pages.filter(p=>p.native&&!p.native.consent).map(p=>path(p.url)):[]
 if(silent.length&&countedLately&&await lately("AND consent='granted'"))silent=[]
 if(silent.length)problems.push({kind:'consent-missing',detail:`This site is set to Consent required${value.config.consentRegions?.length?` in ${value.config.consentRegions.join(', ')}`:''}, but the HTML of ${silent.slice(0,5).join(', ')}${silent.length>5?` and ${silent.length-5} more page(s)`:''} never sets window.vaneConsent. Without it the tag sends no page load${value.config.consentRegions?.length?' there':''}. A consent banner added by another script does not show here. Whether visitors must be asked is the company's legal choice.`,evidence:link})
 const declared=[...new Set([...(value.config.eventDefinitions??[]).map(d=>d.name),...Object.values(value.config.customGoals??{}).map(g=>g.event)])]
 const report=await createInsightsService(env,value,clock(),{from,to,compare:'previous',imported:'off'}).list(),reportLink=`/app/sites/${encodeURIComponent(value.id)}?${new URLSearchParams({from,to,compare:'previous',imported:'off'})}`
 const withGoal=await goalVisits(env,value.id,from,to)
 const goals=Object.keys({...value.config.goals,...value.config.scrollGoals,...value.config.customGoals}).map(name=>{const row=report.goalBreakdown.find(r=>r.label===name);return {name,count:Number(row?.count??0),previous:Number(row?.previous??0),visits:withGoal.get(name)??0}})
 const funnels=report.funnels.map(f=>({name:f.name,steps:f.steps.map(s=>({label:s.label,visits:s.visits,previous:s.previous}))}))
 const zone=value.config.timeZone??'UTC',end=localMidnight(to,zone),outage=(await unmeasured(env,value.id,localMidnight(from,zone),end))(localMidnight(from,zone),end)
 // What an outage hid is unknown, so silence during one says even less.
 const partly=outage?' A recorded tracking outage covers part of this window; what it missed is unknown.':''
 const comparedOutage=(await unmeasured(env,value.id,localMidnight(report.previousFrom,zone),localMidnight(report.previousTo,zone)))(localMidnight(report.previousFrom,zone),localMidnight(report.previousTo,zone))
 const wholeDays=to<today?to:today,quietHostnames=await silentHostnames(env,value.id,from,wholeDays),quietPages=await silentPages(env,value.id,from,wholeDays,quietHostnames)
 const quietHours=await silentHours(env,value,from,to,clock(),undefined,undefined,await siteWindows(env,value.id)),closed=await closedAddresses(env,value,[...quietHostnames.map(s=>s.hostname),...quietPages.map(s=>s.page),...quietHours.map(s=>s.name)],from)
 // A day that the owner has recorded as a tracking outage needs no question.
 const recorded=await recordedDays(env,value,[...quietHostnames.map(s=>({name:s.hostname,days:s.days})),...quietPages.map(s=>({name:s.page,days:s.days}))])
 const shut=(name:string,day:string)=>closed(name,localMidnight(new Date(Date.parse(day)+86400000).toISOString().slice(0,10),zone))
 for(const s of quietPages.map(s=>({...s,days:s.days.filter(d=>!shut(s.page,d))})).filter(s=>s.days.length>1).map(s=>({...s,days:s.days.filter(d=>!recorded(s.page,d))})).filter(s=>s.days.length))problems.push({kind:'silent-page',name:s.page,detail:`No page load arrived from ${silentPagesText([s])}, though the page usually sends some and the rest of the site was counted. Look at the page as visitors get it: is the tag on it, and is it still online and linked? A visitor who went on to another page is counted there, without the campaign that brought them. If the tag was missing, write a note on the chart for that time.${partly}`,evidence:reportLink+'#pages'})
 for(const [s,gone] of quietHostnames.flatMap(s=>[true,false].map(gone=>[{...s,days:s.days.filter(d=>shut(s.hostname,d)===gone&&!recorded(s.hostname,d))},gone] as const)).filter(([s])=>s.days.length))problems.push({kind:'silent-hostname',name:s.hostname,detail:gone?`No page load arrived from ${silentHostnamesText([s])}. The address is not among the site's allowed origins, so Vane refuses page loads from it. That is right if it was closed. If it is still in use, ask the owner to add it under Extra allowed origins.`:`No page load arrived from ${silentHostnamesText([s])}, though the site's other hostnames were counted. If it was closed on purpose, the owner can take it out of Extra allowed origins in Settings, and reports no longer name it. Otherwise look at its pages for the tag. If it was missing, what was missed is unknown. Write a note on the chart for that time. A recorded tracking outage would take those days of the other addresses out of a comparison with the old product too.${partly}`,evidence:reportLink})
 // A day that was silent from end to end is named above. This is a part of one, which its totals do not show.
 const wholeDay=(name:string,day:string)=>quietHostnames.some(h=>(name===h.hostname||name.startsWith(h.hostname+'/'))&&h.days.includes(day))||quietPages.some(p=>p.page===name&&p.days.includes(day))
 for(const s of quietHours.filter(s=>!wholeDay(s.name,s.day)&&(s.kind==='site'||!closed(s.name,s.end))))problems.push({kind:'silent-hours',...(s.name?{name:s.name}:{}),detail:`No page load arrived from ${silentHoursText([s],zone)} (${zone})${s.kind==='site'?'':', though the rest of the site was counted'}. It can be a very quiet time or a tag that was missing for a while. Ask what changed on the site then. If the tag was missing, ${s.kind==='site'?'ask the owner to record a tracking outage for that time':'write a note on the chart for that time'}.${partly}`,evidence:reportLink})
 for(const g of goals)if(g.count===0&&g.previous>0&&report.pageviews>0)problems.push({kind:'silent-goal',name:g.name,detail:`Goal ${g.name}: 0 conversions among ${report.pageviews} accepted native page loads, compared with ${g.previous} among ${report.previousPageviews}. Silence alone does not prove a fault.${partly}`,evidence:reportLink+'#goals'})
 for(const f of funnels)for(const [index,step] of f.steps.entries()){
  const unavailable=current.pages.find(p=>path(p.url)===step.label&&(p.status===404||p.status===410))
  if(unavailable)problems.push({kind:'missing-funnel-step',name:f.name,page:step.label,detail:`Funnel ${f.name} step ${step.label} answered HTTP ${unavailable.status} during this scan. Restore the declared page or explicitly review the funnel definition.`,evidence:link})
  if(index>0&&f.steps[0]!.visits>0&&step.visits===0&&step.previous>0)problems.push({kind:'silent-funnel-step',name:f.name,detail:`Funnel ${f.name}: no tracked visit reached ${step.label} out of ${f.steps[0]!.visits} entrants; previously ${step.previous} out of ${f.steps[0]!.previous}. This is not proof of a broken checkout without page/payload evidence.${partly}`,evidence:reportLink+'#funnels'})
 }
 for(const name of declared) {
  const found=arrivals.find(r=>r.name===name)
  if(!found&&(!door||loads[0]!.n))problems.push({kind:'silent-event',name,detail:`No ${name} event among ${loads[0]!.n} accepted page loads in this window. Lack of an event alone does not prove a fault.${partly}`,evidence:reportLink+'#goals'})
  if(found&&found.n>found.pages)problems.push({kind:'possible-duplicate',name,detail:`${found.n} ${name} events on ${found.pages} distinct page loads; repeated interactions can be legitimate.`,evidence:reportLink+'#goals'})
  for(const other of arrivals.filter(r=>r.name!==name&&r.name.toLowerCase()===name.toLowerCase()))problems.push({kind:'misnamed-event',name:other.name,detail:`${other.n} ${other.name} events arrived; declared spelling is ${name}. Names are case-sensitive.`,evidence:reportLink+'#goals'})
 }
 for(const f of value.config.funnels??[])for(const step of f.steps)if(step.startsWith('event:')&&!declared.includes(step.slice(6).split('[')[0]!))problems.push({kind:'missing-funnel-step',name:f.name,detail:`${f.name} refers to ${step}, which has no declared event definition or goal. It may be supplied by code; its existence is unverified.`,evidence:reportLink+'#goals'})
 for(const file of github?.files??[])problems.push({kind:'deploy-diff',detail:`Mapped source ${file.file}: ${file.status}${file.scriptRemoved?'; a native script line was removed':''}. This is source evidence, not proof of deployment.`,evidence:`https://github.com/${github!.repository}/compare/${github!.previousHead}...${github!.head}`})
 const changes=problems.flatMap(p=>p.kind==='missing-script'&&!taggedElsewhere.includes(p.page!)?[{page:p.page!,before:'No matching native script',after:trackingSnippet(env.AUTH_ORIGIN,value)}]:p.kind==='missing-selector'&&p.replacement?[{page:p.page!,before:`${p.name}: ${p.target}`,after:`${p.name}: ${p.target}, ${p.replacement}`}]:[])
 const manual=problems.filter(p=>['unreachable-page','missing-funnel-step','silent-goal','silent-funnel-step','misnamed-event','possible-duplicate','consent-missing'].includes(p.kind)).map(p=>p.kind==='consent-missing'?'The owner decides whether visitors must be asked. If so, have the page set window.vaneConsent before the tag runs or choose a consent manager. If not, propose Consent not required in Collection settings.':p.kind==='unreachable-page'||p.kind==='missing-funnel-step'?`Restore ${p.page??p.name} in the existing source workflow, or prepare a person-reviewed definition change; no redirect or definition is applied automatically.`:`Investigate ${p.name??p.kind} against the shown payload/denominator evidence, reproduce the intended action and preserve the approved event spelling and fields. Repeated interactions and silence are not faults by themselves.`)
 const inspected=new Set(current.pages.map(p=>path(p.url))),missed=[...counted.last.keys()].filter(p=>!inspected.has(p))
 // The page a goal depends on is often closed to crawlers. Until it is counted, nothing else would show that its tag is missing.
 const slashless=(p:string)=>p.replace(/(.)\/$/,'$1'),goalPages=!crawl?[]:[...new Set([...Object.values(value.config.goals??{}),...Object.values(value.config.scrollGoals??{}).map(g=>g.path),...Object.values(value.config.customGoals??{}).flatMap(g=>g.path??[])])]
  .filter(p=>!p.includes('*')&&!inspected.has(p)&&!inspected.has(p+'/'))
 const arrivedGoals=new Set(goalPages.length?(await rows<{path:string}>(env,`SELECT DISTINCT path FROM vane_events WHERE site_id=? AND kind='pageview' AND import_job IS NULL AND day>date(?,'-28 days') AND path IN (SELECT value FROM json_each(?))`,
  value.id,localDay(clock(),value.config.timeZone??'UTC'),JSON.stringify(goalPages.flatMap(p=>[p,slashless(p),slashless(p)+'/'])))).map(r=>slashless(r.path)):[])
 const unproven=goalPages.filter(p=>!arrivedGoals.has(slashless(p)))
 const elsewhere=(value.config.origins??[]).filter(o=>o!==value.origin).map(o=>new URL(o).hostname)
 const unknown=[...(crawl&&elsewhere.length?[`Only pages of ${new URL(value.origin).hostname} were opened, not those of ${elsewhere.join(', ')}. Look there yourself whether the tag is on the page.`]:[]),...(!crawl?['Native arrivals only. A fresh public crawl requires site administrator access.']:current.state!=='complete'?['The crawl failed; no clean-site conclusion is possible.']:[]),...(current.refused?[`${current.refused} sitemap/page requests were refused, unavailable or exceeded the selected limit; those pages are unverified.${current.unread?.length?` ${current.unread.map(u=>`${u.url} ${u.why}`).join('; ')}${current.refused>current.unread.length?`; and ${current.refused-current.unread.length} more`:''}.`:''}`]:[]),...(missed.length?[`${missed.length} page(s) that Vane counted in the last 28 days were not inspected, busiest first: ${missed.slice(0,10).join(', ')}.`]:[]),...(unproven.length?[`Goal page(s) neither read here nor counted in the last 28 days: ${unproven.slice(0,10).join(', ')}. If the tag is missing there, the goal stays at 0 and no problem is listed. Check that the page has the tag, then open it once.`]:[]),...(counted.withheld?[`${counted.withheld} more counted path(s) are redacted, rewritten, excluded or may hold a private code, so they were not requested.`]:[]),...(outage||comparedOutage?[`A recorded tracking outage covers part of ${outage?comparedOutage?'this window and the one before it':'this window':'the window before this one'}. What it missed is unknown, so the counts there are only what arrived, and a difference between the two windows proves no change.`]:[]),'Static HTML cannot prove consent, script execution, blockers or a real user action.',...(door?['Source providers are outside this diagnostic.']:githubUnavailable?['The connected GitHub source could not be read; no source diff or source-head assumption is made.']:!github?['GitHub source diffs and PR submission are not connected; the PR remains a local review draft.']:['GitHub source changes are read at the shown full SHA; they do not establish deployment. Opening a draft PR requires a separate explicit owner action after approving the fix.']),'What was published on the website, and when, is not read here.','What a payment, shop or customer system accepted is not read here.','No change is handed to a tag manager or a website builder.']
 const result:InstrumentationReport={id:uid(),siteId:value.id,at:clock(),...(github?{github}:{}),scanId:current.id,siteVersion:value.version,inspectedPages:current.pages.filter(p=>p.native).length,...(current.unread?.length?{unread:current.unread}:{}),countedLately,taggedElsewhere,...(lapsed.length?{lapsedSince:lapsed.map(p=>counted.last.get(p)!).sort().at(-1)!}:{}),...(current.pages.some(p=>p.native?.tagManager)?{tagManager:true as const}:{}),from,to,comparedFrom:report.previousFrom,comparedTo:report.previousTo,runningComparison:report.running!==null,goals,funnels,pageviews:{count:report.pageviews,previous:report.previousPageviews},problems,unknown,draft:{title:'Repair analytics instrumentation',state:'draft-only',changes,manual,body:`Review these structural observations against the deployed source. Preserve consent, event names, properties and the collection field set. ${changes.length} suggested changes; no repository or website has been edited.`}}
 if(door&&!door.capture)return result
 const capture:D1PreparedStatement[]=[]
 if(door){
  const pages=current.pages.map(page=>({...page,url:value.origin+path(page.url)}))
  capture.push(statement(env,'INSERT INTO vane_cutover_scans(id,site_id,actor_id,at,page_limit,fetched,refused,state,findings_json) VALUES(?,?,?,?,?,?,?,?,?)',current.id,value.id,actor.id,current.at,current.page_limit,current.fetched,current.refused,current.state,JSON.stringify(pages)),await door.fence.check())
 }
 await atomic(env,actor,[...capture,agentCommitGuard(env,value,stamp),...(github?[githubObservationGuard(env,value.id,github),rememberGitHubHead(env,value.id,github)]:[]),statement(env,'INSERT INTO vane_instrumentation_runs(id,site_id,actor_id,at,scan_id,from_day,to_day,report_json) VALUES(?,?,?,?,?,?,?,?)',result.id,value.id,actor.id,result.at,current.id,from,to,JSON.stringify(result)),auditStatement(env,actor.id,'agent.instrumentation',value.id,result.id)],door?['owner','admin']:['owner'],door?.fence.write)
 return result
}
export async function runOf(env:Env,siteId:string,id:string):Promise<InstrumentationReport> {
 const row=(await rows<{report_json:string}>(env,'SELECT report_json FROM vane_instrumentation_runs WHERE id=? AND site_id=?',id,siteId))[0]
 insist(row,'instrumentation_run','Choose an investigation for this site.',404);return JSON.parse(row.report_json)
}
export async function prepareInstrumentationFix(env:Env,actor:Actor,p:any) {
 const value=await owner(env,actor,String(p.siteId??'')),run=await runOf(env,value.id,String(p.runId??''))
 insist(run.siteVersion===value.version,'stale','Settings changed since this investigation. Investigate again before preparing a fix.',409)
 insist(p.confirm==='on','review','Confirm that you reviewed the structural candidates against the deployed page.')
 const stamp=await agentHistoryStamp(env,value.id)
 const snapshot=(await scans(env,actor,value.id)).find(s=>s.id===run.scanId)
 insist(snapshot?.state==='complete','scan','A completed retained scan is required; investigate again.',409)
 const replacements=new Map<string,string>()
 for(const problem of run.problems.filter(p=>p.kind==='missing-selector'&&p.replacement)) {
  const prior=replacements.get(problem.target!);insist(!prior||prior===`${problem.target}, ${problem.replacement}`,'ambiguous','Different pages suggest conflicting replacements. Complete the change manually.');replacements.set(problem.target!,`${problem.target}, ${problem.replacement}`)
 }
 const eventDefinitions=(value.config.eventDefinitions??[]).map(d=>({...d,target:replacements.get(d.target)??d.target}))
 insist(run.draft.changes.length>0,'fix','No concrete fix was found. Complete the missing evidence first.')
 // The normal, version-bound owner approval is the sole way this draft changes a collection setting.
 const sourceApproval=run.github&&run.draft.changes.some(c=>c.before==='No matching native script')?await prepareGitHubSource(env,actor,value.id,run.github,run.draft.changes):undefined
 const proposal=await prepare(env,actor,'site.configure',{siteId:value.id,name:value.name,origin:value.origin,config:{...value.config,eventDefinitions}},'command API',undefined,sourceApproval)
 const id=uid(),at=clock()
 await atomic(env,actor,[agentCommitGuard(env,value,stamp),statement(env,'INSERT INTO vane_instrumentation_fixes(id,site_id,run_id,created_by,created_at,proposal_id,draft_json) VALUES(?,?,?,?,?,?,?)',id,value.id,run.id,actor.id,at,proposal.id,JSON.stringify({...run.draft,diffHash:sourceApproval?.diffHash,github:run.github,problems:run.problems,eventDefinitions})),...(run.github&&sourceApproval?[githubObservationGuard(env,value.id,run.github),prepareGitHubDraft(env,value.id,id,run.github)]:[]),auditStatement(env,actor.id,'agent.fix.prepare',value.id,`${id}: proposal ${proposal.id}; no outbound edit` )])
 return {id,proposalId:proposal.id,draft:run.draft,state:'awaiting-owner-approval'}
}
export async function verifyInstrumentationFix(env:Env,actor:Actor,p:any,door?:TrackingFence & {readExisting:boolean}) {
 const siteId=String(p.siteId??'')
 allow(actor,door?'admin':'owner');inScope(actor,siteId)
 const value=await site(env,siteId)
 const fix=(await rows<any>(env,'SELECT * FROM vane_instrumentation_fixes WHERE id=? AND site_id=?',String(p.fixId??''),value.id))[0]
 insist(fix,'fix','Choose a fix for this site.',404)
 const proposal=(await rows<any>(env,"SELECT * FROM vane_proposals WHERE id=? AND state='approved'",fix.proposal_id))[0]
 insist(proposal,'approval',`Fix ${fix.id} is prepared and not approved yet (proposal ${fix.proposal_id}); verify it again once the owner approves that proposal in Settings.`,409)
 const payload=JSON.parse(proposal.payload_json)
 insist(proposal.command==='site.configure'&&payload.siteId===value.id,'fix','The approval must match this site.',409)
 insist(payload.version+1===value.version,'stale','Settings changed after this approval. Investigate and prepare a fresh fix.',409)
 if(door)insist((fix.verified_at!==null)===door.readExisting,'stale','The verification changed. Check the repair again.',409)
 if(fix.verified_at!==null)return {state:'verified',at:fix.verified_at}
 const stamp=await agentHistoryStamp(env,value.id)
 const draft=JSON.parse(fix.draft_json),scriptUrls=await nativeScriptUrls(env,value),current=await scan(env,actor,{siteId:value.id,pageLimit:500,pages:(draft.changes as {page:string}[]).map(c=>c.page).filter(page=>publicAddress(value.config,page))},html=>inspectPage(html,value,scriptUrls),!!door),missing:string[]=[]
 const deploy=(await rows<{at:number}>(env,"SELECT at FROM vane_annotations WHERE site_id=? AND kind IN ('deploy','release') AND at>? AND at>=? ORDER BY at DESC LIMIT 1",value.id,fix.created_at,proposal.approved_at))[0],deployed=Boolean(deploy),after=Math.max(fix.created_at,Number(proposal.approved_at),deploy?.at??0)
 if(!deployed&&!draft.selectorRepair)missing.push('A deploy or release annotation received after this fix was prepared is required.')
 for(const change of draft.changes as {page:string}[]) {
  const page=current.pages.find(p=>path(p.url)===change.page)
  if(!page?.native||page.native.scripts!==1){missing.push(`${change.page}: exactly one matching script was not observed.`);continue}
  if(draft.selectorRepair&&!page.native.selectors.some(d=>d.name===draft.selectorRepair.name&&d.target===draft.selectorRepair.after&&d.matches===1))
   missing.push(change.page+': the repaired selector must uniquely match the intended control.')
  for(const d of page.native.selectors)if(d.matches===0||d.matches===null)missing.push(`${change.page}: ${d.name} still has no usable selector.`)
  const loads=await rows<{n:number}>(env,"SELECT COUNT(*) AS n FROM vane_events WHERE site_id=? AND kind='pageview' AND path=? AND at>?",value.id,change.page,after)
  if(!loads[0]!.n)missing.push(`${change.page}: no accepted page-load payload after the change took effect.`)
 }
 for(const problem of draft.problems as Problem[])if(problem.kind==='missing-selector'&&problem.replacement) {
  if(draft.selectorRepair&&!current.pages.some(p=>path(p.url)===problem.page&&p.native?.controls.some(c=>c.selector===problem.replacement)))
   missing.push(problem.page+': the renamed control was not observed.')
  const result=await rows<{n:number}>(env,'SELECT COUNT(*) AS n FROM vane_custom_events c JOIN vane_events e ON e.id=c.page_id AND e.kind=\'pageview\' WHERE c.site_id=? AND e.site_id=? AND c.name=? AND e.path=? AND c.at>? AND e.at>?',value.id,value.id,problem.name,problem.page,after,after)
  if(!result[0]!.n)missing.push(`${problem.page}: no accepted ${problem.name} payload on a new page load after the change took effect.`)
 }
 if(current.state!=='complete')missing.push('The verification scan failed.')
 const verification=auditStatement(env,actor.id,'agent.fix.verify',value.id,`${fix.id}: ${missing.length?'not verified':'payload and page evidence observed'}`)
 const guards=[verification,...(door?[await door.check()]:[]),agentCommitGuard(env,value,stamp)]
 const roles=door?['owner','admin']:['owner']
 const evidence=door?{}:{scanId:current.id}
 if(missing.length){
  await atomic(env,actor,guards,roles,door?.write)
  return {state:'unverified',missing,...evidence}
 }
 const at=clock(),annotationId='instrumentation:'+fix.id,pr=(await rows<{pr_url:string}>(env,"SELECT pr_url FROM vane_instrumentation_prs WHERE fix_id=? AND state='published'",fix.id))[0]
 await atomic(env,actor,[...guards,statement(env,'INSERT INTO vane_guard(value) SELECT CASE WHEN EXISTS(SELECT 1 FROM vane_instrumentation_fixes WHERE id=? AND verified_at IS NULL) THEN 1 ELSE 0 END',fix.id),statement(env,'UPDATE vane_instrumentation_fixes SET verified_at=? WHERE id=? AND verified_at IS NULL',at,fix.id),statement(env,'INSERT INTO vane_guard(value) VALUES(changes())'),statement(env,"INSERT OR IGNORE INTO vane_annotations(id,site_id,day,kind,text,url,author,at) VALUES(?,?,?,'settings',?,?,?,?)",annotationId,value.id,localDay(at,value.config.timeZone??'UTC'),`Instrumentation fix verified: ${draft.changes.length} page/selector changes; approved settings, deployed page and new accepted payloads checked.`,pr?.pr_url??null,actor.id,at)],roles,door?.write)
 return {state:'verified',at,...evidence,annotationId}
}
