import { localPortability } from '@runeditrun/rer/portability';
import { installationPolicy } from './portability-policy.mjs';
import { finishLocalRestore, refuseEarlierJournal, unfinishedLocalRestore } from './restored.mjs';
import { remoteImport } from './remote-import.mjs';

export function installationPortability() {
 const local = localPortability({ database: 'foundation', policy: installationPolicy, transient: ['local runtime caches and logs'] });
 return {
  ...local, remote: true, hostedExport: ['node', 'scripts/installer/hosted-export.mjs'],
  async import(context) {
   if (context.target === 'remote') return remoteImport(context);
   if (context.journal) await refuseEarlierJournal(context.path, context.journal);
   const receipt = (context.platform !== 'container' && !context.legacyRecovery && await unfinishedLocalRestore(context)) || await local.import(context);
   if (context.platform === 'container') return receipt;
   const ended = await finishLocalRestore({ ...context, path: context.legacyRecovery?.output ?? context.path });
   return context.journal ? { ...receipt, keptEnded: ended } : receipt;
  },
 };
}
