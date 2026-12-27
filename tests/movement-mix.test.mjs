import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { explainMix } from '../src/vane/movement/mix.ts'

const original = readFileSync('tests/fixtures/conversion-mix.json', 'utf8')
const reopen = input => execFileSync(process.execPath, ['src/vane/movement/mix.ts'], { input, encoding: 'utf8' })

test('A late signup correction reverses the within-group reading at one site, leaving the other site and the original reproducible', () => {
  const before = reopen(original)
  const [, meadow, vale, combined] = before.split('\n\n')
  assert.match(meadow, /9\/15 .*8\/22 .*−23\.64 pp \(−39\.39% relative\)/)
  assert.match(meadow, /Reversal .*every continuing group/)
  assert.match(meadow, /Too few visits for a verdict/)
  assert.match(meadow, /8\/10 \(80\.00%, 66\.67% of visits\) → 2\/2 \(100\.00%, 9\.09% of visits\)/)
  // Direct and Referral each improve. The exact split in points is 455/33 and −1235/33.
  assert.match(meadow, /Within \+13\.79 pp · mix −37\.42 pp · new\/lost 0\.00 pp · rounding −0\.01 pp/)
  assert.match(vale, /"Display" +0\/0 \(no rate, .*1\/2 .*\n.*visits \+2 \(new\).*\n.*Net \+7\.14 pp · new/)
  // Keep the sites' Direct groups distinct. All four continuing groups together
  // add 227/18 points within and −49/2 from mix. Display adds 100/36.
  assert.match(combined, /12\/25 .*14\/36 .*−9\.11 pp/)
  assert.match(combined, /Within \+12\.61 pp · mix −24\.50 pp · new\/lost \+2\.78 pp/)
  assert.match(combined, /Continuing groups cover 25\/25 → 34\/36 visits/)
  assert.match(combined, /"Meadow" \/ "Direct".*40\.00% of visits.*5\.56% of visits/)
  assert.match(combined, /"Vale" \/ "Direct".*20\.00% of visits.*16\.67% of visits/)
  assert.match(before, /cannot establish .*causality/)

  const revised = JSON.parse(original)
  revised[0].breakdown[1].numerator = 1
  assert.match(explainMix(revised), /adds to 3\/22, expected 8\/22/)
  revised[0].numerator = 3
  revised[0].as_of = '2026-09-23T15:00:00.000Z'
  const [, updated, unchanged, business] = reopen(JSON.stringify(revised)).split('\n\n')
  assert.match(updated, /2026-09-23T15:00:00.000Z/)
  assert.match(updated, /Within −1\.74 pp · mix −44\.62 pp/)
  assert.doesNotMatch(updated, /Reversal/)
  assert.equal(unchanged, vale)
  assert.match(business, /12\/25 .*9\/36 .*−23\.00 pp/)
  assert.match(business, /Within \+3\.17 pp · mix −28\.94 pp · new\/lost \+2\.78 pp · rounding −0\.01 pp/)
  assert.equal(reopen(original), before)

  revised[0].breakdown[1].denominator = null
  const [, missing, intact, all] = explainMix(revised).split('\n\n')
  assert.match(missing, /current window .*Referral.*denominator/)
  assert.equal(intact, vale)
  assert.match(all, /Indeterminate/)
  assert.doesNotMatch(missing + all, /Within |Reversal/)
})

test('A flat rate can hide improvement, but a complete change of groups gives no within-group comparison', () => {
  // The diluted launch in goal-outcome.test.mjs, using only its visit counts.
  const [site] = JSON.parse(original)
  const form = { value: '/', numerator: 3, denominator: 20 }
  Object.assign(site.comparison.previous, { dimension: 'entry_page', numerator: 3, denominator: 20, breakdown: [form] })
  Object.assign(site, { dimension: 'entry_page', numerator: 12, denominator: 80,
    breakdown: [{ ...form, numerator: 12 }, { value: '/post', numerator: 0, denominator: 60 }] })
  Object.assign(site.comparison, { verdict: 'no_detectable_difference', reasons: [] })
  const offset = explainMix([site])
  assert.match(offset, /3\/20 .*12\/80 .*0\.00 pp/)
  assert.match(offset, /Within \+28\.13 pp · mix −28\.13 pp/) // exactly ±28.125
  assert.match(offset, /no detectable difference/)
  assert.match(offset, /Continuing groups cover 20\/20 → 20\/80 visits/)
  assert.match(offset, /0\/60 \(0\.00%, 75\.00% of visits\)/)
  form.value = '/retired'
  const turnover = explainMix([site])
  assert.match(turnover, /Indeterminate split/)
  assert.match(turnover, /Net −15\.00 pp · lost/)
  assert.match(turnover, /Net \+15\.00 pp · new/)
  assert.doesNotMatch(turnover, /Largest contribution|Within [−+]/)
})
