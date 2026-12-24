import { atomic, insist, rows, statement, uid, type Actor, type Env } from './core'
import { auditSql } from './audit'
import { operatorAuth } from '../auth.server'
import { operatorMail } from '../mail.server.mjs'
import { installedTheme } from './installed-brand'
import { escape } from './views/html'
// Somebody without access, and how the owner lets them in again. Base decides the way: a person who had joined is
// reactivated and signs in as before; one whose invitation was cancelled, or whom a restore holds out, accepts a new one.
export interface Inactive { id:string; email:string; name:string; role:string; needsInvite:number; waiting:number; directory:number; held:string }
export type LetIn = 'invited'|'active'|'already'
export const ONLY_OWNER='Somebody with this address was on the team or invited, and has no access now. Only the owner can let them in again, on the Team page.'
type Sql = [sql:string,params:unknown[]]
// `waiting`: a restore holds this person out and keeps their sites, so the team lists them (team in src/vane/team.ts).
const INACTIVE=`SELECT * FROM (SELECT o.id,o.email,COALESCE(NULLIF(o.display_name,''),o.email) AS name,o.role,c.operator_id IS NOT NULL AS needsInvite,
 c.operator_id IS NOT NULL AND g.operator_id IS NOT NULL AND g.site_ids IS NOT '[]' AS waiting,g.granted_by IS 'scim' AS directory,json_array(g.site_ids,g.granted_at) AS held
 FROM oa_operators o LEFT JOIN vane_grants g ON g.operator_id=o.id LEFT JOIN oa_invitation_cancellations c ON c.operator_id=o.id WHERE o.status='inactive' AND o.role!='owner')`
export const inactive=async(env:Env,by:'id'|'email',value:string)=>(await rows<Inactive>(env,`${INACTIVE} WHERE ${by}=?`,value))[0]
/** The people the owner can let in again; nobody else is told who left. */
export const removedPeople=async(env:Env,actor:Actor)=>actor.access==='owner'?rows<Inactive>(env,`${INACTIVE} WHERE NOT waiting ORDER BY name COLLATE NOCASE,id`):undefined
/** What ends with a person's access and never comes back with it. */
export const forget=(id:string):Sql[]=>[
 ['DELETE FROM vane_agency_members WHERE operator_id=?',[id]],
 ['DELETE FROM vane_push_subscriptions WHERE operator_id=?',[id]],
 ['DELETE FROM vane_second_step_sessions WHERE operator_id=?',[id]],
 ['DELETE FROM vane_report_subscriptions WHERE operator_id=?',[id]],
 ['UPDATE vane_api_keys SET revoked_at=? WHERE created_by=? AND revoked_at IS NULL',[Date.now(),id]],
 // An agent acts for one person for good, with a credential that can outlast the removal by a day. A new one is connected after.
 ['UPDATE agent_door_agents SET revoked=1 WHERE sponsor=? AND revoked=0',[id]],
]
export async function letIn(env:Env,actor:Actor,request:Request,found:Inactive,wanted:{name:string;role:'admin'|'member';grant:Sql;detail:string}):Promise<{mailed:boolean;letIn:LetIn}> {
 const {role,grant,detail}=wanted
 insist(actor.access==='owner'||found.needsInvite&&found.role===role,'owner_restores_access',ONLY_OWNER,403)
 // Base invites somebody again only in the role they had.
 if(found.needsInvite&&found.role!==role)await atomic(env,actor,[statement(env,"UPDATE oa_operators SET role=? WHERE id=? AND status='inactive' AND role!='owner'",role,found.id)])
 // In the transaction that lets the person in, and only while their access is still as it was read: the second of two
 // simultaneous requests finds it changed and does nothing, not even a second email.
 let wrote=false
 const record=auditSql(actor.id,found.waiting?'team.invite':'team.readmit',found.id,detail),auth=operatorAuth(env,()=>{wrote=true;return [
  ['DELETE FROM vane_guard',[]],
  ['INSERT INTO vane_guard(value) SELECT COALESCE((SELECT json_array(site_ids,granted_at) FROM vane_grants WHERE operator_id=?),json_array(NULL,NULL))=?',[found.id,found.held]],
  ...(found.waiting?[]:forget(found.id)),grant,
  ...(found.needsInvite?[]:[["UPDATE oa_operators SET role=? WHERE id=? AND role NOT IN ('owner',?)",[role,found.id,role]] as Sql]),
  [record.sql,record.params],['DELETE FROM vane_guard',[]],
 ]})
 let mailed=true
 try {
  if(found.needsInvite)mailed=(await auth.invite(request,{email:found.email,role,displayName:wanted.name||found.name}) as {delivery?:string}).delivery!=='failed'
  else await auth.setOperatorStatus(request,found.id,'active')
 } catch(error) {
  if((error as {code?:string}).code==='mail_unavailable')mailed=false
  else if((await rows(env,"SELECT 1 FROM oa_operators WHERE id=? AND status!='inactive'",found.id)).length)wrote=false
  else throw error
 }
 if(!wrote)return {mailed:true,letIn:'already'}
 return found.needsInvite?{mailed,letIn:'invited'}:{mailed:await tell(env,found.email),letIn:'active'}
}
// Reactivation sends nothing of its own. This mail carries no link that signs anybody in: they prove the mailbox at sign-in.
async function tell(env:Env,to:string) {
 const link=new URL('/signin',env.AUTH_ORIGIN).href,product=installedTheme.productName,text=`You have access to ${product} again. Sign in with this email address.`
 try {
  const sent=await operatorMail(env)?.send({deliveryId:uid(),from:env.MAIL_FROM!,to:[to],subject:`You can sign in to ${product} again`,text:`${text}\n\nSign in: ${link}`,html:`<!doctype html><html><body><p>${escape(text)}</p><p><a href="${escape(link)}">Sign in</a></p></body></html>`,headers:{'Auto-Submitted':'auto-generated'}})
  return ['accepted','uncertain','development'].includes(sent?.status??'')
 } catch {return false}
}
/** What the page says after an invitation, on the team page and the agency page alike. */
export function inviteNotice(env:Env,{mailed,letIn}:{mailed:boolean;letIn?:LetIn}):string {
 if(letIn==='already')return 'Nothing changed: this person was already let in.'
 const local='This local installation sends no email: they sign in on this computer through rer dev --as THEIR_EMAIL.',back='They are on the team again, with the role and sites you chose now.'
 if(letIn==='active')return !mailed?`${back} The email telling them could not be sent. Check the mail settings, because signing in needs an email too, then tell them to sign in at ${new URL('/signin',env.AUTH_ORIGIN).href}.`:env.MAIL_PROVIDER==='development'?`${back} ${local}`:`${back} We emailed them that they can sign in.`
 return !mailed?'The invitation email could not be sent. Check the mail settings, then invite this person again.':env.MAIL_PROVIDER==='development'?`Invited. ${local}`:'Invitation sent.'
}
