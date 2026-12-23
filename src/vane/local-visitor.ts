import { isLoopbackHost } from '../modules/operator-auth/index.mjs'
// COLLECT-003, DASH-005: Cloudflare's edge scores and locates each visitor and names their network. A page opened on the
// computer that runs a local copy never crossed that edge, so what the Workers emulator reports for it (a sample bot
// score, a place in Texas, or the bot score and network of the emulator's own request to Cloudflare) says nothing about
// the visitor. Unknown stays unknown, so a real browser counts while the user-agent list still refuses crawlers.
// A deployed copy never takes this branch: deploy.json sets AUTH_LOCAL to false, its origin is not a loopback address,
// and Cloudflare always names the visitor's public address.
const LOOPBACK=[null,'127.0.0.1','::1','::ffff:127.0.0.1']
export function localVisitor<T extends Request>(request:T,env:{AUTH_LOCAL?:string;AUTH_ORIGIN:string}):T {
 if(env.AUTH_LOCAL!=='true'||!LOOPBACK.includes(request.headers.get('cf-connecting-ip'))||!URL.canParse(env.AUTH_ORIGIN)||!isLoopbackHost(new URL(env.AUTH_ORIGIN).hostname))return request
 return new Request(request,{cf:{}}) as T
}
