import type { Trust } from '../../modules/agent-door/index.ts'
import type { Bindings } from '../../auth.server'

/** The Business this deployment was set up with, or null for an installation that stands on its own. */
export function ownerClaimTrust(env: Bindings): Trust | null {
  const issuer = env.RER_OWNER_CLAIM_ISSUER, installationId = env.RER_OWNER_CLAIM_INSTALLATION_ID, keys = env.RER_OWNER_CLAIM_PUBLIC_KEYS
  if (!issuer || !installationId || !keys) return null
  return { issuer, installationId, appOrigin: env.AUTH_ORIGIN, publicKeys: JSON.parse(keys) }
}

/** The agent door refuses a half-configured Business rather than treat the installation as one of its own. */
export function doorTrust(env: Bindings): Trust | null {
  const trust = ownerClaimTrust(env)
  if (!trust && (env.RER_OWNER_CLAIM_ISSUER || env.RER_OWNER_CLAIM_INSTALLATION_ID || env.RER_OWNER_CLAIM_PUBLIC_KEYS)) throw new Error('Incomplete agent door trust')
  return trust
}
