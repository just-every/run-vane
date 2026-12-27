// AGENT-002, offline only. The visit breakdowns of one saved goal comparison per
// site. Pageview movers and by_source lack the two visit bases this needs.
import type { GoalDimension } from '../goal-counts'
import type { GoalUnit, Rule, Status } from '../goal-outcome'
import { isDeepStrictEqual } from 'node:util'

type Counts = { numerator: number, denominator: number }
type Group = Counts & { value: string | null }
type Outcome = Counts & {
  site_id: string, goal: string, dimension: GoalDimension, filters: string[], dates: 'utc' | 'site'
  window: { from: string, to: string, time_zone: string, end: string, from_day?: string, to_day?: string }
  as_of: string, definition: { unit: GoalUnit, revision: number | null, rule?: Rule }
  status: Status, reasons?: { code: string }[], breakdown: Group[]
  coverage?: { counted: { from: string, to: string } }
}
type Comparison = Outcome & { comparison: { previous: Outcome, reasons?: string[], cautions?: string[], verdict?: string } }

// Keep ratios exact through ranking, cancellation and rounding. In particular,
// subtracting rates already rounded by the goal read can hide a change.
type Ratio = { n: bigint, d: bigint }
const ratio = (n: number, d: number): Ratio => ({ n: BigInt(n), d: BigInt(d) })
const zero = ratio(0, 1)
const abs = (n: bigint) => n < 0n ? -n : n
function plus(a: Ratio, b: Ratio): Ratio {
  // Use the least common denominator. During a long sum the incoming
  // row's denominator stays small even when the running sum is large.
  let x = a.d, y = b.d
  while (y) [x, y] = [y, x % y]
  return { n: a.n * (b.d / x) + b.n * (a.d / x), d: a.d * (b.d / x) }
}
const minus = (a: Ratio, b: Ratio) => plus(a, { n: -b.n, d: b.d })
const magnitude = (a: Ratio, b: Ratio) => abs(a.n) * b.d - abs(b.n) * a.d
const midpoint = (a: Ratio, b: Ratio) => ({ n: a.n * b.d + b.n * a.d, d: 2n * a.d * b.d })
const times = (a: Ratio, b: Ratio) => ({ n: a.n * b.n, d: a.d * b.d })
const rate = (c: Counts) => ratio(c.numerator, c.denominator)

// Round to hundredths of a percentage point, halves away from zero.
const hundredths = ({ n, d }: Ratio) => (n < 0n ? -1n : 1n) * ((abs(n) * 20000n + d) / (2n * d))
function decimal(n: bigint, sign = true) {
  return (n < 0n ? '−' : sign && n ? '+' : '') + abs(n) / 100n + '.' + String(abs(n) % 100n).padStart(2, '0')
}
const percent = (q: Ratio) => decimal(hundredths(q), false) + '%'
function points(q: Ratio) {
  const value = hundredths(q)
  return decimal(value) + ' pp' + (!value && q.n ? (q.n > 0n ? ' (small rise)' : ' (small fall)') : '')
}
function countChange(before: number, after: number) {
  const relative = before ? decimal(hundredths(ratio(after - before, before))) + '%' : after ? 'new' : 'unchanged'
  const sign = after > before ? '+' : after < before ? '−' : ''
  return sign + Math.abs(after - before) + ' (' + relative + ')'
}
const quoted = (label: string | null) => label === null ? '(untagged)' : JSON.stringify(label)

// Compare the union, including zero converters. An omitted group can only
// mean no visits once both breakdowns reconcile to their own control totals.
function windowProblem(read: Outcome) {
  if (read.status !== 'complete') {
    const reasons = Array.isArray(read.reasons) ? read.reasons.map(r => r?.code).join(', ') : ''
    return 'need a complete goal outcome' + (read.status ? ' (got ' + read.status + ')' : '') + (reasons ? ' — ' + reasons : '')
  }
  if (read.coverage && (read.coverage.counted?.from !== read.window?.from || read.coverage.counted?.to !== read.window?.to))
    return 'the counted dates do not cover the full window'
  if (read.definition?.unit !== 'visits') return 'need converting visits, counted once per visit'
  if (!read.as_of) return 'missing as_of time to check the window had ended'
  if (!Array.isArray(read.breakdown)) return 'missing visit breakdown'
  const seen = new Set<string | null>()
  let converted = 0, visits = 0
  for (const row of read.breakdown) {
    if (row?.value !== null && typeof row?.value !== 'string') return 'missing group label'
    if (seen.has(row.value)) return 'duplicate group ' + quoted(row.value)
    seen.add(row.value)
    const issue = countProblem(row)
    if (issue) return quoted(row.value) + ' ' + issue
    converted += row.numerator
    visits += row.denominator
  }
  const issue = countProblem(read)
  if (issue) return issue
  if (!read.denominator) return 'no visits to form a rate'
  if (converted !== read.numerator || visits !== read.denominator) return 'breakdown adds to ' + converted + '/' + visits + ', expected ' + read.numerator + '/' + read.denominator
}
function countProblem(c: Counts) {
  if (!Number.isSafeInteger(c.denominator) || c.denominator < 0) return 'missing or invalid visit denominator'
  if (!Number.isSafeInteger(c.numerator) || c.numerator < 0 || c.numerator > c.denominator) return 'invalid converting visit count'
}

// Count calendar days, including a 23- or 25-hour day. Only an ended
// whole-day comparison can be reconstructed from these totals.
function days(read: Outcome) {
  const w = read.window
  if (!w || w.end !== 'exclusive' || !w.time_zone || (read.dates === 'utc' && w.time_zone !== 'UTC')) return
  const instant = (s: string) => typeof s === 'string' && Number.isFinite(Date.parse(s)) && new Date(s).toISOString() === s
  if (![w.from, w.to, read.as_of].every(instant) || w.to > read.as_of) return
  let local
  try {
    local = new Intl.DateTimeFormat('en-US', { timeZone: w.time_zone, hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
  } catch { return }
  const midnight = (s: string) => {
    const parts = Object.fromEntries(local.formatToParts(Date.parse(s)).map(p => [p.type, p.value]))
    if (parts.hour + parts.minute + parts.second !== '000000' || !s.endsWith('.000Z')) return
    return [parts.year, parts.month, parts.day].join('-')
  }
  const from = midnight(w.from), to = midnight(w.to)
  if (!from || !to || (read.dates === 'site' && (w.from_day !== from || w.to_day !== to))) return
  return { from, to, length: (Date.parse(to) - Date.parse(from)) / 86400000 }
}

const selection = (read: Outcome) => JSON.stringify([read.goal, read.dimension, read.dates, read.filters])
function inspect(now: Comparison) {
  const then = now?.comparison?.previous
  if (!then) return 'need both goal visit breakdowns, including comparison.previous'
  const before = windowProblem(then), after = windowProblem(now)
  if (before || after) return [before && 'compared window — ' + before, after && 'current window — ' + after].filter(Boolean).join(' · ')
  if (typeof now.site_id !== 'string' || !now.site_id || typeof now.goal !== 'string' || !now.goal
      || !['source', 'utm_campaign', 'utm_medium', 'utm_source', 'utm_content', 'entry_page'].includes(now.dimension)
      || !Array.isArray(now.filters) || !['site', 'utc'].includes(now.dates)) return 'missing site, goal, grouping or comparison scope'
  if (now.site_id !== then.site_id || selection(now) !== selection(then) || now.definition.revision !== then.definition.revision
      || !Number.isSafeInteger(now.definition.revision) || !isDeepStrictEqual(now.definition.rule, then.definition.rule))
    return 'check site, goal revision, grouping, date basis and filters in both windows'
  const a = days(then), b = days(now)
  if (!a || !b || then.window.time_zone !== now.window.time_zone || a.to > b.from || a.length !== b.length || a.length < 1 || a.length > 31
      || (a.length % 7 && new Date(a.from).getUTCDay() !== new Date(b.from).getUTCDay()))
    return 'use two ended, non-overlapping windows of equal length (1–31 whole days) with matching weekdays and time zone'
  for (const codes of [now.comparison.reasons, now.comparison.cautions])
    if (codes !== undefined && (!Array.isArray(codes) || !codes.every(c => typeof c === 'string'))) return 'check the original comparison reasons'
  const reasons = now.comparison.reasons?.filter(r => r !== 'too_few_visits')
  if (reasons?.length) return 'check the original comparison — ' + reasons.join(', ')
  return { then, now, a, b }
}

type Pair = Exclude<ReturnType<typeof inspect>, string>
const empty = { numerator: 0, denominator: 0 }
function totals(rows: Counts[]) {
  return rows.reduce((sum, c) => ({ numerator: sum.numerator + c.numerator, denominator: sum.denominator + c.denominator }), empty)
}
function show(c: Counts, total?: number) {
  const share = total ? ', ' + percent(ratio(c.denominator, total)) + ' of visits' : ''
  return c.numerator + '/' + c.denominator + ' (' + (c.denominator ? percent(rate(c)) : 'no rate') + share + ')'
}

function contributions({ then, now }: Pair, before: number, after: number) {
  const old = new Map(then.breakdown.map(row => [row.value, row]))
  const current = new Map(now.breakdown.map(row => [row.value, row]))
  return [...new Set([...old.keys(), ...current.keys()])].map(value => {
    const a = old.get(value) ?? empty, b = current.get(value) ?? empty
    const label = quoted(now.site_id) + ' / ' + quoted(value)
    const net = minus(ratio(b.numerator, after), ratio(a.numerator, before))
    const group = { label, net, then: a, now: b }
    if (!a.denominator || !b.denominator) {
      const state = b.denominator ? 'new' : a.denominator ? 'lost' : 'no visits'
      return { ...group, state }
    }
    // Symmetric split of the change in share × rate. Each term uses the
    // midpoint of the other factor, sharing their interaction equally.
    const w0 = ratio(a.denominator, before), w1 = ratio(b.denominator, after)
    const r0 = rate(a), r1 = rate(b)
    const rateChange = minus(r1, r0)
    const within = times(midpoint(w0, w1), rateChange)
    const mix = times(midpoint(r0, r1), minus(w1, w0))
    return { ...group, within, mix, rateChange }
  })
}

function groupLines(row: ReturnType<typeof contributions>[number], before: number, after: number) {
  const { then, now } = row
  const detail = row.label + '  ' + show(then, before) + ' → ' + show(now, after)
  let change = 'visits ' + countChange(then.denominator, now.denominator) + ' · converted ' + countChange(then.numerator, now.numerator)
  let split = 'Net ' + points(row.net)
  if ('within' in row) {
    const rounding = hundredths(row.net) - hundredths(row.within) - hundredths(row.mix)
    change += ' · group rate ' + points(row.rateChange)
    split += ' · within ' + points(row.within) + ' · mix ' + points(row.mix)
    if (rounding) split += ' · rounding ' + decimal(rounding) + ' pp'
  } else split += ' · ' + row.state + ', no two rates to split'
  return ['  ' + detail, '    ' + change, '    ' + split]
}

function explain(pairs: Pair[]) {
  const a = totals(pairs.map(p => p.then)), b = totals(pairs.map(p => p.now))
  if (countProblem(a) || countProblem(b)) return 'Indeterminate — summed counts exceed the exact integer range.'
  const rows = pairs.flatMap(pair => contributions(pair, a.denominator, b.denominator))
  rows.sort((left, right) => {
    const difference = magnitude(right.net, left.net)
    if (difference) return difference > 0n ? 1 : -1
    return left.label < right.label ? -1 : left.label > right.label ? 1 : 0
  })
  const delta = minus(rate(b), rate(a))
  const relative = a.numerator ? decimal(hundredths(times(delta, ratio(a.denominator, a.numerator)))) + '% relative' : 'relative change unavailable'
  const lines = [
    show(a) + ' → ' + show(b) + ' · ' + points(delta) + ' (' + relative + ')',
    'Visits ' + countChange(a.denominator, b.denominator) + ' · converted ' + countChange(a.numerator, b.numerator),
  ]
  let within = zero, mix = zero, unmatched = zero, continuingBefore = 0, continuingAfter = 0
  for (const row of rows) {
    if ('within' in row) {
      within = plus(within, row.within)
      mix = plus(mix, row.mix)
      continuingBefore += row.then.denominator
      continuingAfter += row.now.denominator
    } else unmatched = plus(unmatched, row.net)
  }
  if (!continuingBefore) lines.push('Indeterminate split — no group has visits in both windows. New/lost ' + points(unmatched) + '.')
  else {
    const rounding = hundredths(delta) - hundredths(within) - hundredths(mix) - hundredths(unmatched)
    lines.push('Within ' + points(within) + ' · mix ' + points(mix) + ' · new/lost ' + points(unmatched) + ' · rounding ' + decimal(rounding) + ' pp')
    if (continuingBefore !== a.denominator || continuingAfter !== b.denominator) {
      lines.push('Continuing groups cover ' + continuingBefore + '/' + a.denominator + ' → ' + continuingAfter + '/' + b.denominator
        + ' visits. New and lost groups also change these visit shares.')
    }
    if (delta.n * within.n < 0n) {
      const all = rows.every(r => !('rateChange' in r) || r.rateChange.n * within.n > 0n)
      if (delta.n < 0n) lines.push('Reversal — the overall rate fell while ' +
        (all ? 'every continuing group’s rate rose.' : 'the weighted within-group contribution was positive.'))
      else lines.push('Reversal — the overall rate rose while ' +
        (all ? 'every continuing group’s rate fell.' : 'the weighted within-group contribution was negative.'))
    } else if (!delta.n) lines.push('The overall rate is unchanged.')
    if (delta.n) {
      const parts = [{ label: 'Within-group rates', value: within }, { label: 'Traffic mix', value: mix }, { label: 'New/lost groups', value: unmatched }]
      const largest = parts.filter(p => parts.every(other => magnitude(p.value, other.value) >= 0n))
      lines.push(largest.length === 1 ? 'Largest contribution by size — ' + largest[0].label + ' (' + points(largest[0].value) + ').'
        : 'No single largest contribution — the largest magnitudes tie.')
    }
  }
  if (pairs.length === 1) {
    const { comparison } = pairs[0].now
    if (comparison.reasons?.includes('too_few_visits')) lines.push('Too few visits for a verdict in the saved goal comparison.')
    else if (comparison.verdict === 'no_detectable_difference') lines.push('The saved goal comparison found no detectable difference.')
    else if (comparison.verdict === 'inconclusive') lines.push('The saved goal comparison is inconclusive.')
    if (comparison.cautions?.length) lines.push('Check the saved cautions — ' + comparison.cautions.join(', '))
  }
  for (const row of rows) lines.push(...groupLines(row, a.denominator, b.denominator))
  return lines.join('\n')
}

export function explainMix(reads: Comparison[]) {
  if (!Array.isArray(reads) || !reads.length) return 'Indeterminate — supply a list of saved goal comparisons with visit breakdowns.'
  const sections = ['Observed converting visits / visits. Changes in percentage points (pp). End dates excluded.']
  const valid: Pair[] = [], sites = new Map<string, Comparison | null>()
  for (const read of reads) sites.set(read?.site_id, sites.has(read?.site_id) ? null : read)
  for (const [site, read] of sites) {
    const pair = !site ? 'missing site ID' : !read ? 'duplicate site. Replace the earlier comparison in a new copy.' : inspect(read)
    if (typeof pair === 'string') {
      sections.push((site ? quoted(site) : 'Unknown site') + ' — Indeterminate — ' + pair)
      continue
    }
    const { a, b, now, then } = pair
    const scope = quoted(site) + ' · ' + quoted(now.goal) + ' by ' + now.dimension + ' · revision ' + now.definition.revision
      + (now.filters.length ? ' · filters ' + JSON.stringify(now.filters) : '')
    sections.push(scope + '\n' + a.from + ' to ' + a.to + ' → ' + b.from + ' to ' + b.to + ' (' + now.window.time_zone + ')'
      + '\nAs of ' + then.as_of + ' → ' + now.as_of + '\n' + explain([pair]))
    valid.push(pair)
  }
  if (reads.length > 1) {
    const key = (p: Pair) => JSON.stringify([selection(p.now), p.a, p.b])
    sections.push('All sites · visits summed per site · groups kept separate by site\n' +
      (valid.length !== reads.length || new Set(valid.map(key)).size !== 1
        ? 'Indeterminate — check every site and use the same goal, grouping, filters and dates.'
        : explain(valid)))
  }
  sections.push('Within uses average visit shares. Mix uses average conversion rates. New/lost shows the unsplit contribution from one-sided groups.\n'
    + 'These descriptive contributions cannot establish statistical significance or causality.')
  return sections.join('\n\n')
}

if (import.meta.main) {
  const { readFileSync } = await import('node:fs')
  try {
    console.log(explainMix(JSON.parse(readFileSync(0, 'utf8'))))
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
    console.error('Could not read JSON. Use a list of goal comparisons like tests/fixtures/conversion-mix.json.')
    process.exitCode = 1
  }
}
