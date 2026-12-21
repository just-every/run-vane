import { digest } from '../core'

// A sponsor's decision history can outlive access to the site, even on
// an older Worker. Bind the request without copying it into person queues.
export async function privateSelection(tool: string, args: Record<string, unknown>, ...prior: unknown[]) {
  const fingerprint = await digest(JSON.stringify([tool, args, ...prior]))
  return { items: ['Verify the private request before deciding.', 'Selection SHA-256 ' + fingerprint] }
}
