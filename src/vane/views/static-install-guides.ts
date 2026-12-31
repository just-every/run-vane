import { canPrepare, panel, siteLink } from './html'
import { scriptInstall } from './script-install'
import { copyableScript } from './script-copy'
import type { ViewData } from './types'

const hosts = [
  {
    id: 'netlify',
    name: 'Netlify',
    install: 'Add the tag inside <code>&lt;head&gt;</code> in your shared layout or HTML pages. Publish the folder containing the resulting <code>index.html</code> as your Netlify publish directory.',
    forms: 'For Netlify Forms, enable form detection before publishing and include the form in the generated HTML. Keep the same form name and action when adding the tracking class to an existing form.',
    form: '<form name="contact" method="POST" data-netlify="true" class="vane-event-name=Contact+submitted">',
    verify: 'Use <code>/</code> for your published homepage.',
  },
  {
    id: 'vercel',
    name: 'Vercel',
    install: 'Add the tag inside <code>&lt;head&gt;</code> in your shared layout or HTML pages. For a plain HTML project, choose the Other framework preset and point the Output Directory at the folder containing <code>index.html</code>.',
    forms: 'Keep your existing form handler or replace the example action with the HTTPS endpoint that accepts your form, such as a Vercel Function.',
    form: '<form method="POST" action="https://forms.example/submit" class="vane-event-name=Contact+submitted">',
    verify: 'Use <code>/</code> on your production domain. A preview deployment has its own origin.',
  },
  {
    id: 'github-pages',
    name: 'GitHub Pages',
    install: 'Add the tag inside <code>&lt;head&gt;</code> in the HTML or shared layout published by Pages. In your repository’s Pages settings, select the branch and folder with your site, or publish the built site through your Pages workflow.',
    forms: 'Pages serves static files. Keep your existing form provider or replace the example action with an HTTPS form endpoint that accepts submissions from your site.',
    form: '<form method="POST" action="https://forms.example/submit" class="vane-event-name=Contact+submitted">',
    verify: 'For a project site at <code>https://you.github.io/repository/</code>, register <code>https://you.github.io</code> as the origin and enter <code>/repository/</code> when verifying. Use <code>/repository/**</code> in Include paths to limit collection to that project. Use <code>/</code> to verify a site published at the domain root.',
  },
]

export const staticInstallLinks = `<p>Static site setup · ${hosts.map(host => `<a href="#install-${host.id}">${host.name}</a>`).join(' · ')}</p>`

export function staticInstallGuides(data: ViewData, snippet: string): string {
  const { guidance } = scriptInstall(data)
  const verify = canPrepare(data.actor.role)
    ? 'Select <a href="#verify-installation">Verify installation</a>, then open the published page in another tab.'
    : 'An owner or administrator runs Verify installation; open the published page in another tab while they do.'
  return panel('Static site setup', hosts.map(host => `<details>
    <summary>${host.name} setup</summary>
    <h3 id="install-${host.id}">Install Vane on ${host.name}</h3>
    <ol>
      <li>${guidance}<p>${host.install}</p>${copyableScript(snippet)}
        <p>Copy the tag from your public HTTPS Vane installation for a live site. Follow <a href="#install-consent">this site’s consent settings</a>. If the website has a Content Security Policy, allow the Vane origin in <code>script-src</code> and <code>connect-src</code>.</p>
        <p>For a local test, put the tag in an <code>index.html</code>, serve the folder over HTTP and register its exact origin in your local Vane. For a GitHub Pages project fixture, serve a <code>repository/index.html</code> file from the parent folder.</p></li>
      <li><p>${host.forms} Add the example’s class to the opening tag of the form you want to count.</p>
        ${copyableScript(`${host.form}
  <label>Message <textarea name="message" required></textarea></label>
  <button type="submit">Send</button>
</form>`, 'Copy form example')}
        <p>Vane counts the browser’s submit event as <strong>Contact submitted</strong>. The form fields go to your form handler, where you can confirm delivery.</p></li>
      <li><p>Publish the site and check that its published origin is registered in Vane. ${host.verify} ${verify}</p>
        <p>Submit the form after the pageview arrives. In <a href="${siteLink(data.site.id)}#pages">Report → Pages</a>, look for your pageview. In <a href="${siteLink(data.site.id)}#goals">Report → Goals</a>, look for <strong>Contact submitted</strong> under Custom events.</p></li>
    </ol>
  </details>`).join(''))
}
