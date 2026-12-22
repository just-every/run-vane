import { createHash, randomUUID } from 'node:crypto'
import { bringEarlierHistory, history } from './history-sample.mjs'

/** A real site for the agent-door conformance, prepared and approved by the owner through Vane's own commands. */
export default async function agentDoorFixtures({ request, origin, cookie, fixtures, phase, now }) {
  const send = (path, init) => request(origin + path, { method: 'POST', redirect: 'manual', ...init, headers: { Origin: origin, Cookie: cookie, ...init.headers } })
  // The owner finishes first-run setup (Base's own confirmation form) before opening the app.
  const setup = await send('/setup', { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ confirm: 'yes' }).toString() })
  await setup.body?.cancel()
  if (setup.status !== 303) throw new Error(`Native first-run setup refused (HTTP ${setup.status})`)
  // Each blocked class replays the full journey, including capture, repair and verification.
  const tracking = ['autonomous', 'held', 'blocked:live', 'blocked:destructive'].includes(phase)
  const input = { eventDefinitions: [{ name: 'Signup', kind: 'click', target: '#signup' }], name: 'Synthetic site', origin: tracking ? `https://${phase.replace(':','-')}.tracking.example` : `https://synthetic-vane-${randomUUID().slice(0, 8)}.example`, paths: ['/'], goals: {}, consent: 'not-required', sampleRate: 100, retentionDays: 90 }
  const add = async input => {
    const proposed = await send('/api/vane/commands', { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ command: 'site.create', input }) })
    if (proposed.status !== 201) throw new Error(`Native site preparation refused (HTTP ${proposed.status})`)
    const { id, payload } = await proposed.json()
    const approved = await send('/app/action', { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ operation: 'proposal.approve', id }).toString() })
    await approved.body?.cancel()
    if (approved.status !== 303 || approved.headers.get('location')?.startsWith('/setup')) throw new Error(`Native site approval refused (HTTP ${approved.status})`)
    return payload.siteId
  }
  const id = await add(input)
  const other = await add({ ...input, name: 'Synthetic store', origin: `https://store-${randomUUID().slice(0, 8)}.example` })
  const goalTarget = 'sha256:' + createHash('sha256').update(other).digest('hex')
  const site = { id, other, goalTarget, history, from: new Date(now-86400000).toISOString().slice(0,10), to: new Date(now).toISOString().slice(0,10) }
  if (tracking) {
    await bringEarlierHistory(async (path, body) => {
      const response = await send(path, { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      if (!response.ok) throw new Error(`Earlier history refused (HTTP ${response.status})`)
      return response.json()
    }, other)
    const page = { app: origin, id: site.id }
    fixtures.set(input.origin, { ...page, control: 'signup' })
    const baseline = await send('/api/vane/instrumentation/run', { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({siteId: site.id, from: site.from, to: site.to}) })
    if (!baseline.ok || (await baseline.json()).inspectedPages !== 1) throw new Error('Missing healthy baseline')
    fixtures.set(input.origin, { ...page, control: 'join' })
  }
  return { values: { site } }
}
