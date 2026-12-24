import type { Session } from '../../modules/operator-auth/index.mjs'
import { insist, rows, statement, uid, VaneError, type Env } from '../core'
import { deploymentProof as proof, fromDeployment, proofArgs } from './deployment'
import { verifyTotp } from './totp'
import { securityPage } from './page'

// Only a fresh deployment-custody `rer signin` grant opens this recovery door.
// A normal owner session, email link, owner key or SCIM credential is insufficient.
export async function ownerBreakGlass(request:Request,env:Env,session:Session):Promise<Response> {
 const now=Date.now(),args=proofArgs(session,now)
 insist(await fromDeployment(env,session),'recovery_proof','Use a fresh rer signin owner link from the deployment to recover from an identity-provider outage.',403)
 const enrolled=Boolean((await rows(env,'SELECT 1 FROM vane_totp_credentials WHERE operator_id=?',session.operator.id)).length)
 // Needed by everybody, or by this owner whose lost one was reset (lost-step.ts).
 // A row beside an authenticator is spent: release 0.1.57 sets one up without removing it.
 const reset='EXISTS(SELECT 1 FROM vane_second_step_resets r WHERE r.operator_id=? AND NOT EXISTS(SELECT 1 FROM vane_totp_credentials c WHERE c.operator_id=r.operator_id))'
 const secondRequired=(await rows(env,`SELECT 1 WHERE EXISTS(SELECT 1 FROM vane_security_policy WHERE singleton=1 AND require_second=1) OR ${reset}`,session.operator.id)).length>0
 // An owner without one sets it up in this same session, then comes back here.
 if(request.method==='GET'&&secondRequired&&!enrolled)return new Response(null,{status:303,headers:{location:'/auth/security/enroll','cache-control':'no-store'}})
 insist(!secondRequired||enrolled,'recovery_factor','Set up your authenticator first, at /auth/security/enroll.',403)
 const verified=Boolean((await rows(env,'SELECT 1 FROM vane_second_step_sessions WHERE session_id=? AND operator_id=?',session.id,session.operator.id)).length)
 if(request.method==='GET')return securityPage({mode:'break-glass',factor:enrolled&&!verified})
 insist(request.method==='POST','method','Use POST.',405)
 insist(request.headers.get('origin')===env.AUTH_ORIGIN&&request.headers.get('sec-fetch-site')!=='cross-site','origin',`Send this from ${env.AUTH_ORIGIN} in a signed-in browser; cross-site requests and agents are refused here.`,403)
 const text=await request.text();insist(text.length<=4096,'size','The request is too large.',413)
 const input=(request.headers.get('content-type')??'').startsWith('application/json')?JSON.parse(text):Object.fromEntries(new URLSearchParams(text))
 insist(input.confirm==='disable-sso','confirmation','Confirm the identity-provider outage recovery.')
 if(enrolled&&!verified)try {await verifyTotp(env,session.operator.id,session.id,String(input.code??''))}catch(error) {
  if(error instanceof VaneError)return securityPage({mode:'break-glass',factor:true,error:error.message,status:error.status})
  throw error
 }
 // The audit and policy change share both a transaction and the live owner proof.
 await env.DB.batch([
  statement(env,`INSERT INTO vane_audit(id,at,actor,action,subject,detail) SELECT ?,?,?,'security.break-glass','installation','Owner disabled SSO during identity-provider outage; authenticator policy preserved' WHERE ${proof} AND NOT ${reset} AND EXISTS(SELECT 1 FROM vane_security_policy WHERE singleton=1 AND require_sso=1)`,uid(),now,session.operator.id,...args,session.operator.id),
  statement(env,`UPDATE vane_security_policy SET require_sso=0 WHERE singleton=1 AND require_sso=1 AND ${proof} AND NOT ${reset}`,...args,session.operator.id),
 ])
 return new Response(null,{status:303,headers:{location:'/auth/security','cache-control':'no-store'}})
}
