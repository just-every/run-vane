# People and approvals

Vane has three roles. A change that a person prepares to what Vane collects waits for the owner. An agent that the owner let in with a **Look and work** key saves goals and tracking repairs at once, [until the owner sets **Ask first**](agents.md#let-your-own-agent-in).

## Roles

| Role | Can do |
| --- | --- |
| Owner | Everything: approve or reject changes, import and undo history, download and restore archives, apply retention and erase history. |
| Administrator | Read every report and prepare changes: add a site, change collection settings or ask to erase a site's history. |
| Member | Read sites and reports. Members do not see proposals. |

A person whose access is revoked loses it on their next request. People join through the installation's invitation door, `POST /auth/invite` with their email address, display name and role; the invitation arrives as an ordinary sign-in email.

## Prepare a change

An owner or administrator prepares a change in the app: **Prepare site** in **Add a site**, **Prepare settings change** in a site's **Settings**, or **Prepare history erasure**. Nothing changes yet. Agents prepare the same changes through the [agent command protocol](commands.md).

## Approve or reject

Open **Approvals**. Each proposal shows what it does, who prepared it and when, and the full proposed values. The owner selects **Approve change** (or **Approve erasure**) or **Reject change**. Vane records who decided and when.

When your Business asked for a change through its own agent, the request waits on Vane's **Agents** page (`/agents`). The agent can also put it on your Today in the Business. Today says which kind of change waits and until when, and links here. You answer in Vane, and Today clears when you have. Vane has no lasting yes: its tools write to nobody's customers.

Each proposal applies once. Approving it again is refused, and a settings change prepared before the site changed is refused rather than applied over newer settings. Prepare it again from the current settings.
