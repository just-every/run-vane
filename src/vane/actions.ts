import { role, site, uid, type Actor, type Env } from './core'
import { prepare, decide } from './commands'
import { expireBefore } from './movein/index'
import { apply, auditSql, restoreHistory, undo } from './audit'
import { jsonValue } from './input'
import { deletionFence } from './deletion-fence'
import { verifyInstallation } from './install-check'
import { clock } from './clock'
import { importSite } from './transfer'
import { retentionCutoff } from './retention'
import { localDay } from './visitors'
import { addLaunch, addNote, deleteLaunch, deleteNote } from './annotations'
import { createHook, revokeHook } from './annotation-door'
import { createGithubKey, revokeGithubKey } from './github-releases'
import { deleteSegment } from './segments'
import { createShareLink, revokeShareLink } from './share'
import { prepareMetroNames } from './metro-names'
import { typedSite } from './website-input'
export async function action(env:Env,actor:Actor,p:any):Promise<{siteId?:string;notice:string;section?:string;secret?:string;sharePath?:string;continueImport?:boolean}> {
 let siteId=p.siteId;
 switch(p.operation) {
  case 'site.prepare': await prepare(env,actor,'site.create',typedSite(p,true),'app');return {notice:'Site prepared. Approve it below to add it.',section:'approvals'};
  case 'config.prepare': await prepare(env,actor,'site.configure',typedSite(p,false),'app');return {siteId,notice:'Settings prepared for approval.',section:'approvals'};
  case 'site.delete.prepare': await prepare(env,actor,'site.delete',p,'app');return {siteId,notice:'Site deletion prepared. Review the permanent deletion before approving.',section:'approvals'};
  case 'site.import': {const result=await importSite(env,actor,jsonValue(p.archive));return {siteId:result.siteId,notice:'Site transferred with its history.'};}
  case 'history.erase.prepare': await prepare(env,actor,'history.erase',p,'app');return {siteId,notice:'Erasure prepared. Review the permanent deletion before approving.',section:'approvals'};
  case 'proposal.approve': case 'proposal.reject': { const result=await decide(env,actor,p.id,p.operation==='proposal.approve');if(result.state==='approved'&&'command' in result&&result.command==='site.create')return {siteId:result.siteId,notice:'Site added. Put the script below on every page of the site; the first visit then shows here.'};return {siteId:result.siteId,notice:result.state==='approved'?'Change approved and applied.':'Proposal rejected.',section:'approvals'}; }
  case 'history.restore':await restoreHistory(env,actor,jsonValue(p.archive),p.journal?jsonValue(p.journal):undefined);return {notice:'History restored. Your sign-in account is unchanged.'};
  case 'import.apply': {const result=await apply(env,actor,{siteId,document:jsonValue(p.document),fingerprint:p.fingerprint});return {siteId,continueImport:!result.complete,notice:result.complete?'Import applied. Approval and journal recorded.':'Import saved. Apply the same reviewed document again to continue.',section:'history'};}
  case 'import.undo': {const result=await undo(env,actor,{siteId,jobId:p.jobId});return {siteId,notice:result.complete?'Import undone. The journal remains.':'Undo is in progress. Repeat to finish.',section:'history'};}
  case 'install.verify': {const result=await verifyInstallation(env,actor,siteId,p.path);return {siteId,notice:result.message,section:'settings'};}
  case 'history.retention': {
   role(actor);const value=await site(env,siteId),at=clock(),cutoff=retentionCutoff(value.config,localDay(at,value.config.timeZone??'UTC'));
   if(cutoff===null)return {siteId,notice:'This site keeps its events for as long as the installation exists, so retention erased nothing.',section:'history'};
   const result=await expireBefore(env,actor,siteId,cutoff,[...await deletionFence(env),{sql:'DELETE FROM vane_agent_work WHERE site_id=? AND from_day<?',params:[siteId,cutoff]},{sql:'DELETE FROM vane_movement_investigations WHERE site_id=? AND (from_day<? OR compared_from<?)',params:[siteId,cutoff,cutoff]},{sql:'DELETE FROM vane_agent_evidence WHERE site_id=? AND day<?',params:[siteId,cutoff]},{sql:'DELETE FROM vane_instrumentation_prs WHERE site_id=? AND fix_id IN (SELECT f.id FROM vane_instrumentation_fixes f JOIN vane_instrumentation_runs r ON r.id=f.run_id WHERE f.site_id=? AND r.from_day<?)',params:[siteId,siteId,cutoff]},{sql:'DELETE FROM vane_instrumentation_fixes WHERE site_id=? AND run_id IN (SELECT id FROM vane_instrumentation_runs WHERE site_id=? AND from_day<?)',params:[siteId,siteId,cutoff]},{sql:'DELETE FROM vane_instrumentation_runs WHERE site_id=? AND from_day<?',params:[siteId,cutoff]},...['vane_checkout_orders','vane_bing_rows','vane_search_rows','vane_search_days'].map(table=>({sql:`DELETE FROM ${table} WHERE site_id=? AND day<?`,params:[siteId,cutoff]})),{sql:'DELETE FROM vane_events WHERE site_id=? AND day<?',params:[siteId,cutoff]},{sql:'DELETE FROM vane_signals WHERE site_id=? AND day<?',params:[siteId,cutoff]},{sql:'DELETE FROM vane_exclusions WHERE site_id=? AND day<?',params:[siteId,cutoff]},{sql:'DELETE FROM vane_auto_events WHERE site_id=? AND day<?',params:[siteId,cutoff]},{sql:'DELETE FROM vane_custom_events WHERE site_id=? AND day<?',params:[siteId,cutoff]},{sql:'DELETE FROM vane_event_props WHERE site_id=? AND day<?',params:[siteId,cutoff]},{sql:'DELETE FROM vane_ecommerce_lines WHERE site_id=? AND day<?',params:[siteId,cutoff]},{sql:'DELETE FROM vane_exposures WHERE site_id=? AND day<?',params:[siteId,cutoff]},auditSql(actor.id,'history.retention',siteId,`before ${cutoff}`),{sql:'INSERT OR IGNORE INTO vane_deletions(id,site_id,before_day,at,actor,reason) VALUES(?,?,?,?,?,?)',params:['retention:'+siteId+':'+cutoff,siteId,cutoff,at,actor.id,'retention']}]);
   return {siteId,notice:result.complete?'Retention applied. Older events are erased and the deletion journal is recorded.':`${result.remaining} imported events remain to expire. Apply retention again to continue.`,section:'history'};
  }
  // DASH-009: notes, and the owner's annotation webhook secret (returned once, to be shown once).
  case 'annotation.add': return {siteId:await addNote(env,actor,p),notice:'Note added to the charts.'};
  case 'annotation.delete': return {siteId:await deleteNote(env,actor,String(p.id)),notice:'Note deleted.'};
  case 'annotation.launch.add': return {siteId:await addLaunch(env,actor,p),notice:'Launch post recorded.'};
  case 'annotation.launch.delete': return {siteId:await deleteLaunch(env,actor,String(p.siteId??''),String(p.id??'')),notice:'Launch post deleted.'};
  case 'annotation-hook.create': return {siteId,notice:'Annotation webhook secret created. Copy it now: it is not shown again.',section:'settings',secret:await createHook(env,actor,siteId)};
  case 'annotation-github.create': return {siteId,notice:'GitHub release key created. Copy it into the GitHub webhook now: it is not shown again.',section:'settings',secret:await createGithubKey(env,actor,siteId)};
  case 'annotation-github.revoke': await revokeGithubKey(env,actor,siteId);return {siteId,notice:'GitHub release key revoked.',section:'settings'};
  case 'annotation-hook.revoke': await revokeHook(env,actor,siteId);return {siteId,notice:'Annotation webhook secret revoked.',section:'settings'};
  // SHARE-001: a new link's path holds its token, returned once to be shown once.
  case 'share.create': {const created=await createShareLink(env,actor,p);return {siteId:created.siteId,notice:'Shared link created. Copy it now: it is not shown again.',section:'settings',sharePath:created.path};}
  case 'share.revoke': return {siteId:await revokeShareLink(env,actor,String(p.id)),notice:'Shared link revoked. It now answers 404.',section:'settings'};
  // DASH-005: the site's US metro-name table (or its clearing) waits for the owner's approval.
  case 'metro.prepare': await prepareMetroNames(env,actor,p);return {siteId,notice:'Metro names prepared. The owner reviews them under Approvals before any page shows them.',section:'approvals'};
  case 'metro.clear': await prepareMetroNames(env,actor,p,true);return {siteId,notice:'Clearing the metro names is prepared for the owner’s approval.',section:'approvals'};
  case 'segment.delete': return {siteId:await deleteSegment(env,actor,String(p.id)),notice:'Segment deleted.'};
  default:throw new Error('Unknown action.');
 }
}
