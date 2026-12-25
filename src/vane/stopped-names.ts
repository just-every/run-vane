// A goal or a page that sends nothing for a day has not stopped by that alone: on a small site a goal reached twice a day
// misses every seventh day by chance. It has stopped
// - after one empty day when at least 5 were to be expected on it: the mean of the earlier days compared, each of which
//   had some, less as much as the site itself was quieter that day (chance makes 5 into none once in 150 days); or
// - after more than twice as many empty days in a row as it ever had in the 8 weeks up to then, and not before those days
//   would usually have brought 5; or
// - after its first empty day when it never had one before and the website was changed since it last came.
// One of many names is empty by chance sooner than one of a few, so among ten times as many 2.3 more are to be expected.
// Days without a page load on the whole site, holidays, closed days and days that were not measured are passed over. After a
// site began to ask for consent it counts fewer, and an empty day says half as much.
const DAY = 86400000, WEEK = 7, WINDOW_DAYS = 56, SEEN_DAYS = 28, MIN_USUAL = 5, FEW = 4, AGREED = 0.5

/** How many days a caller reads: the window of the judged day, and that of the day a week before it. */
export const READ_DAYS = WINDOW_DAYS + WEEK

/** Empty days in a row up to the judged day, and the most there were in a row before. */
export interface Stretch { days: number; longest: number }
/** What else is known of the days: a deploy after the name last came, and the day from which visitors were asked. */
export interface Circumstances { changed?: boolean; asked?: string }

const before = (day: string, days: number) => new Date(Date.parse(day) - days * DAY).toISOString().slice(0, 10)
/** How many were to be expected before none of them is no chance, for one of `judged` names. */
const least = (judged: number) => MIN_USUAL + Math.log(Math.max(1, judged))

/** Whether a day with none is too few for what the compared days had. `quiet` is how much of its usual traffic the site had. */
export function missing(usual: number[], quiet: number, judged: number): boolean {
  return usual.length > 0 && usual.every(n => n > 0) && usual.reduce((sum, n) => sum + n, 0) / usual.length * quiet >= least(judged)
}

/** `fewer` says that the judged day counts only visitors who agreed, and a day it is compared with counted all. */
export const quietness = (count: number, usual: number[], fewer = false) =>
  Math.min(1, (count + FEW) / (usual.reduce((sum, n) => sum + n, 0) / Math.max(1, usual.length) + FEW)) * (fewer ? AGREED : 1)

function stretch(seen: Map<string, number>, measured: string[], judged: number, { changed, asked }: Circumstances): Stretch | null {
  const day = measured[measured.length - 1]
  if (!day || seen.has(day)) return null
  const counted = measured.filter(d => d >= before(day, WINDOW_DAYS)), first = counted.find(d => seen.has(d))
  if (!first || first > before(day, SEEN_DAYS)) return null
  let run = 0, weight = 0, longest = 0, came = 0, days = 0
  for (const d of counted.filter(d => d >= first)) {
    if (!seen.has(d)) { run++; weight += asked && d >= asked ? AGREED : 1; continue }
    days += run + 1
    came += seen.get(d)!
    longest = Math.max(longest, run)
    run = weight = 0
  }
  // Had nothing changed, all of them would lie before the empty days by a chance of (days / (days + run)) ** came.
  return changed && !longest || run > 2 * longest && weight >= days * Math.expm1(least(judged) / came) ? { days: run, longest } : null
}

/** The stretch of empty days that ends on the last of the `measured` days, when it is longer than chance makes it. A name is
 * told for a week: one that was already told a week before is left out. `seen` holds how often the name came on each day it
 * came, and `measured` the measured days of the site in order, READ_DAYS of them where there are so many. */
export function stopped(seen: Map<string, number>, measured: string[], judged: number, known: Circumstances = {}): Stretch | null {
  const day = measured[measured.length - 1], now = stretch(seen, measured, judged, known)
  return now && !stretch(seen, measured.filter(d => d <= before(day!, WEEK)), judged, known) ? now : null
}
