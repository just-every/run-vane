import type { AnswerEntry } from '../../modules/agent-door/index.ts'
import { DIMENSIONS } from '../segments'

/** What to do after Vane's own refusals. Native validation text can contain private selections. */
const corrected = { message: 'Vane could not read this request.', next: 'Check the arguments against tools/list. Reconcile any earlier change with the owner before starting a new action.' }
const argumentCodes = ['day', 'note', 'funnels', 'period', 'range', 'compare', 'filter', 'segment', 'metrics', 'metric', 'dimension', 'imported', 'window', 'events', 'goal', 'interval', 'search_query','search_range','scan_limit','goal_not_configured','selector','name','sites','goals','custom_goals','props','personal']

export const vaneAnswers: Record<string, AnswerEntry> = {
  ...Object.fromEntries(argumentCodes.map(code => [code, corrected])),
  goal_name: { message: 'Vane cannot use this name for a page or scroll goal.', next: 'Start the goal with a small letter and use only small letters, digits and hyphens, up to 40 characters, such as trial-started. Nothing was saved. Send the corrected name.' },
  goals: { message: 'Vane could not use this goal name or path.', next: 'Name a page or scroll goal with up to 40 lower-case letters, digits and hyphens, starting with a letter, such as visit-pricing. Give a lower-case path such as /thanks/* or /blog/** among the pages this site counts. Event goals may have spaces and capitals. Check vane.goals.list for names in use.' },
  filter: { message: 'Vane could not read a filter.', next: `Write each as name:is:value, such as entry:is:/offer. The names are ${Object.keys(DIMENSIONS).join(', ')}, or prop.<name> for a property. A question about a goal, a funnel or purchase_value takes only is and is_not with entry, device, source, utm_campaign, utm_source or utm_medium. A goal also takes page, and purchase_value also takes utm_content.` },
  imported: { message: 'imported does not go with this question.', next: 'Send imported as on or off for ordinary figures. Omit it with a funnel, a goal or purchase_value.' },
  range: { message: 'Vane could not use these dates.', next: 'Send both from and to as YYYY-MM-DD, with from before to. If they are refused again, end before today and ask for at most 31 days, which is the limit of vane.tracking.diagnose and of a comparison side by side.' },
  changed_at: { message: 'The change needs the exact past instant it went live.', next: 'Send changed_at with a UTC offset, such as 2026-03-04T15:30:00Z, from the publishing system. Until it is live there is nothing to compare.' },
  received: { message: 'Received counts cover the whole site.', next: 'Send received with a goal comparison and no filters, or omit received to compare one page.' },
  forbidden: { message: 'The sponsor lacks current access.', next: 'Check current role and site access. Ask the owner to reconcile any unresolved action.' },
  annotation_conflict: { message: 'Note selection is invalid or has changed.', next: 'Restart vane.annotations.list without a cursor. Check the site, date and current revision before a new decision. Another saved change on this site also moves site_version and history_version.' },
  funnel_conflict: { message: 'Funnel or site changed.', next: 'Refresh vane.funnels.list and check origin, site_version, mode and exact name. Reconcile the original effect before proposing a correction. Another saved change on this site also moves site_version: if yours did not run, send it again with the current one and a new idempotency_key.' },
  goal_conflict: { message: 'Goal or site changed.', next: 'Refresh vane.goals.list and check origin, site_version, mode and exact goal. Check the original effect with the owner before proposing a correction. Another saved change on this site also moves site_version: if yours did not run, send it again with the current one and a new idempotency_key.' },
  sites: { message: 'A roll-up needs at least two different sites.', next: 'Send two or more different ids from vane.sites.list in site_ids.' },
  rollup_missing: { message: 'Roll-up unavailable.', next: 'Refresh vane.sites.list and vane.rollups.list. Check access to every site with the owner.' },
  rollup_size: { message: 'Roll-up exceeds a storage or query limit.', next: 'Use a smaller report or date range. No partial result is available.' },
  search_property: { message: 'Search property unavailable.', next: 'Check the property and site origins with the owner. Compare only dates from one property.' },
  search_changed: { message: 'Site settings changed.', next: 'Refresh vane.sites.list and repeat the search comparison if still authorized.' },
  stale: { message: 'Tracking evidence or authority changed.', next: 'Read current settings and capture fresh evidence. Never replay an old change against a new version.' },
  fix: { message: 'The requested repair is unavailable.', next: 'Check the site, run and fix IDs. Repair only a single unambiguous control rename.' },
  instrumentation_run: { message: 'This investigation is unavailable.', next: 'Check the site and investigation with the owner before starting another capture.' },
  change: { message: 'A verified repair is needed.', next: 'Check the repair and any earlier verification with the owner. Wait for a complete matched window after verification.' },
  site_missing: { message: 'No site has that id here.', next: 'Check vane.sites.list and verify the intended origin. Reconcile earlier work with the owner before starting another action.' },
}
