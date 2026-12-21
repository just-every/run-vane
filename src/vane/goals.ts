// A 1,000-page collection batch can also match 30 recovered custom goals.
// See docs/goal-capacity.md for the measured cost of 80,000 goal writes.
export const PAGE_SCROLL_LIMIT = 50

// CONV-001: a goal path is exact (/thanks) or a wildcard pattern with Plausible's meaning, so imported
// Plausible goals (IMPORT-008) behave identically: * matches within one path segment and ** across /.
// /thanks/* matches /thanks/pro but not /thanks/pro/annual; /thanks** matches /thanks and everything below it.
// The regular expression a wildcard pattern stands for; report filters run it on the linear-time matcher (segments.ts).
export function goalSource(pattern:string):string {
 const escaped=(part:string)=>part.replace(/[.+?^${}()|[\]\\]/g,'\\$&');
 return '^'+pattern.split('**').map(part=>part.split('*').map(escaped).join('[^/]*')).join('.*')+'$';
}
// A site that serves /contact/ and a goal written /contact are the same page: a trailing slash never separates them (the root stays /).
const unslashed=(p:string)=>p.length>1&&p.endsWith('/')?p.slice(0,-1):p;
export function goalMatches(pattern:string,path:string):boolean {
 if(!pattern.includes('*'))return pattern===path||unslashed(pattern)===unslashed(path);
 return new RegExp(goalSource(pattern)).test(path);
}
// DASH-013: a goal may be scoped to one hostname by prefixing it, as in blog.example.com/thanks; it then
// converts only on that hostname. Rows without a hostname (imported history) never meet a scoped goal.
export function goalApplies(goal:string,hostname:string|null|undefined,path:string):boolean {
 if(goal.startsWith('/'))return goalMatches(goal,path);
 const at=goal.indexOf('/');
 return Boolean(hostname)&&goal.slice(0,at)===hostname&&goalMatches(goal.slice(at),path);
}
export const goalPath=(goal:string)=>goal.startsWith('/')?goal:goal.slice(goal.indexOf('/'))
