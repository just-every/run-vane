import { escape, field, hidden } from '../views/html'
import { framed, submit } from './page'

const GUIDE = 'https://github.com/just-every/run-vane/blob/main/docs/sign-in-security.md#a-lost-authenticator'

/** What to do when the authenticator is lost, for everybody; the button for an owner who came through `rer signin`. */
export async function lostPage(input: { signedIn: boolean; local: boolean; reset?: boolean; error?: string; status?: number }) {
 const back = `<p class="secondary-link"><a href="${input.signedIn ? '/app' : '/signin'}">Back to sign-in</a></p>`
 if (input.reset) return framed({ title: 'Reset your second step', status: input.status, error: input.error, signedIn: false, content: `<p>Your lost authenticator and your recovery codes stop working, you are signed out everywhere else, and your browser alerts stop until you turn them on again. Then you set up a new authenticator. Nothing else changes, and what everybody must do to sign in stays as it is.</p>${submit('/auth/security/lost-authenticator', 'Reset my second step', hidden('confirm', 'reset-second-step'))}<p>This works for fifteen minutes after you opened your sign-in link.</p>${back}` })
 return framed({ title: 'Lost your authenticator?', status: input.status, error: input.error, signedIn: false, content: `<h2>You still have a recovery code</h2><p>Sign in as always and enter it in place of the six digits. Each code works once.</p>
<h2>You are not the owner</h2><p>Ask an owner of this Vane. They reset your second step on the Team page. Then you sign in again and set up a new authenticator.</p>
<h2>You are the owner</h2><p>Another owner can reset it for you in the same way. If there is none, you need the computer that deployed this Vane, or whoever set it up for you:</p><ol><li>${input.local ? 'In the folder of this Vane, run <code>rer dev --stop</code> and then <code>rer preview</code>. It prints a <code>RER_OPEN</code> link.' : 'In the folder of this Vane, run <code>rer signin</code>. It prints a link that works once, for fifteen minutes.'}</li><li>Open the link, and confirm if Vane asks you to. Where it wants a code, choose <strong>Lost your authenticator?</strong></li><li>Press <strong>Reset my second step</strong> and set up a new authenticator.</li>${input.local ? '<li>Then run <code>rer preview --stop</code> and start Vane again with <code>rer dev</code>.</li>' : ''}</ol><p><a href="${GUIDE}">The guide, also for your agent</a></p>${back}` })
}

/** An owner resets it for somebody else on the team. */
export async function resetPage(input: { person: { id: string; name: string; email: string }; own: boolean; local: boolean; fresh: boolean; factor: boolean; lost: number; error?: string; status?: number }) {
 const { person } = input, who = `<strong>${escape(person.name)}</strong> (${escape(person.email)})`, back = '<p class="secondary-link"><a href="/app?section=team">Back to the team</a></p>'
 const frame = (content: string) => framed({ title: 'Reset a second step', status: input.status, error: input.error, signedIn: false, content: content + back })
 if (!input.own) return frame('<p>You can do this once you have an authenticator of your own.</p><p><a class="action" href="/auth/security">Set up your authenticator</a></p>')
 if (!input.lost) return frame(`<p>${who} has no authenticator, so there is nothing to reset. They sign in as always.</p>`)
 const about = `<p>For ${who}, who lost their authenticator and their recovery codes. Speak to them first, so that you know it is really them who asks.</p><p>Both stop working, their sessions end and browser alerts stop. They sign in again and set up a new authenticator before anything else opens.</p>`
 if (!input.fresh) return frame(`${about}<h2>First confirm that it is you</h2><p>We email you a link. Open it in this browser and you come back here; you then have ten minutes.</p>${submit('/auth/step-up', 'Email me a confirmation link', hidden('action', 'credentials:mint') + hidden('returnTo', `/auth/security/reset-second-step?person=${encodeURIComponent(person.id)}`))}<p>Without email: ${input.local ? 'run <code>rer dev --stop</code> and then <code>rer preview</code> in the folder of this Vane, open the <code>RER_OPEN</code> link that it prints' : 'sign out of Vane, sign in with a link from <code>rer signin</code>'} and come back within ten minutes.</p>`)
 return frame(about + submit('/auth/security/reset-second-step', 'Reset their second step', hidden('person', person.id) + hidden('lost', String(input.lost)) + (input.factor ? field('A code from your own authenticator, or your own recovery code', 'code', '', 'required autocomplete="one-time-code" maxlength="64"') : '')))
}
