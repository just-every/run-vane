import { runningPair } from '../../modules/agent-door/pairing.ts'
import type { ToolContext } from '../../modules/agent-door/index.ts'
import { insist, type Env } from '../core'

export type Recheck = (ctx: ToolContext) => Promise<boolean>

// Bind a long-running read or a final write to the same running Business,
// policy sequence, agent, native sponsor and consent.
export async function businessFence(env:Env,ctx:ToolContext) {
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
 return {active,params}
}
