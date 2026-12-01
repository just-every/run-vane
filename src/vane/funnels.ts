import { insist, type Env } from './core'
import { funnelLoads, type FunnelLoad as Load } from './funnel-loads'
import { goalApplies } from './goals'
import { compareOnwardPaths, onwardPath } from './journeys'
// CONV-005: funnels of 2 to 8 ordered steps within one visit, or explicitly across visits for consented identities. A step is a page path or pattern with the goals' meaning
// (* within one segment, ** across them, optionally hostname-scoped), goal:<name> (a page load that reached that
// goal) or event:<name>, optionally with one property condition as event:<name>[key=value] (CONV-002). A visit enters at its first matching page load or custom event, and reaches step k at its first later
// matching page load or custom event. Custom events retain arrival order on the same page. Each step shows the visits reaching it, the share of entrants, the share of the step before, the
// drop-off (visits that reached it but not the next step) and the median time from the step before, in seconds.
export interface Funnel { name:string; steps:string[]; crossVisit?:boolean }
const STEP=/^(?:goal:[a-z][a-z0-9-]{0,39}|event:[A-Za-z0-9 _.-]{1,60}(?:\[[a-z0-9_-]{1,40}=[^\]\n>]{1,100}\])?|(?:[a-z0-9-]+(?:\.[a-z0-9-]+)+)?\/[a-z0-9_\-/*.:]{0,119})$/
export function cleanFunnels(input:unknown,goals:string[]):Funnel[] {
 const list=Array.isArray(input)?input.map((f:any)=>({name:String(f?.name??''),steps:Array.isArray(f?.steps)?f.steps.map(String):[],...(f?.crossVisit===true?{crossVisit:true}:{})})):String(input??'').split('\n').map(l=>l.trim()).filter(Boolean).map(line=>{const at=line.indexOf('=');const name=at>0?line.slice(0,at).trim():'';return {name:name.replace(/@visitor$/,''),steps:line.slice(at+1).split('>').map(s=>s.trim()).filter(Boolean),...(name.endsWith('@visitor')?{crossVisit:true}:{})}})
 insist(list.length<=10&&new Set(list.map(f=>f.name)).size===list.length&&list.every(f=>/^[a-z][a-z0-9-]{0,39}$/.test(f.name)&&f.steps.length>=2&&f.steps.length<=8&&f.steps.every((s:string)=>(s.startsWith('goal:')?goals.includes(s.slice(5)):STEP.test(s)))),'funnels','Write each funnel as checkout=/product/* > /cart > /checkout > goal:purchase: 2 to 8 steps, each a page path or pattern, goal:<goal name> or event:<event name>, optionally event:<event name>[property=value]; at most 10 funnels.')
 return list
}
// CONV-002: event:Signup is a page load with that custom event, and event:Signup[plan=pro] one whose Signup has plan=pro.
// An event happens on a page, so an event step may be reached on the page load of the step before it.
const eventStep=(step:string)=>{const m=step.match(/^event:([^[]+)(?:\[([^=]+)=(.*)\])?$/)!;return {name:m[1]!.trim(),key:m[2],value:m[3]}}
const matches=(step:string,load:Load)=>{if(step.startsWith('event:')){const e=eventStep(step);return load.custom.some(c=>c.name===e.name&&(e.key===undefined||c.props[e.key]===e.value))}return step.startsWith('goal:')?load.goals.includes(step.slice(5)):!load.event&&goalApplies(step,load.hostname,load.path)}
const median=(xs:number[])=>{if(!xs.length)return null;const s=[...xs].sort((a,b)=>a-b),m=s.length>>1;return Math.round((s.length%2?s[m]!:(s[m-1]!+s[m]!)/2)/1000)}
const share=(part:number,whole:number)=>whole?Math.round(part/whole*1000)/10:null
function* nextPages(loads:Load[],anchor:Load) {
 for(const load of loads){
  if(!load.event&&load.visitKey===anchor.visitKey&&load.pageOrder>anchor.pageOrder)yield load.path
 }
}

function walk(funnel:Funnel,all:Load[][],dropOffStep?:number) {
 const reached=funnel.steps.map(()=>0),gaps:number[][]=funnel.steps.map(()=>[]),pages=funnel.steps.map(()=>new Map<string,number>())
 const dropOffPaths:string[][]=[]
 for(const loads of all){
  let index=-1,previous=0
  for(const [k,step] of funnel.steps.entries()){
   const i=loads.findIndex((load,j)=>j>index&&matches(step,load))
   if(i<0){
    // A failed match immediately after the selected step means this entrant dropped off.
    if(k===dropOffStep){
     const anchor=loads[index]!
     dropOffPaths.push(onwardPath(anchor.path,nextPages(loads,anchor)))
    }
    break
   }
   const load=loads[i]!
   reached[k]!++
   if(k)gaps[k]!.push(load.at-previous)
   pages[k]!.set(load.path,(pages[k]!.get(load.path)??0)+1)
   index=i
   previous=load.at
  }
 }
 return {reached,gaps,pages,dropOffPaths}
}

export async function funnelReport(env:Env,scope:string,range:{from:string,to:string},compared:{from:string,to:string},events:string,funnels:Funnel[],comparedEvents=events,selection?:{name:string|null,step:string|null}) {
 const selected=funnels.find(f=>f.name===selection?.name),step=Number(selection?.step)
 const dropOffStep=selected&&Number.isInteger(step)&&step>=1&&step<selected.steps.length?step:undefined
 if(!funnels.length)return {funnels:[],dropOffJourney:null}
 const [now,then,crossNow,crossThen]=await Promise.all([funnelLoads(env,scope,range.from,range.to,events),funnelLoads(env,scope,compared.from,compared.to,comparedEvents),funnels.some(f=>f.crossVisit)?funnelLoads(env,scope,range.from,range.to,events,true):Promise.resolve([]),funnels.some(f=>f.crossVisit)?funnelLoads(env,scope,compared.from,compared.to,comparedEvents,true):Promise.resolve([])])
 let dropOffJourney=null
 const reports=[]
 for(const funnel of funnels){
  const drillStep=funnel===selected?dropOffStep:undefined
  const a=walk(funnel,funnel.crossVisit?crossNow:now,drillStep),b=walk(funnel,funnel.crossVisit?crossThen:then,drillStep)
  if(drillStep!==undefined){
   dropOffJourney={
    name:funnel.name,step:drillStep,label:funnel.steps[drillStep-1]!,nextLabel:funnel.steps[drillStep]!,
    crossVisit:funnel.crossVisit===true,visits:a.dropOffPaths.length,
    next:compareOnwardPaths(a.dropOffPaths,b.dropOffPaths)
   }
  }
  reports.push({name:funnel.name,crossVisit:funnel.crossVisit===true,entrants:a.reached[0]!,steps:funnel.steps.map((step,k)=>({step:k+1,label:step,visits:a.reached[k]!,previous:b.reached[k]!,conversionRate:share(a.reached[k]!,a.reached[0]!),stepRate:k?share(a.reached[k]!,a.reached[k-1]!):null,dropOff:k<funnel.steps.length-1?a.reached[k]!-a.reached[k+1]!:null,medianSeconds:k?median(a.gaps[k]!):null,journey:[...a.pages[k]!.entries()].sort((x,y)=>y[1]-x[1]||x[0].localeCompare(y[0]))[0]?.[0]??null}))})
 }
 return {funnels:reports,dropOffJourney}
}
