import { createHmac } from 'node:crypto'

const MARK = /^\(withheld [0-9a-f]{12}\)$/
export const isWithheld = (label: string) => MARK.test(label)

/** Stands in for a label Vane refuses to keep. The same label on the same day gets the same mark in every file, so
 * overlapping files agree and two people never share one. Keyed per site and day: it neither leads back to the label nor
 * links days. */
export const withheldMark = (key: string, day: string, name: string, label: string) =>
  `(withheld ${createHmac('sha256', key).update(JSON.stringify([day, name, label])).digest('hex').slice(0, 12)})`

/** Readers see a day's withheld labels as numbers. */
export function numberWithheld<T extends { day: string; dimensions: Record<string, string> }>(held: T[]): T[] {
  const seen = new Map<string, string[]>()
  const number = (day: string, name: string, label: string) => {
    const key = `${day} ${name}`, marks = seen.get(key) ?? []
    if (!marks.includes(label)) seen.set(key, [...marks, label])
    return `(withheld ${seen.get(key)!.indexOf(label) + 1})`
  }
  return held.map(row => Object.values(row.dimensions).some(isWithheld)
    ? { ...row, dimensions: Object.fromEntries(Object.entries(row.dimensions).map(([name, label]) => [name, isWithheld(label) ? number(row.day, name, label) : label])) } : row)
}
