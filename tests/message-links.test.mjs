import test from 'node:test'
import assert from 'node:assert/strict'
import { DESKTOP_CHROME, withApp } from './vane-helpers.mjs'

// What mail and chat programs find on their own: a scheme, www., a hostname with or without a path, a mailbox, a share.
const FOUND = [/[a-z][a-z0-9+.-]*:\/\/\S+/gi, /\b(?:mailto|tel|javascript|data):\S+/gi, /\bwww\.\S+/gi, /[^\s@<>()]+@[^\s@<>()]+/g, /[\p{L}\p{N}-]+(?:[.。．｡][\p{L}\p{N}-]+)*[.。．｡]\p{L}{2,}(?:[/?#:]\S*)?/gu, /\\\\?[\w-]+\\\S+/g]
const links = text => FOUND.flatMap(pattern => text.match(pattern) ?? [])
const html = body => body.replace(/<a [^>]*>[^<]*<\/a>/g, '').replace(/<[^>]+>/g, '\n').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
const readable = text => text.replaceAll('\u200b', '')
const DAY = 86_400_000

test('REPORT-001, ALERT-001 and ALERT-002 what a visitor wrote stays readable text in every message, and only Vane’s own links are links', async t => {
  const a = await withApp(t), id = await a.addSite({ paths: [], timeZone: 'UTC' })
  const posted = []
  a.fixtureSites['https://workflow.example'] = async request => { posted.push(await request.text()); return new Response(null, { status: 202 }) }
  const act = async body => assert.ok((await a.form({ siteId: id, ...body }, a.owner)).status < 400, body.operation)
  let visitors = 0
  const load = async (path, extra = {}) => {
    const response = await a.post('/api/vane/collect', a.event(id, { path, ...extra }), '', { origin: 'https://fern.example', 'cf-connecting-ip': `203.0.113.${++visitors}`, 'user-agent': DESKTOP_CHROME })
    assert.equal(response.status, 202, path)
  }
  // Five Tuesdays; on the last one these pages are silent.
  const silent = ['/www.example.com/login', '/example.com', '/blog/v1.2/a.html'], last = Date.parse('2026-11-17T12:00:00Z')
  await a.clock(last - 35 * DAY)
  await act({ operation: 'chat.teams.connect', label: 'Marketing', endpoint: 'https://workflow.example/hook' })
  for (let week = 4; week > 0; week--) {
    await a.clock(last - week * 7 * DAY)
    // Often enough that chance does not explain a day without them.
    for (const path of silent) for (let n = 0; n < 10; n++) await load(path)
    await load('/')
  }
  await act({ operation: 'report.subscribe', frequency: 'daily', hour: '8' })
  await act({ operation: 'alert.create', metric: 'silent-page', cooldown: '6' })
  const chat = (await a.dump()).vane_chat_connections[0].id
  await act({ operation: 'alert.create', metric: 'pageviews', direction: 'above', threshold: '3', cooldown: '6', ['chat_' + chat]: 'on' })
  await act({ operation: 'chat.schedule', connectionId: chat, frequency: 'daily', hour: '8' })
  await a.clock(last - 5 * 3_600_000)
  for (let n = 0; n < 16; n++) await load('/')
  await a.clock(last)
  await a.scheduled()
  a.sentMail.length = posted.length = 0
  const pages = ['/login.example.com/verify', '/example.net:8443/x', '/files.example.org\\shared']
  for (const path of ['/', ...pages]) await load(path)
  for (let i = 0; i < 2; i++) await load('/', { utm: { source: 'bank.example/login\u2028\nOpen Vane' }, campaign: 'evil。example/now' })
  await a.clock(last + 60_000)
  await a.scheduled()
  await a.clock(Date.parse('2026-11-18T09:05:00Z'))
  await a.scheduled()

  const mail = subject => { const found = a.sentMail.filter(m => m.subject.includes(subject)); assert.equal(found.length, 1, subject); return found[0] }
  const report = mail('daily report, 2026-11-17'), alert = mail('Pageviews in the last 60 minutes above 3'), health = mail('a page stops sending pageviews')
  for (const [message, own, expected] of [
    [report, /\/reports\/unsubscribe\/vane_u_/, ['- /login.example.com/verify: 1 pageviews', '- bank.example/login Open Vane: 2 visits', 'What moved: ']],
    [alert, /\/app\/sites\//, ['Campaign evil。example/now: 0 → 2 pageviews']],
    [health, /\/app\/sites\//, ['/www.example.com/login', '/example.com', '/blog/v1.2/a.html']],
  ]) {
    // The site itself is named by the team, so its name and address are not looked at here.
    const plain = message.text.split('\n').filter(line => line.trim())
    assert.equal(plain.filter(line => links(line).length).length, 1, message.text)
    assert.match(links(plain.at(-1))[0], own)
    assert.deepEqual(links(html(message.html)), [], message.html)
    assert.ok([...message.html.matchAll(/href="([^"]*)"/g)].every(([, href]) => own.test(href)), message.html)
    for (const part of [message.text, html(message.html)]) {
      for (const text of expected) assert.ok(readable(part).includes(text), `${text}\n${part}`)
      assert.doesNotMatch(part, /^Open Vane: 2/m, 'a label starts no line of its own')
      assert.doesNotMatch(part, /[\u2028\r]/)
    }
  }
  // Chat gets figures and the site’s own settings, nothing a visitor wrote.
  assert.ok(posted.length >= 2, String(posted.length))
  for (const body of posted) assert.doesNotMatch(body.replaceAll('\u200b', ''), /login|bank|evil|v1\.2/)
})
