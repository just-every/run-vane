import { count, escape, field, hidden, operation, panel, date, siteLink, textarea, usRange } from './html'
import type { ViewData } from './types'
type Measurement = NonNullable<ViewData['instrumentation']>['measurements'][number]

const percent = (value: number | null) => value === null ? 'Unavailable' : `${(value * 100).toFixed(1)}%`
const points = (value: number) => `${value > 0 ? '+' : ''}${(value * 100).toFixed(1)}`
const bounce = (value: number | null) => value === null ? 'Unavailable' : `${value}%`

function measurementResult(result: Measurement) {
 const {id, from, to, comparedFrom, comparedTo, verdict, conversion, interval, guardrails, experiment} = result
 const {consent} = guardrails
 const sample = (s: {visitors: number; conversions: number}) =>
  `${percent(s.visitors && s.conversions <= s.visitors ? s.conversions / s.visitors : null)} (${count(s.conversions)} of ${count(s.visitors)} visitors)`
 const consentSample = (s: {rate: number | null; accepted: number; declined: number}) =>
  `${percent(s.rate)} (${count(s.accepted)} accepted, ${count(s.declined)} declined)`
 const consentText = consent?.status === 'measured' ? `${consentSample(consent.before)} → ${consentSample(consent.after)}`
  : consent?.status === 'not-required' ? 'Consent was not required in these windows.' : 'Comparable consent counts are unavailable.'
 const issues = [...(result.coverageIssues ?? []), ...(result.sampleIssue ? [result.sampleIssue] : [])]
 return `<article id="measurement-${escape(id)}" data-instrumentation-measurement>
  <h4>${escape(verdict.charAt(0).toUpperCase() + verdict.slice(1))}</h4>
  <p>Matched weekdays · ${escape(usRange(comparedFrom, comparedTo))} compared with ${escape(usRange(from, to))}</p>
  ${experiment ? `<p>Experiment ${escape(experiment.name)}, goal ${escape(experiment.goal)} · ${escape(experiment.control)} (control) → ${escape(experiment.variant)}</p>` : ''}
  <dl>
   <dt>${experiment ? 'Conversion rate' : 'Conversion rate for any tracked goal'}</dt><dd>${conversion ? `${sample(conversion.before)} → ${sample(conversion.after)}` : 'Unavailable'}</dd>
   <dt>Conversion-rate change</dt><dd>${conversion?.difference != null ? `${points(conversion.difference)} percentage points` : 'Unavailable'}</dd>
   <dt>95% confidence interval</dt><dd>${interval ? `${points(interval[0])} to ${points(interval[1])} percentage points` : 'Unavailable'}</dd>
   <dt>Bounce rate</dt><dd>${bounce(guardrails.previousBounceRate)} → ${bounce(guardrails.bounceRate)}</dd>
   <dt>Observed consent coverage</dt><dd>${consentText}</dd>
  </dl>
  ${issues.length ? `<ul>${issues.map(issue => `<li>${escape(issue)}</li>`).join('')}</ul>` : ''}
  ${result.coverage.length ? `<details><summary>Changed coverage counts</summary><ul>${result.coverage.map(c => `<li>${escape(c.label)} ${count(c.then)} → ${count(c.now)}</li>`).join('')}</ul></details>` : ''}
  <p>${escape(result.recommendation)}</p><p class="vane-help">${escape(result.limitation)}</p>
 </article>`
}

function measurementForm(siteId: string, fixId: string, results: Measurement[]) {
 return `<h4>Measure the tracking fix</h4>
  <p>Compare equal, complete periods that start on the same weekday. End the baseline before the fix was approved and start the second period after verification. Dates use the site's time zone.</p>
  <form method="post" action="/app/action">${operation('instrumentation.measure', siteId)}${hidden('fixId', fixId)}
   <div class="vane-form-grid">
    ${field('Baseline start', 'comparedFrom', '', 'type="date" required')}
    ${field('Baseline end (excluded)', 'comparedTo', '', 'type="date" required')}
    ${field('After-fix start', 'from', '', 'type="date" required')}
    ${field('After-fix end (excluded)', 'to', '', 'type="date" required')}
   </div><button>Compare conversion rates</button>
  </form>${results.map(measurementResult).join('')}`
}

export function instrumentationPanel(data:ViewData):string {
 const history=data.instrumentation;if(!history)return ''
 const siteId=data.site.id
 const source=`<details><summary>GitHub source and draft PR authority</summary><p>${history.github?`Connected to ${escape(history.github.repository)}, branch ${escape(history.github.branch)}.${history.github.canUse?'':' Reconnect with your own credential: the connecting owner or credential requirements have changed.'}`:'Off. No GitHub repository is connected.'}</p><p>Only the owner connects a repository and explicitly maps public page paths to template files. Use a GitHub App installation or fine-grained token limited to this repository: contents and pull requests only (plus required metadata read). Grant no administration, actions/workflows write or secrets access. The token is sealed and excluded from archives. Each draft PR needs approval of the exact diff hash plus a separate explicit action. CI/workflow, deploy, dependency and secret-bearing paths require the owner to change them by hand. Repo content never goes to a model provider; .env and key-like paths are never read. Vane never merges, deploys or writes the base branch. Source bodies stay in memory.</p><form method="post" action="/app/action">${operation('instrumentation.github.configure',siteId)}${hidden('enabled','on')}${field('GitHub repository','repository',history.github?.repository??'','required placeholder="owner/repository"')}${field('Source base branch','branch',history.github?.branch??'main','required')}${textarea('Page to template mappings','mappings',(history.github?.mappings??[]).map(m=>`${m.path} = ${m.file}`).join('\n'),'One per line: /pricing = public/pricing.html. Script-only PR edits support mapped HTML templates; other languages need manual completion.')}<label>Credential type<select name="credentialKind" aria-label="Credential type" required><option value="fine-grained">Fine-grained personal access token</option><option value="installation">GitHub App installation token</option></select></label><label class="vane-check"><input type="checkbox" name="scopeConfirm" required> I issued this token for only this mapped repository, contents and pull requests, without administration, actions/workflows write or secrets permissions</label>${field('Repository-scoped GitHub token','token','','type="password" autocomplete="off" required')}<label class="vane-check"><input type="checkbox" name="confirm" required> I approve reading this repository and individually approved draft PRs</label><button>Connect GitHub source</button></form>${history.github?`<form method="post" action="/app/action">${operation('instrumentation.github.configure',siteId)}${hidden('enabled','off')}<button class="vane-secondary">Disconnect GitHub source</button></form>`:''}</details>`
 const start=`<form method="post" action="/app/action">${operation('instrumentation.run',siteId)}<div class="vane-form-grid">${field('Instrumentation window start','from',data.report?.from,'type="date" required')}${field('Instrumentation window end (excluded)','to',data.report?.to,'type="date" required')}${field('Instrumentation page limit','pageLimit',50,'type="number" min="1" max="500" required')}</div><p>Explicitly scan this site’s sitemap and compare native script tags, declared selectors and accepted event counts. No source body, element text or input value is kept. Structural replacement candidates need your review.</p><button>Investigate instrumentation</button></form>`
 const runs=history.runs.map(run=>`<article data-instrumentation-run="${escape(run.id)}"><h3>Investigation · ${date(run.at)}</h3><p>${escape(run.from)} to ${escape(run.to)} (end excluded)</p>${run.goals?.length?`<h4>Declared goals against arriving native conversions</h4><ul>${run.goals.map(g=>`<li>${escape(g.name)}: ${g.previous} → ${g.count} conversions (${run.pageviews.previous} → ${run.pageviews.count} accepted page loads).</li>`).join('')}</ul>`:''}${run.funnels?.length?`<h4>Declared funnel reach</h4><ul>${run.funnels.map(f=>`<li>${escape(f.name)}: ${f.steps.map(s=>`${escape(s.label)} ${s.previous} → ${s.visits} visits`).join('; ')}.</li>`).join('')}</ul>`:''}${run.runningComparison?'<p>The compared window stops at the same elapsed local time as the running day.</p>':''}<ul>${run.problems.map(p=>`<li data-instrumentation-problem="${escape(p.kind)}">${p.page?`${escape(p.page)}: `:''}${escape(p.detail)} <a href="${escape(p.evidence)}">Evidence</a></li>`).join('')||'<li>No problem found in the inspected evidence. Unobserved pages and execution remain unknown.</li>'}</ul><details><summary>Review PR draft</summary><p>${escape(run.draft.body)}</p><p>Draft only at investigation time. This does not itself open a pull request; an explicitly approved GitHub hand-off is listed with its fix below.</p>${run.github?`<p>Source: ${escape(run.github.repository)} · ${escape(run.github.head)}</p>`:''}${run.draft.changes.map(c=>`<h4>${escape(c.page)}</h4><p>Before: ${escape(c.before)}</p><pre class="vane-code"><code>${escape(c.after)}</code></pre>`).join('')}${run.draft.manual?.length?`<h4>Manual completion drafts</h4><ul>${run.draft.manual.map(m=>`<li>${escape(m)}</li>`).join('')}</ul>`:''}</details><details><summary>What remains unknown</summary><ul>${run.unknown.map(u=>`<li>${escape(u)}</li>`).join('')}</ul></details>${run.draft.changes.length?`<form method="post" action="/app/action">${operation('instrumentation.prepare',siteId)}${hidden('runId',run.id)}<label class="vane-check"><input type="checkbox" name="confirm" required> I reviewed the structural candidates against the deployed page</label><button>Prepare instrumentation fix</button></form>`:''}</article>`).join('')
 const fixes=history.fixes.map(f=>{
  const repair=f.draft.selectorRepair
  if(repair){
   const current=data.site.version===f.draft.appliedVersion
   const heading=!current?'Historical selector repair':f.verified_at?'Verified selector repair':'Applied selector awaiting verification'
   const status=!current?'Settings changed after this repair. Check the current configuration before drawing conclusions.'
    :f.verified_at?'Page and payload evidence checked '+date(f.verified_at)+'.':'Exercise the changed control on a new page load before verifying.'
   return `<article data-instrumentation-fix="${escape(f.id)}"><h3>${heading}</h3><p>Applied under company policy on ${date(f.created_at)}. ${escape(repair.name)} changed from <code>${escape(repair.before)}</code> to <code>${escape(repair.after)}</code>.</p><p>${status}</p><a href="${escape(siteLink(siteId,'approvals'))}">View settings history</a>${f.verified_at?measurementForm(siteId,f.id,history.measurements.filter(result=>result.fixId===f.id)):current?`<form method="post" action="/app/action">${operation('instrumentation.verify',siteId)}${hidden('fixId',f.id)}<button>Verify selector repair</button></form>`:''}</article>`
  }
  const pr=history.githubDrafts.find(p=>p.fix_id===f.id);return `<article data-instrumentation-fix="${escape(f.id)}"><h3>${f.verified_at?'Verified fix':'Fix awaiting approval or verification'}</h3><p>Prepared ${date(f.created_at)}. ${f.verified_at?`Accepted payload and deployed-page evidence checked ${date(f.verified_at)}.`:'Approve the settings, deploy the page change, send a deploy annotation and exercise the changed pages before verifying.'}</p><p><a href="${escape(siteLink(siteId,'approvals'))}">Review normal owner approval</a></p>${pr?pr.state==='blocked'?'<p>Source preflight failed before any external write. Investigate and approve a fresh fix.</p>':pr.state==='published'?`<p><a data-instrumentation-pr href="${escape(pr.pr_url)}" rel="noreferrer">Open draft PR ${escape(pr.pr_number)}</a>. This PR has not been merged or deployed by Vane.</p>`:`<form method="post" action="/app/action">${operation('instrumentation.github.publish',siteId)}${hidden('fixId',f.id)}<label class="vane-check"><input type="checkbox" name="confirm" required> I explicitly approve this draft PR hand-off</label><button>${pr.state==='prepared'?'Open approved draft PR':'Reconcile draft PR outcome'}</button></form>`:''}${f.verified_at?measurementForm(siteId,f.id,history.measurements.filter(result=>result.fixId===f.id)):`<form method="post" action="/app/action">${operation('instrumentation.verify',siteId)}${hidden('fixId',f.id)}<button>Verify deployed instrumentation fix</button></form>`}</article>`}).join('')
 return `<div id="instrumentation">${panel('Instrumentation investigation',`${source}${start}${runs}${fixes}`)}</div>`
}
