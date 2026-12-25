import { rows, type Env, type Site } from './core'
import { localDay } from './visitors'

// A site that starts to ask its visitors counts fewer of them from that hour on, and one that stops asking counts more.
// Neither is a change in visitors, and nothing in the figures shows it, so whoever compares two periods is told.
const RULES = {
  required: 'Vane counts visitors who must be asked only after they agree. That alone lowers the figures, and Vane cannot tell whether fewer people came as well',
  'not-required': 'Vane counts visitors without asking. That alone raises the figures, and Vane cannot tell whether more people came as well',
} as const
type Consent = keyof typeof RULES
export interface ConsentChange { day: string; consent: Consent }
/** What applied to a period: every rule in force on a day of it, and the changes after its first day. */
export interface ConsentPeriod { rules: Consent[]; changes: ConsentChange[] }
const rule = (consent: unknown): Consent => consent === 'not-required' ? 'not-required' : 'required'

/** The rules in force from `from` until the day before `to`, by the settings approved at the time and not by today's. */
export async function consentPeriod(env: Env, value: Site, from: string, to: string): Promise<ConsentPeriod> {
  const approved = (await rows<{ at: number; consent: string | null }>(env, `SELECT approved_at AS at,json_extract(payload_json,'$.config.consent') AS consent FROM vane_proposals
    WHERE command IN ('site.create','site.configure') AND state='approved' AND approved_at IS NOT NULL AND json_extract(payload_json,'$.siteId')=? ORDER BY approved_at`, value.id))
    .map(r => ({ day: localDay(r.at, value.config.timeZone ?? 'UTC'), consent: rule(r.consent) }))
  const changes = approved.filter((r, i) => i > 0 && r.consent !== approved[i - 1]!.consent), inside = changes.filter(c => c.day > from && c.day < to)
  // Before the first change the rule was the other one. A site without a recorded change always had today's.
  const before = changes.filter(c => c.day <= from).at(-1)?.consent ?? (changes[0] ? rule(changes[0].consent === 'required' ? 'not-required' : 'required') : rule(value.config.consent))
  return { rules: [...new Set([before, ...inside.map(c => c.consent)])], changes: inside }
}

export const consentChangeText = ({ changes }: ConsentPeriod): string[] => changes.length
  ? [`Since ${changes.at(-1)!.day} ${RULES[changes.at(-1)!.consent]}. So do not compare the days before it with the days after.`] : []
