import { randomUUID } from 'node:crypto'

/** A real site for the agent-door conformance, prepared and approved by the owner through Vane's own commands. */
export default async function agentDoorFixtures({ request, origin, cookie }) {
  const send = (path, init) => request(origin + path, { method: 'POST', redirect: 'manual', ...init, headers: { Origin: origin, Cookie: cookie, ...init.headers } })
  // The owner finishes first-run setup (Base's own confirmation form) before opening the app.
  const setup = await send('/setup', { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ confirm: 'yes' }).toString() })
  await setup.body?.cancel()
  if (setup.status !== 303) throw new Error(`Native first-run setup refused (HTTP ${setup.status})`)
  const input = { name: 'Synthetic site', origin: `https://synthetic-vane-${randomUUID().slice(0, 8)}.example`, paths: ['/'], goals: {}, consent: 'not-required', sampleRate: 100, retentionDays: 90 }
  const proposed = await send('/api/vane/commands', { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ command: 'site.create', input }) })
  if (proposed.status !== 201) throw new Error(`Native site preparation refused (HTTP ${proposed.status})`)
  const { id, payload } = await proposed.json()
  const approved = await send('/app/action', { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ operation: 'proposal.approve', id }).toString() })
  await approved.body?.cancel()
  if (approved.status !== 303 || approved.headers.get('location')?.startsWith('/setup')) throw new Error(`Native site approval refused (HTTP ${approved.status})`)
  return { values: { site: { id: payload.siteId } } }
}
