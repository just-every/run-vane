import { rows, type Env, type Site } from './core'
import { localDay } from './visitors'

// A site that starts to ask its visitors counts fewer of them from that hour on, and one that stops asking counts more. The
// same goes for a change of the regions in which it asks. Neither is a change in visitors, and nothing in the figures shows
// it, so whoever compares two periods is told.
type Consent = 'required' | 'not-required'
interface Rule { consent: Consent; regions: string[] }
export interface ConsentChange extends Rule { day: string; before: Rule }
/** What applied to a period: every rule in force on a day of it, and the changes from its first day on. */
export interface ConsentPeriod { rules: Consent[]; changes: ConsentChange[] }

const rule = (consent: unknown, regions: string[] = []): Rule =>
  consent === 'not-required' ? { consent, regions: [] } : { consent: 'required', regions: [...regions].sort() }
const same = (a: Rule, b: Rule) => a.consent === b.consent && a.regions.join() === b.regions.join()

/** The rules in force from `from` until the day before `to`, by the settings approved at the time and not by today's. A
 * change before Vane counted anybody, such as one during the installation, moved no figure and is left out. */
export async function consentPeriod(env: Env, value: Site, from: string, to: string): Promise<ConsentPeriod> {
  const [approvals, [counted]] = await Promise.all([
    rows<{ at: number; consent: string | null; regions: string | null }>(env, `SELECT approved_at AS at,json_extract(payload_json,'$.config.consent') AS consent,json_extract(payload_json,'$.config.consentRegions') AS regions FROM vane_proposals
      WHERE command IN ('site.create','site.configure') AND state='approved' AND approved_at IS NOT NULL AND json_extract(payload_json,'$.siteId')=? ORDER BY approved_at`, value.id),
    rows<{ day: string | null }>(env, 'SELECT MIN(day) AS day FROM vane_admission WHERE site_id=?', value.id),
  ])
  // What was approved and taken back on the same day changed nothing for the days after it.
  const approved = [...new Map(approvals.map(r => [localDay(r.at, value.config.timeZone ?? 'UTC'), rule(r.consent, JSON.parse(r.regions ?? '[]'))]))].map(([day, r]) => ({ day, ...r }))
  const changes = approved.flatMap((r, i) => i > 0 && !same(r, approved[i - 1]!) && !(counted?.day && r.day <= counted.day) ? [{ ...r, before: rule(approved[i - 1]!.consent, approved[i - 1]!.regions) }] : [])
  const inside = changes.filter(c => c.day >= from && c.day < to)
  // A site without a recorded change always had today's rule.
  const start = changes.filter(c => c.day < from).at(-1) ?? changes[0]?.before ?? rule(value.config.consent, value.config.consentRegions)
  return { rules: [...new Set([start.consent, ...inside.map(c => c.consent)])], changes: inside }
}

const places = (regions: string[]) => regions.length ? `visitors from ${regions.join(', ')}` : 'every visitor'
function said({ consent, regions, before }: ConsentChange): string {
  if (consent === 'not-required') return 'Vane counts visitors without asking. That alone raises the figures, and Vane cannot tell whether more people came as well'
  if (before.consent === 'required') return `Vane counts ${places(regions)} only after they agree${regions.length ? ' and all others without asking' : ''}. Before, it asked ${places(before.regions)}. That alone moves the figures, and Vane cannot tell whether the number of visitors changed as well`
  return 'Vane counts visitors who must be asked only after they agree. That alone lowers the figures, and Vane cannot tell whether fewer people came as well'
}
const dayBefore = (day: string) => new Date(Date.parse(day) - 86400000).toISOString().slice(0, 10)
// Without regions everybody is asked, so asking in some places only is asking less.
const asksFewer = (rule: Rule, than: Rule) => rule.consent !== 'required' || same(rule, than) || than.consent === 'required' && rule.regions.length > 0 && (!than.regions.length || rule.regions.every(r => than.regions.includes(r)))
/** The change since which the site asks more of its visitors than it did before, so that it counts fewer. The rule it has now
 * decides: a site that asked everybody for a day and then only some places still asks more than one that asked nobody. */
export function asksMore({ changes }: ConsentPeriod): ConsentChange | undefined {
  const last = changes.at(-1)
  return last && changes.findLast(change => !asksFewer(last, change.before))
}

/** One sentence for each change. */
export const consentChangeText = ({ changes }: ConsentPeriod): string[] => changes.map((change, i, list) =>
  `${list[i + 1] ? `From ${change.day} to ${dayBefore(list[i + 1]!.day)}` : `Since ${change.day}`} ${said(change)}. So do not compare the days before it with the days after.`)
