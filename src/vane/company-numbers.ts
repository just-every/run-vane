import { rows, statement, type Env } from './core'
import { refreshVisitFacts } from './analytics/visits'

// The company's numbers on its Run Edit Run Business. With MAIL_PROVIDER=rer, each ended UTC hour of each site with
// visits is reported once to new URL('events', MAIL_RELAY_URL) with the relay key, as {type:'site.qualified_visit',
// count, idempotency_key:'visits-<site>-<YYYYMMDDHH>'}. The count is the hour's visits as Vane's own hourly visits
// series counts them: each visit once, in the hour of its first page load. Nothing else leaves: no path, source or
// visitor. An event waits in vane_number_events until the relay answers 201 (recorded) or 200 (duplicate); a pause,
// limit, server, missing-door or network failure resends it later with the same key, so it is counted once.
const HOUR = 3600000, DAY = 86400000, SETTLE = 300000, CATCH_UP = 24, CAP = 1000000, SEND = 100
const BACKOFF = [300000, 900000, 3600000, 21600000]

const date = (at: number) => new Date(at).toISOString().slice(0, 10)
const hourStamp = (hour: number) => new Date(hour * HOUR).toISOString().slice(0, 13).replace(/\D/g, '')

// A site ID that cannot sit in a key (A-Za-z0-9_-, 96 characters, no run of 13 digits) is replaced by its hash.
async function siteKey(id: string) {
  if (/^[A-Za-z0-9_-]{1,78}$/.test(id) && !/\d{13}/.test(id)) return id
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(id)))
  return btoa(String.fromCharCode(...hash)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

// Counts every site's ended hours since its last counted hour (at most a day of them per run) and queues the
// non-zero ones. A site seen for the first time starts at the hour that just ended.
async function queue(env: Env, now: number) {
  const ended = Math.floor((now - SETTLE) / HOUR) - 1
  const cursors = new Map((await rows<{ site_id: string, last_hour: number }>(env, 'SELECT site_id,last_hour FROM vane_number_hours')).map(c => [c.site_id, Number(c.last_hour)]))
  for (const { id } of await rows<{ id: string }>(env, 'SELECT id FROM vane_sites ORDER BY created_at')) {
    const first = (cursors.get(id) ?? ended - 1) + 1, last = Math.min(ended, first + CATCH_UP - 1)
    if (first > last) continue
    const start = first * HOUR, end = (last + 1) * HOUR, from = date(start - DAY), to = date(end + DAY)
    await refreshVisitFacts(env, JSON.stringify([id]), from, to)
    const counts = await rows<{ hour: number, visits: number }>(env, `SELECT f.started/${HOUR} AS hour,COUNT(*) AS visits
      FROM vane_visit_facts f JOIN vane_raw_sites s ON s.site=f.site
      WHERE s.site_id=? AND f.day>=? AND f.day<? AND f.started>=? AND f.started<? GROUP BY hour`, id, from, to, start, end)
    const key = await siteKey(id)
    await env.DB.batch([
      ...counts.map(c => {
        const idempotency_key = `visits-${key}-${hourStamp(Number(c.hour))}`
        const body = JSON.stringify({ type: 'site.qualified_visit', count: Math.min(Number(c.visits), CAP), idempotency_key })
        return statement(env, "INSERT INTO vane_number_events(idempotency_key,body,state,attempts,next_at,created_at) VALUES(?,?,'pending',0,?,?) ON CONFLICT(idempotency_key) DO NOTHING", idempotency_key, body, now, now)
      }),
      statement(env, 'INSERT INTO vane_number_hours(site_id,last_hour) VALUES(?,?) ON CONFLICT(site_id) DO UPDATE SET last_hour=excluded.last_hour', id, last),
    ])
  }
}

// 2xx: done. 400 and a key conflict cannot succeed on a resend: kept as refused. Anything else waits and resends.
async function send(env: Env, now: number) {
  const url = new URL('events', env.MAIL_RELAY_URL)
  const due = await rows<{ idempotency_key: string, body: string, attempts: number }>(env, "SELECT idempotency_key,body,attempts FROM vane_number_events WHERE state='pending' AND next_at<=? ORDER BY created_at,idempotency_key LIMIT ?", now, SEND)
  for (const event of due) {
    let status = 0, code = '', retryAfter = 0
    try {
      const r = await fetch(url, { method: 'POST', redirect: 'manual', headers: { authorization: `Bearer ${env.MAIL_API_KEY}`, 'content-type': 'application/json' }, body: event.body })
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
    if (status === 429) break
  }
}

export async function runCompanyNumbers(env: Env, now: number) {
  if (env.MAIL_PROVIDER !== 'rer' || !env.MAIL_RELAY_URL || !env.MAIL_API_KEY) return
  await queue(env, now)
  await send(env, now)
}
