import type { AnswerEntry } from '../../modules/agent-door/index.ts'

/** What to do after Vane's own refusals. The refusal's message (Vane's error text) says what was wrong. */
const corrected = { message: 'Vane could not read this request.', next: 'Correct the argument as the message says (tools/list shows the inputSchema) and call again; use a new idempotency_key for corrected writes.' }
const argumentCodes = ['funnels', 'period', 'range', 'compare', 'filter', 'segment', 'metrics', 'metric', 'dimension', 'imported', 'window', 'events', 'goal', 'interval', 'search_query','search_range','scan_limit','goal_not_configured','selector','name','sites','goals','custom_goals','props','personal']

export const vaneAnswers: Record<string, AnswerEntry> = {
  ...Object.fromEntries(argumentCodes.map(code => [code, corrected])),
  goal_conflict: { message: 'Goal or site changed.', next: 'Refresh vane.goals.list and check origin, site_version, mode and exact goal. Use a new key for a corrected request.' },
  rollup_missing: { message: 'Roll-up unavailable.', next: 'Refresh vane.sites.list and vane.rollups.list. Check access to every site with the owner.' },
  rollup_size: { message: 'Roll-up exceeds a storage or query limit.', next: 'Use a smaller report or date range. No partial result is available.' },
  search_property: { message: 'Search property unavailable.', next: 'Check the property and site origins with the owner. Compare only dates from one property.' },
  search_changed: { message: 'Site settings changed.', next: 'Refresh vane.sites.list and repeat the search comparison if still authorized.' },
  stale: { message: 'Tracking evidence or authority changed.', next: 'Read current settings and capture fresh evidence. Never replay an old change against a new version.' },
  fix: { message: 'The requested repair is unavailable.', next: 'Check the site, run and fix IDs. Repair only a single unambiguous control rename.' },
  instrumentation_run: { message: 'This investigation is unavailable.', next: 'Use vane.tracking.capture on this site to save a new investigation.' },
  change: { message: 'A verified repair is needed.', next: 'Use vane.tracking.verify and wait for a complete matched window after verification.' },
  site_missing: { message: 'No site has that id here.', next: 'Call vane.sites.list for the site ids this agent may read, then call again with one of them.' },
}
