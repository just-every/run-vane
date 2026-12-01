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
default. **Every site** includes future sites. The invitee signs in using the
email link. The owner running a local rehearsal can retrieve it from the
private development outbox and open it in the invitee's separate browser
profile. They should see only their assigned sites. Try another site's direct
URL to verify the scope, and repeat after changing or removing their access.
The development member persona is useful for quick review across the
installation. A real invitation exercises site-specific permissions.

## Prepare a change

An owner or administrator prepares a change in the app: **Prepare site** in **Add a site**, **Prepare settings change** in a site's **Settings**, or **Prepare history erasure**. Nothing changes yet. Agents prepare the same changes through the [agent command protocol](commands.md).

## Approve or reject

Open **Approvals**. Each proposal shows what it does, who prepared it and when, and the full proposed values. The owner selects **Approve change** (or **Approve erasure**) or **Reject change**. Vane records who decided and when.

Each proposal applies once. Approving it again is refused, and a settings change prepared before the site changed is refused rather than applied over newer settings. Prepare it again from the current settings.
