import type { AnswerEntry } from '../../modules/agent-door/index.ts'

/** What to do after Vane's own refusals. The refusal's message (Vane's error text) says what was wrong. */
const corrected = { message: 'Vane could not read this request.', next: 'Correct the argument as the message says (tools/list shows the inputSchema) and call again; vane.growth.brief takes a new idempotency_key.' }
const argumentCodes = ['funnels', 'period', 'range', 'compare', 'filter', 'segment', 'metrics', 'metric', 'dimension', 'imported', 'window', 'events', 'goal', 'interval', 'search_query']

export const vaneAnswers: Record<string, AnswerEntry> = {
  ...Object.fromEntries(argumentCodes.map(code => [code, corrected])),
  site_missing: { message: 'No site has that id here.', next: 'Call vane.sites.list for the site ids this agent may read, then call again with one of them.' },
}
