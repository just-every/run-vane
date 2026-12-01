# People and approvals

Every change to collection waits for owner approval.

| Role | Access |
| --- | --- |
| Owner | All sites, people, approvals, installation archives and erasure |
| Admin | Manages settings and invitations within the granted sites. An installation-wide admin can prepare new sites. |
| Analyst | Reports, chart notes, segments, and proposals for goals, funnels and no-code events within the granted sites |
| Viewer | Reports, report downloads and chart notes within the granted sites |

Open **Menu → Team → Invite a person**, select the role, tick the appropriate
sites, and send the invitation. **Only the sites ticked** is selected by
default. **Every site** includes future sites. On a mail-enabled installation,
the invitee opens the ordinary email link in their own browser profile.
Try the granted site and another site's direct URL, and repeat after changing
or removing their access.

## Rehearse locally

The pinned runner suppresses local email. Keep the owner signed in, then open
the local sign-in chooser in a second browser profile and select **Dev member**.
Use the checkout’s private `RER_OPEN` hand-off first in that profile. The first
sign-in creates the local development account, initially a Viewer of all sites.
In the owner's profile, open **Menu → Team → Dev member → Change access**, choose
**Viewer**, select **Only the sites ticked**, tick one site and save. Refresh in
the member profile and try the granted and withheld report URLs. These local
accounts are suspended in CLI backups.

The invitation and confirmation journey can also be run locally against the
built Worker and its test mail interface with
`node --test --test-name-pattern=TEAM-001 tests/vane-team-and-exports.mjs`.

## Verify a restored local grant

A CLI restore preserves the practice account's grant and leaves the account
inactive. On the loopback rehearsal checkout, sign in as the owner and open
`/health` in that browser. Run this in the browser console to reactivate the
restored **Dev member**:

```js
if (!['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname)) {
  throw new Error('Run this on the local rehearsal checkout.')
}
const roster = await fetch('/auth/operators')
if (!roster.ok) throw new Error(`Could not read operators: HTTP ${roster.status}`)
const member = (await roster.json()).find(person =>
  person.email === 'member@dev.localhost' && person.status === 'inactive')
if (!member) throw new Error('No suspended Dev member was restored.')
const activate = await fetch('/auth/operator/status', {
  method: 'POST',
  headers: {'Content-Type': 'application/json'},
  body: JSON.stringify({operatorId: member.id, status: 'active'}),
})
if (!activate.ok) throw new Error(`Could not reactivate Dev member: HTTP ${activate.status}`)
```

Refresh the owner's Team page and confirm the recovered grant. In another
browser profile, sign in as **Dev member** and try the granted and withheld
report URLs. In the owner console, repeat the status request with
`status: 'inactive'` to end the practice account's access after the check.

## Prepare a change

An owner or administrator prepares a change in the app: **Prepare site** in **Add a site**, **Prepare settings change** in a site's **Settings**, or **Prepare history erasure**. Nothing changes yet. Agents prepare the same changes through the [agent command protocol](commands.md).

## Approve or reject

Open **Approvals**. Each proposal shows what it does, who prepared it and when, and the full proposed values. The owner selects **Approve change** (or **Approve erasure**) or **Reject change**. Vane records who decided and when.

Each proposal applies once. Approving it again is refused, and a settings change prepared before the site changed is refused rather than applied over newer settings. Prepare it again from the current settings.
