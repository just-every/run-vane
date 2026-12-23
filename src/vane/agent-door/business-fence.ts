import { runningPair } from '../../modules/agent-door/pairing.ts'
import type { ToolContext } from '../../modules/agent-door/index.ts'
import { insist, type Env } from '../core'
import { ownKeyCall } from './own-key'
import { ownerClaimTrust } from './trust'

export type Recheck = (ctx: ToolContext) => Promise<boolean>
/** `active` holds while the call's authority does. `revision` reads the policy revision in force from `s`, the door's state row. */
export interface Fence { active: string; params: unknown[]; revision: string }

// Bind a long-running read or a final write to the same running Business,
// policy sequence, agent, native sponsor and consent.
export async function businessFence(env:Env,ctx:ToolContext):Promise<Fence> {
 if(ownKeyCall(ctx))return ownKeyFence(env,ctx)
 const state=await env.DB.prepare(`SELECT b.rev,json_extract(s.envelope,'$.seq') AS seq
  FROM bs_settings b,agent_door_state s WHERE b.singleton=1 AND s.id=1 AND ${runningPair} AND s.local_paused=0
  AND json_extract(s.envelope,'$.paused')=0`).first<{rev:number;seq:number}>()
 insist(state&&ctx.consent,'agents_paused','A running Business and current consent are required.',403)
 const active=`
   EXISTS(SELECT 1 FROM agent_door_agents WHERE id=? AND sponsor=? AND revoked=0)
   AND ${runningPair}
   AND EXISTS(SELECT 1 FROM bs_settings WHERE singleton=1 AND stopped=0 AND rev=?)
   AND EXISTS(SELECT 1 FROM agent_door_state WHERE id=1 AND local_paused=0
    AND json_extract(envelope,'$.seq')=? AND json_extract(envelope,'$.paused')=0
    AND json_extract(envelope,'$.exp')>unixepoch()
    AND NOT EXISTS(SELECT 1 FROM json_each(envelope,'$.revoked.agents') WHERE value=?)
    AND NOT EXISTS(SELECT 1 FROM json_each(envelope,'$.revoked.consents') WHERE value=?))`
 const params=[ctx.agent.id,ctx.person.id,state.rev,state.seq,ctx.agent.id,ctx.consent]
 return {active,params,revision:"json_extract(s.envelope,'$.revision')"}
}

// An owner's own key has no Business and no consent behind it. Bind to the key,
// to the access its owner had when making it, to Pause and to the policy in force.
// An approved request can run after the key's end date. Stop still ends it.
async function ownKeyFence(env:Env,ctx:ToolContext):Promise<Fence> {
 const paired=ownerClaimTrust(env)!==null
 const state=await env.DB.prepare(`SELECT local_revision AS revision,json_extract(envelope,'$.seq') AS seq
  FROM agent_door_state WHERE id=1`).first<{revision:number;seq:number|null}>()
 // Without a Business configured an old envelope decides nothing, as in the door.
 const signed=paired?`AND json_extract(envelope,'$.paused') IS NOT 1
    AND NOT EXISTS(SELECT 1 FROM json_each(envelope,'$.revoked.agents') WHERE value=?)`:''
 const active=`
   EXISTS(SELECT 1 FROM agent_door_installer_grants g JOIN oa_operators o ON o.id=g.sponsor
    WHERE g.agent=? AND g.sponsor=? AND g.revoked_at IS NULL AND (? OR g.expires_at>unixepoch('subsec')*1000)
    AND o.status='active' AND o.role='owner' AND CAST(o.version AS TEXT)=g.kid)
   AND EXISTS(SELECT 1 FROM agent_door_agents WHERE id=? AND sponsor=? AND revoked=0)
   AND COALESCE((SELECT local_paused=0 AND local_revision=? AND json_extract(envelope,'$.seq') IS ?
    ${signed} FROM agent_door_state WHERE id=1),1)`
 const params=[ctx.agent.id,ctx.person.id,ctx.approvers.length?1:0,ctx.agent.id,ctx.person.id,
  state?.revision??0,state?.seq??null,...paired?[ctx.agent.id]:[]]
 insist(await env.DB.prepare('SELECT 1 WHERE '+active).bind(...params).first(),
  'agents_paused','Agents are paused or this key no longer works.',403)
 return {active,params,revision:paired?"json_extract(s.envelope,'$.revision')":'COALESCE(s.local_revision,0)'}
}
