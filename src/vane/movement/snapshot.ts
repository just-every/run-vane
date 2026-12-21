import type { MovementInvestigation } from './index'

// Project provenance at read time so pre-upgrade reports stay byte-for-byte intact.
export function withSnapshot(report: MovementInvestigation, storedAt?: number) {
  const valid = (at: unknown): at is number =>
    typeof at === 'number' && Number.isSafeInteger(at) && Number.isFinite(new Date(at).getTime())
  const at = valid(report.at) ? report.at : valid(storedAt) ? storedAt : null
  return { ...report, snapshot: {
    kind: 'historical' as const,
    capturedAt: at === null ? null : new Date(at).toISOString(),
    interpretation: 'Historical annotations. Corrections and retirements do not update saved evidence. Without a note ID, identity is unknown.',
    next: 'Check current chart annotations for the same site and local dates. A current site owner can run a new investigation for both windows.',
  } }
}
