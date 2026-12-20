import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
import { createRequire } from 'node:module'
import { availableParallelism, loadavg } from 'node:os'

// The local Worker a test talks to: Miniflare's workerd, started and set up within a bound.
// A manager (an agent's, or CI's) stops a silent test after about two minutes and node --test then reports only
// "exit 143 / ERR_TEST_FAILURE". So setup fails on its own well before that, or as soon as workerd exits, and the
// failure names the step it reached, the Worker's address, the runtime command and the runtime's last output.
const LIMIT_MS=Number(process.env.VANE_TEST_SETUP_TIMEOUT_MS)||60_000
const KEPT_LINES=30
const require=createRequire(import.meta.url)

function runtimeCommand() {
 const args='serve --binary --experimental --control-fd=3 - (config on stdin)'
 if(process.env.MINIFLARE_WORKERD_PATH)return `${process.env.MINIFLARE_WORKERD_PATH} ${args}`
 try{return `${createRequire(require.resolve('miniflare'))('workerd').default} ${args}`}catch(error){return `workerd ${args} (binary path not resolved: ${error.message})`}
}

export function localWorker(options) {
 const output=[],started=Date.now(),state={step:'starting the Workers runtime (workerd)',url:undefined,settled:false}
 // Miniflare's own handler prints workerd's lines; this one prints them the same way and keeps the last few for a failure.
 const handleStructuredLogs=({level,message})=>{(level==='error'||level==='warn'?console.error:console.log)(message);output.push(`[${level}] ${message}`);if(output.length>KEPT_LINES)output.shift()}
 const mf=new Miniflare(convertV4MiniflareOptions({...options,handleStructuredLogs}))
 let timer
 const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error(`timed out after ${LIMIT_MS/1000} s`)),LIMIT_MS)})
 deadline.catch(()=>{})
 return {
  mf,
  restart:()=>mf.setOptions(convertV4MiniflareOptions({...options,handleStructuredLogs})),
  // Runs one setup step against the shared deadline.
  async step(name,work) {state.step=name;return Promise.race([work(),deadline])},
  async ready() {state.url=await this.step('starting the Workers runtime (workerd)',()=>mf.ready);return state.url},
  done() {state.settled=true;clearTimeout(timer)},
  // Stops workerd and returns the error a test should fail with.
  async failure(error) {
   clearTimeout(timer)
   await Promise.race([mf.dispose().catch(()=>{}),new Promise(resolve=>setTimeout(resolve,5_000).unref())])
   if(state.settled)return error
   const [load]=loadavg(),address=state.url?`${state.url.origin} (port ${state.url.port})`:`not listening yet (asked for ${options.host??'127.0.0.1'}:${options.port??0})`
   return new Error([
    `Vane's local Worker setup failed while ${state.step}: ${error?.message??error}`,
    `  elapsed: ${((Date.now()-started)/1000).toFixed(1)} s of ${LIMIT_MS/1000} s (VANE_TEST_SETUP_TIMEOUT_MS)`,
    `  Worker address: ${address}`,
    `  runtime command: ${runtimeCommand()}`,
    `  computer load: ${load.toFixed(1)} over ${availableParallelism()} CPUs${load>availableParallelism()*2?' (busy: setup runs slower; a longer VANE_TEST_SETUP_TIMEOUT_MS gives it more time)':''}`,
    output.length?`  runtime output, last ${output.length} lines:\n${output.map(line=>'    '+line).join('\n')}`:'  runtime output: none',
   ].join('\n'),{cause:error})
  },
 }
}
