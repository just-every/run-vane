import { proposedSite } from './commands'
import { insist, type Config, type Env, type Site } from './core'
import { goalHistory, goalRule, ruleRevisions, type Rule } from './goal-outcome'

export async function goalSettings(env: Env, value: Site) {
  const { config } = value, history = await goalHistory(env, value)
  const names = [config.goals, config.scrollGoals, config.customGoals].flatMap(map => Object.keys(map ?? {}))
  const goals = names.map(goal => {
    const rule = goalRule(config, goal)
    const current = ruleRevisions(history, goal, rule)?.at(-1)
    return { goal, rule, revision: current?.revision ?? null, since: current ? new Date(current.since).toISOString() : null }
  })
  return { site_id: value.id, origin: value.origin, site_version: value.version, time_zone: config.timeZone ?? 'UTC', currency: config.currency ?? 'USD', goals }
}

/** Page and scroll goals are written as name=/path, so their names hold no spaces. Event goals keep any plain text. */
const pageGoalName = /^[a-z][a-z0-9-]{0,39}$/

// Change one named rule, even across kinds. Never accept a settings document
// or replay an older proposal over more recent instrumentation.
export function goalChange(value: Site, input: Record<string, unknown>) {
  insist(value.version === input.site_version && value.origin === input.origin,
    'goal_conflict', 'Check the site origin and current version.', 409)
  const goal = String(input.goal), rule = input.rule as Rule | undefined
  insist(goal !== '__proto__' && goal.trim() === goal, 'goals', 'Use an exact native goal name.')
  const before = goalRule(value.config, goal)
  insist((input.mode === 'create') === !before, 'goal_conflict', 'Check the exact goal name and create or replace mode.', 409)
  const goals = { ...value.config.goals }, scrollGoals = { ...value.config.scrollGoals }, customGoals = { ...value.config.customGoals }
  delete goals[goal]
  delete scrollGoals[goal]
  delete customGoals[goal]
  if (input.mode === 'retire') {
    insist(rule === undefined && before, 'goals', 'Retire an existing goal by name only.')
    const config: Config = { ...value.config, goals, scrollGoals, customGoals }
    if (!value.config.scrollGoals) delete config.scrollGoals
    if (!Object.keys(customGoals).length) delete config.customGoals
    // Native validation rejects dangling funnel steps and experiments.
    proposedSite({ name: value.name, origin: value.origin, config }, value)
    return { goal, before, after: null, config }
  }
  insist(rule, 'goals', 'Supply a rule to create or replace a goal.')
  insist(rule.kind === 'event' || pageGoalName.test(goal), 'goal_name', 'Name page and scroll goals in small letters, digits and hyphens, up to 40 characters.')
  if (rule.kind === 'page') goals[goal] = rule.path
  else if (rule.kind === 'scroll') scrollGoals[goal] = { path: rule.path, depth: rule.depth }
  else {
    insist(rule.revenue === (rule.currency !== undefined), 'custom_goals', 'Supply currency only for a revenue goal, where it is required.')
    customGoals[goal] = { event: rule.event, props: rule.props, revenue: rule.revenue, currency: rule.currency ?? value.config.currency ?? 'USD' }
  }
  const { config: checked } = proposedSite({ name: value.name, origin: value.origin,
    config: { ...value.config, goals, scrollGoals, customGoals } }, value)
  const after = goalRule(checked, goal)
  insist(after && after.kind === rule.kind, 'goals', 'Use the native rule kind for this goal.')
  insist(JSON.stringify(before) !== JSON.stringify(after), 'goal_conflict', 'This goal already has that rule.', 409)
  // Carry every other setting verbatim, including older optional fields.
  if (after.kind === 'event' && checked.customGoals && Object.hasOwn(checked.customGoals, goal))
    customGoals[goal] = checked.customGoals[goal]!
  const config: Config = { ...value.config, goals, scrollGoals, customGoals }
  if (!Object.keys(customGoals).length) delete config.customGoals
  return { goal, before, after, config }
}
