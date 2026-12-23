import { insist, type Config } from './core'
import { goalMatches } from './goals'
// COLLECT-002: every page is collected; what is stored is decided here, before storage.
// A path segment (percent-decoded) is replaced when it looks personal or unique:
//   :email   it contains @
//   :uuid    it is a UUID (8-4-4-4-12 hexadecimal digits)
//   :number  it contains a run of 6 or more digits (order, account and phone numbers)
//   :token   it is 16 or more characters of letters, digits and - _ . = with a digit, where no part
//            between - _ . is a word of 3 or more letters only (so slugs such as top-10-brews-2024 stay)
// The owner's rewrite rules then run in order and the first match wins: /orders/* = /orders/:id.
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
function segment(raw:string):string {
 let value=raw;try{value=decodeURIComponent(raw)}catch{}
 if(value.includes('@'))return ':email';
 if(UUID.test(value))return ':uuid';
 if(/\d{6,}/.test(value))return ':number';
 if(value.length>=16&&/^[A-Za-z0-9_.=-]+$/.test(value)&&/\d/.test(value)&&!value.split(/[-_.]/).some(part=>/^[A-Za-z]{3,}$/.test(part)))return ':token';
 return raw;
}
export function redactPath(path:string):string { return path.split('/').map(segment).join('/') }
export function publicPath(path: string) {
  return /^\/[A-Za-z0-9_./:-]{0,199}$/.test(path) && redactPath(path) === path &&
    !path.includes('//') && !path.split('/').some(segment => segment === '.' || segment === '..')
}

export function publicSearchPath(path: string) {
  return publicPath(path) && !/:|www\.|\d[\d.-]{5,}\d/i.test(path)
}

export function storedPath(config:Config,path:string):string {
 const redacted=redactPath(path);
 return (config.rewrites??[]).find(rule=>goalMatches(rule.from,redacted))?.to??redacted;
}
// A stored path Vane may request from the site itself. A redacted or rewritten path is a label rather than an address.
// One the owner has since excluded or rewritten is no longer read. A short code, such as /invite/x7Kp9Q or
// /join/ref-kqzwpf12, can be one person's link although it is too short to redact. A digit between letters, digits
// around letters, mixed case with a digit or five consonants in a row mark one. Losing an ordinary page to this rule
// only leaves it uninspected, and the answer counts it.
const code=(s:string)=>s.length>=6&&(/\d\D+\d|[a-z]\d+[a-z]|[b-df-hj-np-tv-xz]{5}/i.test(s)||/\d/.test(s)&&/[a-z]/.test(s)&&/[A-Z]/.test(s))
const coded=(s:string)=>{const parts=s.split(/[-_.]/);return parts.some(code)||code(s)&&!parts.some(part=>/^[A-Za-z]{3,}$/.test(part))}
/** The path of an address in an answer. A segment that looks like a private code, a session or a number is only labelled. */
export const namedPath=(path:string)=>redactPath(path.split('/').map(s=>s.split(';')[0]).join('/')).split('/').map(s=>{
 if(/^:[a-z]+$/.test(s))return s
 let text=s;try{text=decodeURIComponent(s)}catch{}
 text=withoutDates(text)
 return /^[\p{L}\p{M}\p{N}_.~+ -]*$/u.test(text)&&!coded(text)&&!/\d[\d\s.-]{5,}\d/.test(text)?s:':code'
}).join('/')
export function publicAddress(config:Config,path:string) {
 return publicSearchPath(path)&&storedPath(config,path)===path&&!config.rewrites?.some(rule=>rule.to===path)&&pathAllowed(config,path)&&!path.split('/').some(coded)
}
// The include list is optional (empty: every path); an excluded path is never collected.
export const pathAllowed=(config:Config,path:string)=>((config.paths??[]).length===0||config.paths.some(p=>goalMatches(p,path)))&&!(config.excludePaths??[]).some(p=>goalMatches(p,path))

/** A label on one line, in the order it is written: line breaks, control characters and direction overrides become a space. */
export const oneLine=(text:string)=>text.replace(/[\p{Cc}\u2028\u2029\u202a-\u202e\u2066-\u2069]+/gu,' ')
// Kept query values (UTM fields, ref/source, owner-allowed keys) are put on one line, trimmed and cut to 100 characters;
// a value that looks personal (an email address, a phone or account number, a web address) is dropped.
export function keptValue(value:unknown):string|null {
 if(typeof value!=='string')return null;
 const text=oneLine(value).trim().slice(0,100);
 return !text||/@|\d[\d\s().-]{5,}\d|https?:|www\./i.test(text)?null:text;
}
// A link's author writes its tags (the UTM fields, ref and source), so a tag may also hold a date or a hexadecimal
// label, which the phone rule above would take for a number. Set those aside, then apply that rule to the rest. Eight
// bare digits count as a hexadecimal label; with a +, a separator beside more digits, or any other length they do not.
const DATE=/(?<![\d+])(?:20\d\d([-._])(?:0[1-9]|1[0-2])\1(?:0[1-9]|[12]\d|3[01])|(?:0[1-9]|[12]\d|3[01])([-._])(?:0[1-9]|[12]\d|3[01])(?:\2)20\d\d)(?!\d)/g
const DIGITS=/(?<![A-Za-z0-9+]|[+\d][\s().-]+)\d{8}(?![A-Za-z0-9]|[\s().-]+\d)/g
const HEX=/(?<![A-Za-z0-9])(?![a-f]?\d{9,15}[a-f]?(?![A-Za-z0-9]))(?=\d*[a-f])[0-9a-f]{8,64}(?![A-Za-z0-9])/gi
/** A label without the dates in it, so that the phone rule reads only what is left. A month such as 2025-03 counts as a date. */
export const withoutDates=(text:string)=>text.replace(DATE,'x').replace(/(?<![\d+])20\d\d[-./](?:0[1-9]|1[0-2])(?![\d.-]*\d)/g,'x').replace(DIGITS,'x')
export function keptTag(value:unknown):string|null {
 if(typeof value!=='string')return null;
 const text=oneLine(value).trim().slice(0,100);
 return text&&keptValue(text.replace(DATE,'x').replace(DIGITS,'x').replace(HEX,'x'))!==null?text:null;
}
/** Whether an agent may read a stored tag: one collection would keep, with no UUID, long number or long token in it. */
export function publicTag(tag:string):boolean {
 const rest=tag.replace(DATE,'x').replace(DIGITS,'x').replace(HEX,label=>label.length<16?'x':label);
 return keptTag(tag)===tag&&!tag.split('/').some(part=>UUID.test(part))&&redactPath(rest)===rest;
}
// A visit's source: utm_source, else the ref or source parameter, else the referring hostname, else direct.
// A referrer on one of the site's own hostnames is an internal navigation, so it counts as direct.
export function visitSource(utmSource:string|null,ref:string|null,referrer:unknown,own:string[]):string {
 if(utmSource)return utmSource;
 if(ref)return ref;
 const host=typeof referrer==='string'?referrer.toLowerCase():'';
 return (/^(?:[a-z0-9-]+\.)+[a-z0-9-]{2,63}$/.test(host)||/^android-app:\/\/[a-z0-9._]{1,200}$/.test(host))&&host.length<=253&&!own.includes(host)?host:'direct';
}
export const hostOf=(origin:string)=>new URL(origin).hostname.toLowerCase()
// DNS labels only, including punycode. Require a letter in the last label to exclude IP literals.
export const REFERRER_HOST=/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*(?=[a-z0-9-]*[a-z])[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i
export function cleanRules(input:unknown):{from:string,to:string}[] {
 const lines=Array.isArray(input)?input.map((rule:any)=>typeof rule==='string'?rule:`${rule?.from}=${rule?.to}`):String(input??'').split('\n').map(x=>x.trim()).filter(Boolean);
 insist(lines.length<=20,'rewrites','Use at most 20 rewrite rules.');
 return lines.map(line=>{const [from,to]=line.split('=').map(x=>x.trim());insist(/^\/[A-Za-z0-9_\-/*.:]{0,119}$/.test(from??'')&&/^\/[A-Za-z0-9_\-/.:]{0,119}$/.test(to??''),'rewrites','Write each rewrite rule as /orders/*=/orders/:id, one per line.');return {from:from!,to:to!}});
}
