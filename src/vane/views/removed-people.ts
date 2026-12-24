import type { Inactive } from '../removed'
import { escape, hidden, operation, panel } from './html'
import { ROLE_HELP } from './team'
import type { ViewData } from './types'

const story = (person: Inactive) => person.needsInvite ? 'Has no access. Once you let them in, they must accept a new invitation sent to this address.'
  : `${person.directory ? 'Your directory ended their access' : 'Removed from the team'}. Once you let them in, they can sign in with this address.`

// The role and the sites are chosen anew: nothing is ticked for the owner.
function form(data: ViewData, person: Inactive): string {
  const sites = data.sites.map(site => `<label><input type="checkbox" name="site_${escape(site.id)}"> ${escape(site.name)}</label>`).join('')
  return `<details><summary>Let in again</summary><form action="/app/action" method="post">${operation('team.readmit')}${hidden('operatorId', person.id)}<label>Role<select name="role" required><option value="">Choose a role</option><option value="admin">Admin</option><option value="analyst">Analyst</option><option value="viewer">Viewer</option></select></label><p class="vane-help">${ROLE_HELP}</p><fieldset><legend>Sites</legend><label><input type="radio" name="scope" value="all" required> Every site</label><label><input type="radio" name="scope" value="chosen"> Only the sites ticked</label>${sites}</fieldset><button type="submit">Let in again</button></form></details>`
}

export function removedPeople(data: ViewData): string {
  const people = data.removed ?? []
  if (!people.length) return ''
  const list = people.map(person => `<li data-removed="${escape(person.email)}"><div>${escape(person.name)}<br><span class="vane-help">${escape(person.email)}</span><p>${story(person)}</p>${form(data, person)}</div></li>`).join('')
  return `<div id="removed">${panel('Removed people', `<ul class="vane-sites">${list}</ul>`, 'You choose their role and sites anew. Their earlier sites, client, sign-ins, API keys, email reports, browser alerts and agents do not come back.')}</div>`
}
