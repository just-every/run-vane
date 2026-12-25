// A goal or a page that sends nothing for a day has not stopped by that alone: on a small site a goal reached twice a day
// misses every seventh day by chance. It has stopped
// - after one empty day when at least 5 were to be expected on it: the mean of the earlier days compared, each of which
//   had some, less as much as the site itself was quieter that day (chance makes 5 into none once in 150 days); or
// - after more than twice as many empty days in a row as it ever had in the 8 weeks before. One that never missed a day
//   in four weeks or more is told after its first empty day, one that missed single days after its third.
// Days without a page load on the whole site, holidays, closed days and days that were not measured are passed over, and
// so is a weekday on which the name never had any, such as a Sunday the shop is shut.
const DAY = 86400000, WEEK = 7, SEEN_DAYS = 28, MIN_USUAL = 5, FEW = 4

/** Empty days in a row up to the judged day, and the most there were in a row before. */
export interface Stretch { days: number; longest: number }

const daysBetween = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / DAY
const weekday = (day: string) => new Date(day).getUTCDay()

/** Whether a day with none is too few for what the compared days had. `quiet` is how much of its usual traffic the site had. */
export function missing(usual: number[], quiet: number): boolean {
  return usual.length > 0 && usual.every(n => n > 0) && usual.reduce((sum, n) => sum + n, 0) / usual.length * quiet >= MIN_USUAL
}

export const quietness = (count: number, usual: number[]) =>
  Math.min(1, (count + FEW) / (usual.reduce((sum, n) => sum + n, 0) / Math.max(1, usual.length) + FEW))

/** The stretch of empty days that ends on the last of the `counted` days, when it is longer than chance makes it. A name
 * is told for a week after that. `counted` holds the measured days of the site in order. */
export function stopped(seen: Set<string>, counted: string[]): Stretch | null {
  const day = counted[counted.length - 1], first = [...seen].sort()[0]
  if (!day || !first || seen.has(day) || daysBetween(first, day) < SEEN_DAYS) return null
  const open = new Set([...seen].map(weekday)), days = counted.filter(d => d >= first && open.has(weekday(d)))
  if (!open.has(weekday(day))) return null
  let run = 0, longest = 0
  for (const d of days) {
    if (!seen.has(d)) { run++; continue }
    longest = Math.max(longest, run)
    run = 0
  }
  return run > 2 * longest && run <= 2 * longest + WEEK ? { days: run, longest } : null
}
