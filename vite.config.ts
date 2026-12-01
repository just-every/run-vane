import { demoSockets } from './src/modules/demo/vite.mjs'
import { cloudflare } from '@cloudflare/vite-plugin'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import react from '@vitejs/plugin-react'
import { build } from 'esbuild'
import { defineConfig, type Plugin } from 'vite'
import { archiveOutputGuard } from '@runeditrun/rer/archive-output'

// Only `vite dev` loads the local-only entry and the checkout's dev key; a build
// keeps src/server.ts and never sees either (rer build checks its output).
const local = (name: string) => process.env[name] ? { [name]: process.env[name] } : {}
const serve = { main: './src/server.dev.ts', vars: { ...local('RER_DEV_ORIGIN'), ...local('RER_DEV_KEY'), ...local('RER_DEV_IDENTITY'), ...local('RER_MODELS_SERVICE'), ...local('RER_MODELS_KEY'), ...local('RER_DEMO'), ...local('RER_DEMO_EXPIRES') } }

// `vite dev` serves only the folders the app is built from (and what they
// import, plus the public run site declaration its identity reads), never the rest of the checkout: not rer's private folders (the dev
// key, installer state), export archives, settings or local data.
const server = { fs: { allow: ['src', 'public', 'node_modules', 'deploy-site.json'], deny: ['**/.rer/**', '**/.seed/**', '**/exports/**', '**/*.rer'] } }

// The Worker-rendered Settings page loads this client asset only on demand.
const reactRepairAsset: Plugin = {
  name: 'vane-react-repair-asset',
  apply: 'build',
  applyToEnvironment: environment => environment.name === 'client',
  async generateBundle() {
    const entry = 'src/vane/instrumentation/react-repair.worker.ts'
    this.addWatchFile(entry)
    const { outputFiles: [worker] } = await build({ entryPoints: [entry], bundle: true, minify: true, format: 'esm', write: false })
    this.emitFile({ type: 'asset', fileName: 'assets/vane-react-repair.js', source: worker.contents })
  },
}

export default defineConfig(({ command, isPreview }) => {
 // A local visitor has no Cloudflare edge metadata. Miniflare must not fetch
 // the host network's metadata and assign it to every local request, nor need
 // an outside service when the installed app restarts offline.
 if (command === 'serve') process.env.CLOUDFLARE_CF_FETCH_ENABLED = 'false'
 return { server, plugins: [demoSockets(), cloudflare({ inspectorPort: false, viteEnvironment: { name: 'ssr' }, persistState: { path: process.env.RER_STATE_DIR ?? '.wrangler/state' }, ...(command === 'serve' && !isPreview ? { config: serve } : process.env.RER_DEV_ORIGIN ? { config: { vars: local('RER_DEV_ORIGIN') } } : {}) }), tanstackStart(), react(), reactRepairAsset, archiveOutputGuard()] }
})
