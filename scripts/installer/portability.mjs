import { RerError } from '@runeditrun/rer/errors';
import { localPortability } from '@runeditrun/rer/portability';
import { installationPolicy } from './portability-policy.mjs';
import { finishLocalRestore } from './restored.mjs';
import { remoteImport } from './remote-import.mjs';

export function installationPortability() {
 const local = localPortability({ database: 'foundation', policy: installationPolicy, transient: ['local runtime caches and logs'] });
 return {
  ...local, remote: true,
  export(context) {
   if (context.target === 'remote') throw new RerError('safety_refusal', 'Hosted export is not supported. Export the stopped local installation before moving it.', 4);
   return local.export(context);
  },
  async import(context) {
   if (context.target === 'remote') return remoteImport(context);
   const receipt = await local.import(context);
   if (context.platform === 'container') return receipt;
   const ended = await finishLocalRestore({ ...context, path: context.legacyRecovery?.output ?? context.path });
   return context.journal ? { ...receipt, keptEnded: ended } : receipt;
  },
 };
}
