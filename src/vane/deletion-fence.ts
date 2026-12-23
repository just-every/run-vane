import { createPortability } from '@runeditrun/rer/modules/portability'
import type { Env } from './core'
import type { D1Sql } from '../modules/import-kit/src/d1/types'

// Installation-local sign-in authority is outside analytics custody. Its
// operator FKs must not enter a catalogue that excludes native identity.
const portability=(env:Env)=>createPortability({db:env.DB,policy:{product:'analytics/vane',excludeTables:['vane_instrumentation_github','vane_instrumentation_prs','vane_agent_evidence_keys','vane_security_%','vane_totp_%','vane_second_step_%','vane_saml_%','vane_scim_%']}});
const sqlOf=(prepared:unknown[]):D1Sql[]=>prepared.map(item=>{const value=item as {statement:string;params:unknown[]};if(typeof value.statement!=='string'||!Array.isArray(value.params))throw new Error('Invalid D1 statement adapter');return {sql:value.statement,params:value.params}});

/** Commit Base's archive checkpoint with native and import-custody deletion. */
export async function deletionFence(env:Env):Promise<D1Sql[]> {
 const service=await portability(env);
 return sqlOf([...await service.redactionStatements(),...await service.invalidateTransfersStatements()]);
}
/** An archive transfer keeps its rows staged in the database, a finished restore's included; they hold what is erased. */
export async function stagedArchives(env:Env):Promise<D1Sql[]> {
 return sqlOf(await (await portability(env)).invalidateTransfersStatements());
}
