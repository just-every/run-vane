// A goal or a page that sends nothing for a day has not stopped by that alone: on a small site a goal reached twice a day
// misses every seventh day by chance. It has stopped
// - after one empty day when at least 5 were to be expected on it: the mean of the earlier days compared, each of which
//   had some, less as much as the site itself was quieter that day (chance makes 5 into none once in 150 days); or
// - after more than twice as many empty days in a row as it ever had in the 8 weeks before, and not before those days would
//   usually have brought 5; or
// - after its first empty day when it never had one before and the website was changed since it last came.
// One of many names is empty by chance sooner than one of a few, so among ten times as many 2.3 more are to be expected.
// Days without a page load on the whole site, holidays, closed days and days that were not measured are passed over.
const DAY = 86400000, WEEK = 7, SEEN_DAYS = 28, MIN_USUAL = 5, FEW = 4

/** Empty days in a row up to the judged day, and the most there were in a row before. */
export interface Stretch { days: number; longest: number }

const daysBetween = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / DAY
/** How many were to be expected before none of them is no chance, for one of `judged` names. */
const least = (judged: number) => MIN_USUAL + Math.log(Math.max(1, judged))

/** Whether a day with none is too few for what the compared days had. `quiet` is how much of its usual traffic the site had. */
export function missing(usual: number[], quiet: number, judged: number): boolean {
  return usual.length > 0 && usual.every(n => n > 0) && usual.reduce((sum, n) => sum + n, 0) / usual.length * quiet >= least(judged)
}

export const quietness = (count: number, usual: number[]) =>
  Math.min(1, (count + FEW) / (usual.reduce((sum, n) => sum + n, 0) / Math.max(1, usual.length) + FEW))

/** The stretch of empty days that ends on the last of the `counted` days, when it is longer than chance makes it. A name
 * is told for a week after that. `seen` holds how often the name came on each day it came, and `counted` the measured days
 * of the site in order. `changed` says whether a deploy stands between the last time it came and now. */
export function stopped(seen: Map<string, number>, counted: string[], judged: number, changed = false): Stretch | null {
  const day = counted[counted.length - 1], first = [...seen.keys()].sort()[0]
  if (!day || !first || seen.has(day) || daysBetween(first, day) < SEEN_DAYS) return null
  let run = 0, longest = 0, came = 0, days = 0
  for (const d of counted.filter(d => d >= first)) {
    if (!seen.has(d)) { run++; continue }
    days += run + 1
    came += seen.get(d)!
    longest = Math.max(longest, run)
    run = 0
  }
  // Had nothing changed, all of them would lie before the empty days by a chance of (days / (days + run)) ** came.
  const enough = changed && !longest ? 1 : Math.max(2 * longest + 1, Math.ceil(days * Math.expm1(least(judged) / came)))
  return run >= enough && run < enough + WEEK ? { days: run, longest } : null
}
