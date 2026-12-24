import { rows, statement, type Env } from './core'
import { refreshVisitFacts } from './analytics/visits'
import { each } from './each'
import { awaitsOwner, NOT_LIVE } from './live-copy'

// With MAIL_PROVIDER=rer, report nonempty ended UTC hours to the company's Run Edit Run Business.
// Like Vane's hourly visit series, count each visit once in the hour of its first page load.
// Only the event type, count, hourly key and UTC day leave Vane. No path, source or visitor data.
const HOUR = 3600000, DAY = 86400000, SETTLE = 300000, CATCH_UP = 24, CAP = 1000000, SEND = 100
const BACKOFF = [300000, 900000, 3600000, 21600000]

const endedHour = (now: number) => Math.floor((now - SETTLE) / HOUR) - 1
const date = (at: number) => new Date(at).toISOString().slice(0, 10)

// A site ID that cannot sit in a key (A-Za-z0-9_-, 96 characters, no run of 13 digits) is replaced by its hash.
async function siteKey(id: string) {
  if (/^[A-Za-z0-9_-]{1,78}$/.test(id) && !/\d{13}/.test(id)) return id
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(id)))
  return btoa(String.fromCharCode(...hash)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

// Counts every site's ended hours since its last counted hour (at most a day of them per run) and queues the
// non-zero ones. A site seen for the first time starts at the hour that just ended.
async function queue(env: Env, now: number) {
  const ended = endedHour(now)
  const cursors = new Map((await rows<{ site_id: string, last_hour: number }>(env, 'SELECT site_id,last_hour FROM vane_number_hours')).map(c => [c.site_id, Number(c.last_hour)]))
  await each(await rows<{ id: string }>(env, 'SELECT id FROM vane_sites ORDER BY created_at'), async ({ id }) => {
    const first = (cursors.get(id) ?? ended - 1) + 1, last = Math.min(ended, first + CATCH_UP - 1)
    if (first > last) return
    const start = first * HOUR, end = (last + 1) * HOUR, from = date(start - DAY), to = date(end + DAY)
    await refreshVisitFacts(env, JSON.stringify([id]), from, to)
    const counts = await rows<{ hour: number, visits: number }>(env, `SELECT f.started/${HOUR} AS hour,COUNT(*) AS visits
      FROM vane_visit_facts f JOIN vane_raw_sites s ON s.site=f.site
      WHERE s.site_id=? AND f.day>=? AND f.day<? AND f.started>=? AND f.started<? GROUP BY hour`, id, from, to, start, end)
    const key = await siteKey(id)
    await env.DB.batch([
      ...counts.map(c => {
        const hour = new Date(Number(c.hour) * HOUR).toISOString()
        const idempotency_key = `visits-${key}-${hour.slice(0, 13).replace(/\D/g, '')}`
        // Freeze the UTC day here. Retries send the stored body verbatim, including older undated reports.
        const body = JSON.stringify({ type: 'site.qualified_visit', count: Math.min(Number(c.visits), CAP), idempotency_key, source_day: hour.slice(0, 10) })
        return statement(env, "INSERT INTO vane_number_events(idempotency_key,body,state,attempts,next_at,created_at) VALUES(?,?,'pending',0,?,?) ON CONFLICT(idempotency_key) DO NOTHING", idempotency_key, body, now, now)
      }),
      statement(env, 'INSERT INTO vane_number_hours(site_id,last_hour) VALUES(?,?) ON CONFLICT(site_id) DO UPDATE SET last_hour=excluded.last_hour', id, last),
    ])
  })
}

// 2xx: done. 400 and a key conflict cannot succeed on a resend: kept as refused. Anything else waits and resends.
async function send(env: Env, now: number) {
  const url = new URL('events', env.MAIL_RELAY_URL)
  const due = await rows<{ idempotency_key: string, body: string, attempts: number }>(env, "SELECT idempotency_key,body,attempts FROM vane_number_events WHERE state='pending' AND next_at<=? ORDER BY created_at,idempotency_key LIMIT ?", now, SEND)
  for (const event of due) {
    let status = 0, code = '', retryAfter = 0
    try {
      const r = await fetch(url, { method: 'POST', redirect: 'manual', headers: { authorization: `Bearer ${env.MAIL_API_KEY}`, 'content-type': 'application/json' }, body: event.body, signal: AbortSignal.timeout(15_000) })
      status = r.status
      retryAfter = Number(r.headers.get('retry-after')) * 1000 || 0
      if (status === 400 || status === 409) code = String(((await r.json().catch(() => ({}))) as { code?: unknown }).code ?? '')
    } catch { /* no answer: resent later */ }
    if (status >= 200 && status < 300) {
      await statement(env, 'DELETE FROM vane_number_events WHERE idempotency_key=?', event.idempotency_key).run()
      continue
    }
    const refused = status === 400 || (status === 409 && code !== 'business_paused'), attempts = Number(event.attempts) + 1
    const wait = Math.max(retryAfter, BACKOFF[Math.min(attempts, BACKOFF.length) - 1]!)
    await statement(env, 'UPDATE vane_number_events SET state=?,attempts=?,next_at=?,outcome=? WHERE idempotency_key=?', refused ? 'refused' : 'pending', attempts, now + wait, status ? `HTTP ${status}${code ? ' ' + code : ''}` : 'no answer', event.idempotency_key).run()
    // Busy, or not answering: the rest stay due and wait for the next run.
    if (status === 429 || status === 0) break
  }
}

export async function runCompanyNumbers(env: Env, now: number) {
  if (env.MAIL_PROVIDER !== 'rer' || !env.MAIL_RELAY_URL || !env.MAIL_API_KEY) return
  // The original reports the same hours under the same keys, so a copy counts nothing until the owner calls it the live one.
  if (await awaitsOwner(env)) {
    await env.DB.batch([
      statement(env, "UPDATE vane_number_events SET state='refused',outcome=? WHERE state='pending'", NOT_LIVE),
      statement(env, 'INSERT INTO vane_number_hours(site_id,last_hour) SELECT id,? FROM vane_sites WHERE true ON CONFLICT(site_id) DO UPDATE SET last_hour=excluded.last_hour', endedHour(now)),
    ])
    return
  }
  await each([() => queue(env, now), () => send(env, now)], step => step())
}
