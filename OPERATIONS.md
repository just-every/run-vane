# Operating Vane for a year

For the agent of the company that runs this installation. Each section is
complete and in order: read the one you need, once.

- [Before you start](#before-you-start)
- [Back up, and prove that the copy works](#back-up-and-prove-that-the-copy-works)
- [Restore a backup](#restore-a-backup)
- [Reconcile site rules and decisions after a restore](#reconcile-site-rules-and-decisions-after-a-restore)
- [Update to a newer release](#update-to-a-newer-release)
- [Go back to the release before](#go-back-to-the-release-before)
- [Mend an installation that stopped working](#mend-an-installation-that-stopped-working)
- [Delete a person](#delete-a-person)
- [Erase a website](#erase-a-website)
- [Hosted on Cloudflare](#hosted-on-cloudflare)

## Before you start

`rer` below means `npx -y @runeditrun/rer`, run in the installation's folder. Do
not type `npx rer`: without installed dependencies that is another package.

An installation is four things. A backup needs all four.

| What | Where | In the `.rer` archive |
| --- | --- | --- |
| Records: sites, visits, goals, reports, team, audit history | `.wrangler/state`, or D1 when hosted | yes |
| Private settings, above all `SESSION_SECRET` | `.dev.vars`; hosted: the file ending in `.secrets.env` in `.rer/deploy/` | **no** |
| The company's name, colours and first answers | commits on the `company` branch | **no** |
| Which release it runs | the same Git history | **no** |

`SESSION_SECRET` opens every key that Vane stores: webhook signing secrets, Slack
and Teams addresses, the scheduled export's bucket keys, Bing, Google and GitHub
connections, and authenticator sign-in. Without it the figures are all there, but
each of those connections must be entered again. No one can recover it.

The unsubscribe link in report emails is made from it too. With a new secret, the links
in emails already sent work until that reader's next report goes out. After that they
say that the link has ended and point to the newest email, and no one is unsubscribed
by them. A reader who has only an old email asks the owner, who ends the subscription
in the site's settings. With the old secret back, the old links work again after the
reader's next report.

A local installation cannot send email. Its reports are prepared, and marked as
having reached nobody. An invited member signs in on this computer through
`rer dev --as THEIR_EMAIL`. Webhooks, Slack, Teams and the scheduled export do work.

Vane works only while it runs: until somebody stops it or the computer restarts, and it does
not start again by itself. The `--idle-timeout 31536000` (a year) below keeps an older release
running too, which stops after 12 hours without a request. Starting it can send pending
webhooks and [overdue reports](#check-weekly-reports-after-a-restart). Leave an installation
that you found stopped as it was, unless the owner wants it to run. A site's pages are
`/app/sites/SITE_ID?section=settings`, `history` or `approvals`; the company's are
`/app?section=team` and `/app?section=audit`.

## Back up, and prove that the copy works

1. Stop Vane, so that nothing changes during the copy, and make one private folder
   for this backup outside the installation.

   ```sh
   rer dev --stop
   rer export --output exports/2026-12-23.rer
   mkdir -m 700 ../vane-backup-2026-12-23
   cp -p exports/2026-12-23.rer ../vane-backup-2026-12-23/vane.rer
   cp -p .dev.vars ../vane-backup-2026-12-23/
   git bundle create ../vane-backup-2026-12-23/source.bundle HEAD --branches
   rer dev --detach --idle-timeout 31536000
   ```

   Visits are not counted while Vane is stopped, usually under a minute. Do the proof
   after starting it. `rer` reads and writes archives inside its own folder only, in
   `exports/`, and refuses a path with `..`.
2. Restore the copy into a new, empty folder, from the backup folder alone. Do not start
   Vane there, whatever the import prints as its next step: a running copy sends the
   team the same reports and alerts as the original.

   ```sh
   git clone ../vane-backup-2026-12-23/source.bundle ../vane-proof
   cd ../vane-proof
   rer install
   mkdir -m 700 exports
   cp -p ../vane-backup-2026-12-23/vane.rer exports/backup.rer
   rer import --input exports/backup.rer --yes
   rer export --output exports/restored.rer
   node scripts/installer/compare-archives.mjs exports/backup.rer exports/restored.rer \
     ../vane-backup-2026-12-23/.dev.vars
   ```

   The import takes about three minutes for a year of a small company. If it
   stops early, leave that folder stopped. Follow the interruption warning in
   [Restore a backup](#restore-a-backup) before trying a fresh folder.
3. Read what the last command says. It compares every row of every table and ends with
   `0 differ unexpectedly` when the copy is complete. It names the tables that a restore
   changes on purpose, such as team members who need a new invitation. It also tries the
   backup's `SESSION_SECRET` on every stored connection, without contacting anyone: it
   must open all of each kind, such as `opens 1 of 1`. Exit 0 means that both are right.
4. Delete `../vane-proof` and the archive in the installation's `exports/`. Move the
   backup folder off this computer to a private, encrypted place; a copy on the same
   disk is lost with it. Never commit it. Keep the backup before it too, unless somebody
   was deleted since: a file can be damaged after it was proven.

Vane makes no backups by itself. Agree with the owner how often you make one, and make
one before every update and after every deletion.

Tell the owner the date, the number of rows compared, where the copy is, and that
whoever holds the folder can read everything in it.

## Restore a backup

**If an earlier import was interrupted, leave that folder stopped and isolated.**
Do not open, resume or reset it, even if rer suggests a reset. Keep both stores,
exports and journals. See the warning in step 2 before doing anything else.

Never reset the damaged installation first: `rer reset` deletes `.dev.vars` as well.
Restore into a new folder and keep the old one until the owner has checked the new.
If agents have worked here, **freeze submissions, approvals and retries first**.
Keep both stores, both journals and the Business's last view. Follow
[Reconcile site rules and decisions](#reconcile-site-rules-and-decisions-after-a-restore)
before letting anyone act on a restored copy, even if the comparison passes.

1. If the old installation still opens, look whether a site was added since the backup and
   download it there first: **Download site archive** in the site's **Data history**. Then
   stop the old installation and take a fresh export of it. That
   export knows who was deleted, who unsubscribed and which keys were revoked since
   the backup. **Without it they all come back.**

   ```sh
   rer dev --stop
   rer export --output exports/later.rer
   cp -p exports/later.rer ../vane-backup-2026-11-22/
   ```

   An export that somebody made after the backup serves as well.
   `node scripts/installer/compare-archives.mjs OLDER LATER` shows which tables
   differ. Account for work on either copy since those exports.
2. Make the new folder from the source in the backup, or clone the old folder.
   For a restore with a journal, use a release with the site rule check below,
   even if the bundle predates it.

   ```sh
   git clone ../vane-backup-2026-11-22/source.bundle ../vane-restored
   cd ../vane-restored
   rer install
   mkdir -m 700 exports
   cp -p ../vane-backup-2026-11-22/*.rer exports/
   ```

   Choose one import with the owner.

   - **Prefer the intact later export** when it has the records and rules you want.
     Run `rer import --input exports/later.rer --yes`.
   - If you need the older records because the later ones are missing or damaged,
     keep the later journal with them. Run
     `rer import --input exports/vane.rer --journal exports/later.rer --yes`.

   > Never finish a cut-off import that used `--journal`. Vane cannot tell which journal it had: the same command without it, or with an earlier export, completes and brings answered requests back. Keep that folder stopped and restore the latest intact export alone in a new one.

   This can also undo an owner's edit, even after updating Vane. Use only
   `--input` with that latest intact export in a fresh isolated folder. If
   it is missing or damaged, stop and ask the owner. Keep submissions,
   approvals, retries and delivery frozen until you reconcile both histories.

   **The import refuses to separate a site rule from its approval history.** This
   attempt stopped before writing data. An earlier attempt cut off at **Finishing
   the restore** may already have left the older data in that folder. Leave it
   stopped. Keep both exports. Never drop `--journal` to force the older one in.
   If an earlier release already completed the mix, isolate that copy too.
   Updating the program leaves those records as they are.
   Use the [reconciliation steps](#reconcile-site-rules-and-decisions-after-a-restore)
   below and a fresh folder for the chosen export.

   **The archive is refused as damaged or incomplete.** Nothing was changed. Look for
   another copy of the same backup first, then take the backup before it. A damaged
   archive cannot serve as `--journal` either, but it is text, one JSON part in each
   line: what can still be read shows who was removed and what was added since the older
   backup. Ask the owner about the rest. Keep the damaged file until the owner has
   checked the restored Vane.

   A backup folder made before this release has no `source.bundle` and its program may
   be older. Then clone the newest folder you have: an older archive restores into a
   newer release.

   At its end the import says when the backup was made and what `--journal` kept ended:
   [What a later export keeps ended](#what-a-later-export-keeps-ended) lists each kind.
   Check that date: a folder's name can be wrong. An import with the two archives swapped
   is refused.

   Goals, funnels and names of a site go back to what they were at the backup. What it may
   collect, its consent, retention and public statistics page follow the later export. The
   import names each site whose settings were changed since: look at them with the owner
   before step 4 is over.

   It also names a site where an import of older figures was undone since, because those
   figures are back: undo the import again under **Data history**. And it names the sites
   that were added since: after step 4, **Data history** on the company's page transfers in
   the archive you downloaded in step 1. Without that archive add the site anew: it gets a
   new number, so its website needs the new script. Other things added since, such as a
   report subscription, are not named; `compare-archives.mjs exports/later.rer exports/restored.rer`
   counts them for each table, and the owner or the old audit history knows what they were.

   Prove the copy before you go on. Export it and compare it with the exact file
   you gave as `--input`, as in step 2 of [Back up](#back-up-and-prove-that-the-copy-works).
   If you used `--journal exports/later.rer`, give that to the comparison too.

   **If no later export exists**, the older backup alone cannot tell who left.
   Before using `rer import --input exports/vane.rer --yes`, ask the owner who
   was deleted, unsubscribed or lost access since the backup, which agent was withdrawn
   and which keys were revoked. That can only be ended again in Vane while it runs, so
   have the list ready before step 4 and do it as the first thing afterwards, before the
   next report is due. The start itself sends no report that was due before the restore.
   Reports and people are under a site's **Settings → Email reports**, keys under
   **Settings**. A member who left stays out as long as nobody presses **Invite again**
   for them. Revoke an agent as in [Company agents](docs/agents.md#company-agents), and
   the key it used. An erased address then stays in unused space of this database file:
   see [Delete a person](#delete-a-person), 5.
   An import that says that history was erased, or that another owner took over, since the
   backup has changed nothing: restore the later export alone.
   The import's last lines may say that the "readability of any restored factors is
   unverified". The comparison above answers that: it tries the `SESSION_SECRET` on
   everything that is stored sealed.
3. Put the settings back **before** setup. Setup makes a new `SESSION_SECRET` when it
   finds none, and says nothing.

   ```sh
   cp -p ../vane-backup-2026-11-22/.dev.vars .dev.vars
   rer setup --owner-email OWNER_EMAIL
   ```
   If the settings are lost everywhere, ask the owner once more for the file, which is
   hidden on many computers, and then go on without it. Every record is still there.
   After step 4 enter each connection again under **Settings**: webhooks get a new
   signing secret, which their receivers need too. If a computer was stolen, the owner
   also has the old keys cancelled at each provider.

   Authenticators and recovery codes open with the lost `SESSION_SECRET` only, or with that
   of the later export when the comparison says that the kept one opens none. Whoever used
   one could not sign in, so remove them after setup and before step 4. Each person then
   sets up a new one after signing in, at once if the owner requires it:

   ```sh
   node_modules/.bin/wrangler d1 execute foundation --local --persist-to .wrangler/state \
     --command "DELETE FROM vane_totp_credentials"
   ```
4. Start it with `rer dev --detach --idle-timeout 31536000`, open the printed `RER_OPEN`
   address and complete **Finish setup** with the owner. The owner's old sign-in address
   belongs to the old folder: hand over the new one privately. The settings carry the old
   address, so the websites go on reporting. Never start the old folder again beside it:
   both would send the same reports and alerts.

   Where the owner required single sign-on, the page says that it is held for that: no
   identity provider is connected in a restored copy. Lift it as in
   [Owner recovery during an identity-provider outage](docs/sign-in-security.md#owner-recovery-during-an-identity-provider-outage),
   connect the provider and require it again.
5. The first scheduled run, within five minutes, settles what the backup had waiting.
   Reports and webhook messages that were due before the restore are closed as
   `not sent`, because they may already have gone out. Schedules go on from their next
   date, and the time between backup and restore is marked as not measured.

   Until the owner says that this is the live Vane, it writes to nobody outside the team:
   no report or alert to a client's user or to any address that is not an active team
   member's, no chat message, no webhook, no daily export file and no figure to the
   company's Business. What comes due meanwhile is marked `not sent` and is not sent
   later. The team's own reports and alerts, and every page, work as usual.
   [Reconcile the site rules and decisions](#reconcile-site-rules-and-decisions-after-a-restore)
   first. Only the owner can press **This copy is the live one** at the top of
   any page. They do it once, after checking the figures and stopping the old Vane.
   The audit history records it. It cannot be taken back, and Vane cannot see
   whether the old one still runs: press it while both run and everybody outside gets
   everything twice. A copy that only served as a rehearsal is left unanswered. Stop that
   one too when you are done, because it goes on writing to the team.

   A Vane that was restored by release 0.1.57 or earlier and has run since then is not
   asked and goes on sending.
6. Finish by hand:
   - **Team:** every member but the owner waits. On the copy that is the live one, press
     **Invite again** for those who should still have access. An invitation is emailed at
     once, also while Vane still asks whether this copy is live, so invite nobody from a
     rehearsal. Their own report subscriptions wait for that, and so do
     the API keys they made: a program that uses such a key is refused until then.
     Somebody who was removed, or whose access your directory ended, is not listed. When
     the page says that an email could not be sent, mend the mail settings and invite
     the person again.
   - **GitHub releases:** a hosted backup does not hold the key that GitHub signs its
     release messages with. Where a site used one, create it again and put it in GitHub.
   - **Checkout:** turn each site's checkout webhook on again and give the shop the
     new secret. That secret is never in a backup.
   - **Company sign-in:** if the team signs in through an identity provider, turn that on
     again.
   - **GitHub pull requests:** connect the repository again; that credential is not in a
     backup either.
   - Reconnect **Agents** only after reconciling the rules and decisions below.

Tell the owner what is missing: everything between the backup and the restore. The visits
that the old Vane still counted in that time are lost too, with their goals. A report marked
`not sent` may have reached its reader before the loss. On a local installation say that no
report reaches anybody by email.

## Reconcile site rules and decisions after a restore

1. **Keep the evidence.** Stop writers and scheduled jobs, isolate both copies
   from delivery and keep retries off, including automatic retries with an old
   key. Keep the original and restored stores, their private settings, both
   exports, erasure and decision journals, execution records, holds, receipts
   and the saved Business feed and cursor. Include work done on either copy since
   the restore. Record the revision, rer pin and UTC cutoff for each. Do not
   reset, purge, renumber or overwrite either history.
2. **Choose with the owner.** A later journal can keep a refusal in force but
   cannot apply a later rule to an older site. Even a call made entirely after
   the backup can be absent. If the later export is intact and intended, restore
   it alone in a new empty installation as above. If neither copy has everything,
   keep both isolated and account for the gaps with the owner before cutover.
   A clean archive comparison checks the expected restore changes. It cannot
   establish which rule is live or who can act.
3. **Rebuild the Business view separately.** Have the authorized Business reader
   start a new view of this installation's signed decision feed
   (`POST /api/rer/agent-decisions`) with `after: 0`. Follow each returned
   `cursor` while `more` is true, including on empty pages. If access is stopped,
   leave it stopped and mark the gap. Keep the old view for comparison.
   A restore can take the head from 27 back to 16. Resuming
   after 27 misses a new decision at 22 even once the head reaches 30.
   Match by Business, installation and audit ID across views. Follow
   `execution_of` and `replay_of` to the original decision. Sequence numbers
   order one view only. Preserve erasures and flag missing or differing records.
4. **Check the live site and the open work.** On the isolated candidate, the
   signed-in owner can read `GET /api/vane/sites` for the site ID, origin,
   version and actual rules. Compare **Settings**, **Approvals** and **Audit
   history**. Match each operation and proposal to the decision,
   execution, approval ID and [waiting requests in Agents](docs/agents.md#find-older-approvals-and-reviews).
   Check Today too. Two receipts can both say version 2 while one counts visits
   to a page and the other counts events with a specific property. An executed
   receipt describes that earlier action. It grants no authority now. A missing
   Today card or feed row cannot prove a request ended. Never approve to test,
   replay a write, change its key or install a rule from a receipt.
5. **Resume only reconciled work.** Verify current ownership, sponsor, site access,
   policy, consent and delegation. Keep stops, withdrawals, refusals, conflicts,
   erasures and the original approval and replay deadlines in force. Leave any
   uncertainty frozen. Agree any correction separately with the owner against
   the current site. Before marking one copy live, stop the other. To back out,
   stop the candidate and preserve its new work. Return only to an intact copy
   checked against both histories, with affected work still isolated until then.

## Update to a newer release

1. Read what the new release says, before changing anything. Replace `vX.Y.Z`.

   ```sh
   git fetch https://github.com/just-every/run-vane.git 'refs/tags/v*:refs/tags/v*'
   git tag --list 'v*' --sort=v:refname
   git show vX.Y.Z:RELEASE.json
   ```

   Show it for every release after yours. `migrations` lists the database changes and
   `breaking` says whether anything that worked will stop. `agentUpdateInstructions`
   matters only for agents connected to Vane, and its last part, `Undo`, says what
   changes when you go back. CHANGELOG.md has the releases in between.
2. If Vane runs, write down last month's visitors and visits of each site. Then make a
   backup (step 1 of [Back up](#back-up-and-prove-that-the-copy-works)), but leave Vane
   stopped. Keep pending changes on hold. Never continue an interrupted journal
   import after an update. Follow [Restore a backup](#restore-a-backup) instead.
   Write down the commit you are on:

   ```sh
   git status --short
   git rev-parse HEAD
   ```

   Commit the company's own changes first if there are any.

   Before you stop Vane, copy the notes of tracking outages that somebody may still need, and
   look at the **Alert log** in each site's settings for lines that begin with `held`. Up to
   0.1.58 a daily tracking warning that quiet hours held is not sent later, not by the newer
   release either, so tell the owner what it says.
3. Merge, install and start. Starting applies the new migrations.

   ```sh
   git merge vX.Y.Z
   rer install
   rer dev --detach --idle-timeout 31536000
   ```

   In a conflict keep the company's name, colours and answers, and take everything
   else from the release. Never edit a file in `migrations/`.
4. Check: `/health` answers 200; the owner can open every site; the figures for last
   month are what they were; **Audit history** and **Settings** open; and the next
   scheduled run, within five minutes, went well. The start names a private server log;
   each run adds a line there with `"event":"scheduled"` and `"ok":true`.

Pending webhooks can go out after the start. If a report fell due during the update,
[check which dates it covered](#check-weekly-reports-after-a-restart). If a start is
interrupted, run it again. It goes on with the migrations that are left.

## Go back to the release before

The records stay as they are; only the program changes. Do not restore the backup for
this: that loses everything since. Do not use `git revert`: the next update would then
leave the reverted changes out.

From 0.1.71, first read
[Before you go back from 0.1.71 to 0.1.70](#before-you-go-back-from-0171-to-0170).
From 0.1.70, first read
[Before you go back from 0.1.70 to 0.1.69](#before-you-go-back-from-0170-to-0169).
From 0.1.69, first read
[Before you go back from 0.1.69 to 0.1.68](#before-you-go-back-from-0169-to-0168).
From 0.1.68, first read
[Before you go back from 0.1.68 to 0.1.67](#before-you-go-back-from-0168-to-0167).
From 0.1.67, first read
[Before you go back from 0.1.67 to 0.1.66](#before-you-go-back-from-0167-to-0166).
From 0.1.66, first read
[Before you go back from 0.1.66 to 0.1.65](#before-you-go-back-from-0166-to-0165).
From 0.1.65, first read
[Before you go back from 0.1.65 to 0.1.64](#before-you-go-back-from-0165-to-0164).
From 0.1.64, first read
[Before you go back from 0.1.64 to 0.1.63](#before-you-go-back-from-0164-to-0163).
From 0.1.63, first read
[Before you go back from 0.1.63 to 0.1.62](#before-you-go-back-from-0163-to-0162).
From 0.1.62, first read
[Before you go back from 0.1.62 to 0.1.61](#before-you-go-back-from-0162-to-0161).
From 0.1.61, first read
[Before you go back from 0.1.61 to 0.1.60](#before-you-go-back-from-0161-to-0160).
From 0.1.60, first read
[Before you go back from 0.1.60 to 0.1.59](#before-you-go-back-from-0160-to-0159).
From 0.1.59, first read
[Before you go back from 0.1.59 to 0.1.58](#before-you-go-back-from-0159-to-0158).
From 0.1.58, first do what
[Before you go back from 0.1.58 to 0.1.57](#before-you-go-back-from-0158-to-0157) says,
while 0.1.58 still runs. Other people may have to act, so allow time for it.

1. Read the `Undo` part of the newer release's `agentUpdateInstructions`. If the
   newer release brought migrations, they stay in place, in the database and as files:
   without the files the older release runs, but **refuses every backup** with
   `migration_ledger:unknown`.
2. Make a backup and leave Vane stopped. Then move the branch back to the commit you
   wrote down. The older release has its own, shorter copy of this file: read this one
   with `git show before-going-back:OPERATIONS.md`.

   ```sh
   rer dev --stop
   git branch before-going-back
   git reset --keep COMMIT_BEFORE_THE_UPDATE
   git checkout before-going-back -- migrations
   git diff --cached --quiet || git commit -m "Keep the migrations that the database already has"
   rer install
   rer dev --detach --idle-timeout 31536000
   ```
3. Make the same checks as after an update, and a new backup. Tell the owner what `Undo` says will look
   different again, and that no visits were counted while Vane was stopped.

### Before you go back from 0.1.71 to 0.1.70

1. Stop writers and scheduled jobs and back up as above. Return only the signed
   0.1.70 Worker (`637df8c88c0e3053ca6d319f8017cd2ad9ff36e3`) and its matching
   assets together on the same current stores. Keep migrations through 0140,
   erasures, settings, decisions, replay deadlines, keys, grants and revocations.
   Do not import, rewind a store or feed, or replay work.
2. A copy on your own computer then again tells you to put its script on a public
   website. Do not follow that: nothing there would be counted.
   [Put Vane online first](README.md#deploy) and use the online copy's script.
3. Never resume an interrupted journal import on either release. Leave it stopped
   and reconcile it as described
   [above](#reconcile-site-rules-and-decisions-after-a-restore).
4. Make the same health, site access and audit checks as after an update. A
   restart can send pending webhooks and overdue reports. Check the
   [report periods](#check-weekly-reports-after-a-restart) without resending.

### Before you go back from 0.1.70 to 0.1.69

1. Stop writers and scheduled jobs. Freeze delivery, approvals and retries.
   Keep the current stopped store, both journals, backups, private settings,
   migrations through 0140, decisions, replay deadlines, grants and revocations.
   Leave interrupted or mixed copies isolated. Reconcile them as described
   [above](#reconcile-site-rules-and-decisions-after-a-restore).
2. Return only the signed 0.1.69 Worker
   (`ed797e6ea663ff93ad4fc6596910352627d1a121`) and its matching assets together
   on that same current store. Do not import, rewind a store or feed, or replay
   work. The older installer can reopen a request, lose a rule or change a
   replay deadline. Changing code cannot undo a previous import.
3. Do not run the 0.1.69 Claude Code command. It contains the key. Stop exposed
   and prior keys in Vane and [remove only verified client entries](docs/agents.md#change-or-stop-a-key).
   Retain agent IDs and their rules. Protect client settings and backups.
4. Keep disabled features off. Before releasing any hold, check health, site
   rules, pending requests, audit history and access against the current store.
   A restart can send pending webhooks and overdue reports. Check the
   [report periods](#check-weekly-reports-after-a-restart) without resending.

### Before you go back from 0.1.69 to 0.1.68

Pause click handlers that rely on manual pageview acceptance. Remove any
listeners already attached, including on open pages. Back up as above.

1. Restore the signed 0.1.68 Worker (`d5ace9cda07da3c2ab5e5c15f8acf2e30a8825e5`)
   and its matching assets together. Keep the same stores, migrations through
   0140, erasure journal, settings, approvals, keys and grants. Leave disabled
   collection and reporting off. No migration or data restore is needed.
2. Repeat the health, site access and audit checks above. Check a fresh load
   uses the matching tracker. On 0.1.68, `onAccepted` is ignored.
   `vane:ready` fires before collection, and the pageview promise can finish
   even for a refusal or a skipped duplicate. Keep dependent handlers off.
3. When updating again, test the [manual example](docs/collection.md#count-clicks-only-after-a-manual-view-is-accepted)
   locally with a delayed response. After a fresh allowed view succeeds,
   only a new click should count. Remove the listener on navigation or
   withdrawal. Require fresh acceptance on return or after a new grant.
   Never replay earlier views or clicks.

### Before you go back from 0.1.68 to 0.1.67

Pause promotion rankings and the exports or programs that act on them.
Back up as above. Keep the private comparison with its original tags,
`campaignIdentity`, filters, goal revision, local dates, coverage in both
periods and read time. Keep gross, cumulative refunds, net and the two
exposure counts by currency with each decision.

1. Put back the signed 0.1.67 Worker (`ed58014cd64e906797efdadaeb755406b9bcb129`)
   and its matching assets together. Keep the same stores, migrations through
   0140, erasure journal, settings, approvals, keys and grants. Leave disabled
   reporting off. No migration or data restore is needed in either direction.
2. Repeat the health, access and audit checks above. On 0.1.67 the agent
   only checks today's cutoff. After an extension, net can read `recorded`
   again. The confirmed orders panel and checkout downloads lose the
   warnings. The [two campaign files](docs/movement.md#check-each-exact-campaign)
   lose their final identity column and the report loses its qualifiers.
   Different tags can then look alike in both files.
3. After updating again, check the same ended periods, download both files
   again and match each exact filter and amount. [Reconcile the same orders
   and cumulative refunds](docs/checkout-webhook.md#when-retention-cuts-off-refunds)
   with checkout and billing by currency at the same time, allowing equal
   time for returns. Never replay refusals or recover erased records. Resume
   only decisions supported by the evidence.

### Before you go back from 0.1.67 to 0.1.66

Pause campaign rankings and any exports or programs that act on them.
The same visits can earn credit under a different campaign on 0.1.66.
The same checkout net can say `recorded` again without a refund warning.

1. Back up as above. While 0.1.67 is available, keep a private comparison of
   each affected site's exact entry labels, untagged visits, landing paths,
   local dates, filters, goal and revision, counts and coverage. Include
   the time of the read and each currency's gross, cumulative refunds,
   net, `refund_limited_orders` and `coverage.refund_retention.cutoff_day`
   where present. Keep the original evidence of gaps with the decision.
2. Switch the server and matching assets together to signed `v0.1.66`
   (`7bd6049e5bce5bc8d0438c5a8d0aaecfa1c66740`). Use the same stores,
   migrations through 0140, erasure journal, keys, grants, settings and
   histories. Keep reporting off where disabled. Neither direction needs
   a migration or a data restore. Never rewind an erasure or resend a
   refused delivery to fill a gap.
3. Repeat the health, access and scheduled checks above. On 0.1.66, a
   linked event across midnight can change campaigns. Later pages can
   qualify a visit too early in a running comparison. An earlier-only entry
   path can disappear and an old match can validate a new rule. Withhold
   affected decisions even if the totals agree.
4. When returning to 0.1.67, switch both parts together and repeat the
   checks on the same ended periods under one goal revision. Compare
   [each exact campaign](docs/movement.md#check-each-exact-campaign).
   Review the outage notes and use each report link's exact filter if
   spreadsheet labels collide. Reconcile [checkout and billing](docs/checkout-webhook.md#when-retention-cuts-off-refunds)
   by original order and currency with equal time for refunds. Resume only
   the comparisons you can support. An absent warning cannot rule out
   missing refunds under an earlier retention setting.

### Before you go back from 0.1.66 to 0.1.65

No stored row changes and no migration comes or goes, so backups made on either release restore on both.
Keep the same stores and every migration through 0140. The counts are the same on 0.1.65, but it no
longer says which of them were observed:

- **Stats API, `query_stats` and both campaign files.** `visit_evidence`, `compare.visit_evidence` and the
  two evidence columns do not exist. A period with no visits recorded reads as 0, like a real zero.
- **Campaign comparison.** The table shows `0 / 0` and a change against a period that was never observed.
- **`vane.stats.query`.** A period before collection is still null with `no_source`. A silent compared
  period after collection began reads as 0 without the reason `no_visits`.

1. While 0.1.66 still runs, download **Campaign comparison** for every comparison in use: one file for
   each site, goal, pair of periods, segment and set of filters. Keep these originals, with
   `visitEvidence` and `previousVisitEvidence`. Keep saved API and agent answers with theirs.
2. Pause what depends on them: decisions to keep, drop or fund a campaign, and programs or exports that
   read campaign counts. Tell their readers. A program that needs the evidence fields must stay off.
3. Then go back, with the server and its assets of 0.1.65 together.
4. Count both periods again on 0.1.65 before anyone acts, and set each count beside its original
   evidence. Withhold every comparison whose original says `no_visits`. For dates without an original,
   ask `vane.stats.query` for each period by itself, as the selected dates: `no_source` or the reason
   `no_page_loads` means that nothing was recorded, so the 0 is no baseline.
5. After the next update to 0.1.66 or later, download the same comparisons again. Start the paused work
   only when counts and evidence agree with the originals. Visits erased or past their retention since
   then can explain a lower count or a new `no_visits`.

### Before you go back from 0.1.65 to 0.1.64

No stored row changes and no migration comes or goes, so backups made on either release restore on both.
Keep the same stores and every migration through 0140. Campaign figures are less complete on 0.1.64,
and nothing on the page says so:

- **Campaign lists of the Stats API and `vane.stats.query`.** A campaign that had visits only in the
  compared period is missing, and the earlier visits without a tag are not given. With a goal filter, one
  invented example kept two of four earlier matches. The totals are right, so the rows no longer add up.
- **Campaign comparison.** The table and its file do not exist. **UTM campaigns** lists only campaigns
  of the selected period, its `previous` counts visitors, and its file names no goal, dates or filters.
- **A goal that was not in use yet** shows zero matches in **UTM campaigns**, not an empty figure.

1. While 0.1.65 still runs, download **Campaign comparison** for every comparison in use: one file for
   each site, goal, pair of periods, segment and set of filters. Keep these originals.
2. Pause what depends on them: budget changes, decisions to keep or drop a campaign, and programs or
   exports that read campaign lists or either campaign file. Tell their readers.
3. Then go back, with the server and its assets of 0.1.64 together.
4. Count again on 0.1.64 before anyone acts. For each goal and scope read `vane.stats.query` with `goal`,
   `dimension: "utm_campaign"`, `unit: "visits"`, `dates: "site"`, the same filters and the same two
   periods. That read is right on 0.1.64 too. Compare matches and visits of both periods, for each
   campaign, for no tag and in total, with the originals. If they differ, keep the work paused.
5. After the next update to 0.1.65 or later, download the same comparisons again. Start the paused work
   only when they agree with the originals. Visits erased or past their retention since then can explain
   a lower count.

### Before you go back from 0.1.64 to 0.1.63

No stored row changes and no migration comes or goes, so backups made on either release restore on both.
Some figures are wrong on 0.1.63, and nothing on the page says so:

- **Segments and links that name an address or an exact path.** In a page or entry page condition,
  0.1.63 does not know `blog.example.com/news` or `literal:/review*`. With **is** it counts zero visits,
  with **is not** every visit. Its alerts, email reports, chat reports, shared links and Stats API
  answers do the same, so an alert on a drop can go out although the visits are there.
- **Tables downloaded as CSV.** Conversions, rates and revenue of pages, channels, sources, UTM fields and
  places ignore the goal chosen in the report: 33.3% there can be 66.7% in the file. The goal's name
  written beside the file does not correct it.
- **A click on a page row.** It drops the address and reads a star as a pattern. On a site with several
  addresses the row's **Journeys** link answers `400`.

1. While 0.1.64 still runs, open **Filters and segments** in each site's report. Write down every segment
   with a Page or Entry page condition that names an address or says **exactly**, with its visits for one
   period that has ended.
2. Vane cannot pause a single report or alert. For each such segment write down the settings of its traffic
   alerts, email reports and chat reports, and remove them. Revoke its shared links or tell their readers
   not to use the figures. Stop the Stats API clients that send such a filter. Leave the segment itself.
3. Then go back, with the server and its assets of 0.1.63 together. Reports of whole sites, bare paths such
   as `/news` and typed patterns go on as before. On a site with several addresses do not use a page click
   there, and nowhere a CSV of a report with a goal chosen.
4. After the next update to 0.1.64 or later, compare each segment with the visits you wrote down. Only when
   they agree, set up its alerts, reports and links again and download the CSVs again.

### Before you go back from 0.1.63 to 0.1.62

No stored row changes and no migration comes or goes, so backups made on either release restore on both.
Some comparisons are wrong again on 0.1.62, and nothing on the page says so:

- **Last year around Feb 29.** Feb 28, 2025 is compared with Feb 28 and 29, 2024, and Feb 29, 2024 with nothing.
- **Today against a custom period of another length.** The earlier total leaves out days or hours.
- **Today when the clocks change** on that day or the compared day. The earlier total stops an hour off.

1. Before you go back, write down the figures of such comparisons that the owner still needs, each with its
   two date ranges.
2. On 0.1.62 use **A custom period** for a last-year comparison around Feb 29, and enter both dates. Compare
   only ranges that have ended.
3. A link made on 0.1.63 opens on 0.1.62, but one with **Automatic** and two very different lengths can
   answer `400`. Add `&interval=week` or `&interval=month` to it. A link with a custom comparison and matching weekdays
   can keep moved dates once somebody follows a link in that report, so keep the original dates.

### Before you go back from 0.1.62 to 0.1.61

No figure or stored row changes and no migration comes or goes, so backups made on either release
restore on both. Only the offline command `node src/vane/movement/mix.ts` and its guide are missing on 0.1.61.

1. Move the inputs, corrections and outputs that you saved for this command to a folder outside the
   checkout. Leave the first input and output as they are.
2. To run it again later, use a separate checkout of 0.1.62. It needs no database and no running site.

### Before you go back from 0.1.61 to 0.1.60

No stored row changes and no migration comes or goes, so backups made on either release restore on both.
One thing is worse on 0.1.60, and it gives no error: when `filters` in `POST /api/v2/query` is not a
list, 0.1.60 answers with figures for the whole site. A count of signups can then be the count of all
visits.

1. Before you go back, correct every client that 0.1.61 refuses with the error `filters`. The correct
   form gives the same figures on both releases, so leave the clients corrected.
2. Stop a client that you cannot correct, or tell its readers that its filtered figures are not to be used.
3. After you went back, compare one filtered figure of each client with the dashboard under the same filter.

### Before you go back from 0.1.60 to 0.1.59

No figure changes and no migration comes or goes, so backups made on either release restore on both.
Three things differ for people, so settle them with the owner first:

- **Reports with visitors only.** 0.1.59 does not know this choice. It sends such a report to
  nobody, and the send log says that the saved segment was removed. Nothing with revenue goes out in
  its place. The subscriptions stay stored and send again after the next update.
- **Shared links without conversions.** A link made on 0.1.60 without the goals report does not
  open on 0.1.59. Make a new link there only for a reader who may see how many conversions there were.
- **The public statistics page.** 0.1.59 shows the number of conversions on it again, whatever you
  published. If nobody outside may see that number, turn the page off before you go back.

Then compare the hostnames by hand each week: 0.1.59 names a silent hostname later, warns about an
address you have closed, and does not say that a change of consent lowered the figures.

### Before you go back from 0.1.59 to 0.1.58

Nobody has to do anything first, and no figure changes. Tell the owner what 0.1.58 does not do:

- **A lost tag.** 0.1.58 names no hostname or page that was silent for part of a day, not in a
  warning, a report or an agent's answer, and it does not say that one visitor made a large part
  of a day. Its warning watches the whole site only. So compare the hostnames by hand each week.
- **A warning that is waiting.** A daily tracking warning that quiet hours still hold is not sent
  by 0.1.58. Look under **Tracking health** in the site's settings before you go back.
- **Tracking outages.** 0.1.58 shows their times and not their notes, and it cannot correct one.
  The notes stay stored and are there again after the next update. If somebody removes an outage
  on 0.1.58 to record it anew, its note is gone, so copy it first.
- **Maintenance through midnight.** Those windows are stored as two and go on working. A new one
  has to be entered as two on 0.1.58: until 24:00, and from 00:00 on the next day.

Keep `migrations/core/0140_vane_gap_notes.sql` in place, as step 2 above does, and restore every
backup made on 0.1.59 with 0.1.59. A fresh 0.1.58 refuses such a backup with
`migration_ledger:unknown:0140_vane_gap_notes.sql` and restores nothing. An archive downloaded
under **Data history** is refused too when it holds an alert or an outage. A backup made on
0.1.58 restores on 0.1.59.

### Before you go back from 0.1.58 to 0.1.57

Release 0.1.57 knows neither a reset second step nor the question whether a restored copy
is the live one. Answer both while 0.1.58 still runs.

- **A reset authenticator.** Under **Audit history**, look for **Reset a second step**.
  Each of those people signs in and sets up the new authenticator first. Until then 0.1.57
  lets them in with their email alone, unless **Sign-in security** requires an authenticator
  of everybody. That requirement also refuses the API keys, events tokens and agents of
  everybody who has none yet, and events sent meanwhile are lost unless they are sent again.
  This lists who has not done it yet; on Cloudflare run the same query in the D1 console. A
  person who was removed since is not listed and need not act: do not let them in again on
  0.1.57.

  ```sh
  node_modules/.bin/wrangler d1 execute foundation --local --persist-to .wrangler/state \
    --command "SELECT o.email FROM vane_second_step_resets r JOIN oa_operators o ON o.id=r.operator_id \
      WHERE o.status='active' AND o.id NOT IN (SELECT operator_id FROM vane_totp_credentials)"
  ```
- **A restored copy that still asks *Is this the live Vane?*** 0.1.57 does not ask: from its
  first scheduled run it sends to clients, chat rooms, webhooks and the export bucket. Is it
  the live one, stop the old Vane and press **This copy is the live one** first. Is it a
  rehearsal, never start 0.1.57 on it: while the original runs, everybody would get
  everything twice. If you went back without an answer, 0.1.58 may ask again after the next
  update and hold everything until the owner presses.
- **Order IDs.** 0.1.57 refuses an event whose `orderId` is a number, holds other characters
  than letters, digits, `-` and `_`, such as `#1001`, or belongs to another event than
  `Purchase`; that money is not recorded. It also counts a receipt again when it is loaded
  again. Take such IDs out of the website first, also in Google Tag Manager.

## Mend an installation that stopped working

Look in this order. Do not start Vane or run `rer setup` before step 1 is answered.

1. **Is `SESSION_SECRET` missing or new?** Look for the name in `.dev.vars` without
   printing the value (`grep -c '^SESSION_SECRET=' .dev.vars`), and compare the file with
   the backup's (`cmp`). `rer dev` and `rer setup` write a new secret when none is there
   and say nothing, and `rer doctor` advises just that; every connection is then locked
   and says so in **Settings**. Stop Vane, put the line back from the backup's
   `.dev.vars` (hosted: the `.secrets.env` file in `.rer/deploy/`) and start: everything opens
   again, and webhook messages that were held go out. Only when the old value is gone,
   enter each connection again.
2. **Back up what is there** before you change anything else: the export, `.dev.vars` and
   the source bundle, without the last line that starts Vane.
3. **Is it running?** Open `/health`. A local Vane does not start again with the
   computer. Start it with
   `rer dev --detach --idle-timeout 31536000`. Vane checks for work every five
   minutes. Pending webhooks can go out, even old ones. For each report schedule
   Vane picks the [first period it missed](#check-weekly-reports-after-a-restart).
   If tracking stopped, have the owner record the actual gap in each affected site's
   time zone under **Settings → Tracking outages**. Visits missed then remain unknown.
4. **Did an update stop half way?** `rer doctor` does not notice it. Run
   `rer dev --detach` again and it applies the migrations that are left. When Vane runs,
   but pages fail since an update, [go back to the release before](#go-back-to-the-release-before):
   a restore would lose everything since the backup.
5. **Has a provider refused a key?** **Settings** shows the last result of the
   scheduled export and of Bing, Google and GitHub. HTTP 401 or 403 means a wrong or
   expired key. Only the owner can make a new one, at the provider; enter it on the
   same form. The export then sends the days it missed.
6. **Did one scheduled job fail?** The server log that `rer dev --detach` names at its
   start has a line for each run and the error above it. The other jobs go on.

When Vane runs and only the owner cannot get in, nothing is broken: see
[A lost authenticator](docs/sign-in-security.md#a-lost-authenticator), or
[an outage of the identity provider](docs/sign-in-security.md#owner-recovery-during-an-identity-provider-outage).

### Check weekly reports after a restart

At the first check after an ordinary restart, Vane uses the due date saved
for each active email subscription and chat schedule. If several periods are
due, it selects **only the oldest**. It advances the schedule to the first
time strictly after the check. Later checks never fill in the skipped periods.
A [restored backup](#restore-a-backup) closes overdue reports with the reason
`not sent` because they may already have gone out.

A weekly report covers the seven calendar days before its due date in the site's
time zone. Suppose a site in New York has a report due every Monday at 08:00.
When Vane stops, the next one is due Oct 26, 2026. The first check after the
restart runs on Nov 16 at 08:00.

| Due at 08:00 | Week (both dates included) | What happens |
| --- | --- | --- |
| Oct 26 | Oct 19–25 | Prepared on Nov 16 |
| Nov 2 | Oct 26–Nov 1 | Skipped |
| Nov 9 | Nov 2–8 | Skipped |
| Nov 16 | Nov 9–15 | Skipped |
| Nov 23 | Nov 16–22 | Next scheduled report |

At 07:55 on Nov 16 the same check would still pick Oct 19–25, but the report for
Nov 9–15 would be due five minutes later.

1. **Find the missing weeks.** As owner or administrator, open the site's
   **Settings → Email reports**. For each **Recipient**, compare the weeks you
   expected with **Period**. The email subject shows the same inclusive dates.
   **Prepared** is the date of the entry in UTC.
   The subscription's **next** is the next due time on the site's clock. Only the
   latest 20 sends across the site appear here. A missing row alone cannot tell
   you whether Vane skipped a week.
2. **Check delivery.** Read **State**, **Attempts**, **Reason** and **Provider
   report** together. An older `pending` email can retry alongside the new one.
   Temporary mail failures can add attempts to the same report after 15 minutes,
   then 2 hours, then 12 hours. In local development the state can say `sent`
   while the reason says nobody received it. With a provider, `sent` means the
   provider accepted it. A bounce can still follow. A delivery event confirms
   receipt by the mail server only. A `report.generated` webhook confirms only
   that Vane prepared the report.

   For chat, read the dates in the message. **Settings → Chat reports → Delivery
   log** shows the attempt time and outcome. Acceptance alone cannot confirm a
   channel post. Vane does not retry an `uncertain` post.
3. **Recover the figures without sending again.** Leave the schedules in place.
   Open the site's **Overview** with no extra filters. If the report used a saved
   segment, open **Filter** and select that segment's name. Under **More options**
   set **From** to the first day and **Until (exclusive)** to the due date.
   For Oct 26–Nov 1 enter `2026-10-26` and `2026-11-02`. Choose **The previous
   period** under **Compare with** and press **Update report**. Repeat for each
   missing week. For a private copy use **Coverage → Download tables as CSV**.

Only figures Vane recorded and still holds can be recovered. Do not resubscribe
a reader or replay a send to fill a gap. Tell the owner which weeks were skipped,
which deliveries failed or remain uncertain and which days went unmeasured.

## Delete a person

Vane stores no name or address of a website's visitors. Look for these:

1. **Someone who receives reports.** As owner open a site's **Settings → Email
   reports → Erase an email address**. It removes the address from every site's
   subscriptions, sends, mail stops and the audit history.
2. **A team member.** Remove them on the **Team** page. That ends their access, their
   own subscriptions, the API keys they made and the company agents that act for them. The
   account's name and address stay in the installation's sign-in records, and the owner
   sees them under **Removed people**; say so to the owner. A key in **Settings** that
   somebody removed before release 0.1.58 made is refused already, but may still be
   listed: revoke it there.
3. **Names in free text.** Search notes, segment names and alerts yourself.
4. **Outside Vane.** Report emails already received, files in the export bucket and
   messages in Slack or Teams are not Vane's to delete. Name them to the owner.
5. **In the database file.** A local database keeps deleted text in unused space until it
   is overwritten. A new backup does not hold it, so an installation restored from that
   backup into a new folder is clean. Say so rather than that every trace is gone. An
   older backup restored with `--journal` leaves such text behind too: back that
   installation up and restore the new backup into another folder when it must be clean.

Backups made before the deletion still hold the person. Take a new backup now, then
delete the older ones when the owner agrees. If an older one is ever restored, give
the import a newer export with `--journal`, as in [Restore](#restore-a-backup): the
person stays deleted, and unsubscribes, mail stops, removed access and revoked keys stay
as they are.

## Erase a website

Open the site's page with `?section=history`, prepare one of these, and let the owner
approve it under **Approvals**. Neither can be undone.

- **Prepare history erasure** deletes the visits, imported history and every figure made
  from them. The site, its settings, connections, reports and scheduled export stay, and
  so does the bare number of accepted requests per day. New visits are counted again
  until the script is taken off the website.
- **Prepare site deletion** removes the history and the site with all of its settings.

Files in the export bucket stay; name them to the owner. Take a new backup afterwards.
Backups made before still hold the site, and an import refuses them together with a
`--journal` made after the erasure, before it writes anything. Restore the later export
alone then: give it with `--input` and leave `--journal` out.

## Hosted on Cloudflare

Use the folder that Vane was deployed from. Give `CLOUDFLARE_ACCOUNT_ID` and
`CLOUDFLARE_API_TOKEN` in the private environment, never on a command line. For a backup
the token or connection must be allowed to export the database. The permission **D1: Edit**
for that account covers it, and a connection that may export needs nothing wider. If
Cloudflare refuses the right, the export says so and no backup is made: ask the owner for
it, and do not take the refusal for a finished backup. After any other failure it gives
Wrangler's own words and what to try next.

The export finds the database in the record of the deployment, a `.json` file in
`.rer/deploy/`. A deployment made through a Business has a record under another name than
`production.json`, and that is found too. If the folder holds the records of several
databases, the export names them and copies nothing: ask the owner which one, and set
`VANE_REMOTE_DATABASE_ID` to its id. Without a record, set that and `CLOUDFLARE_ACCOUNT_ID`.
The id is `id` under `owned.d1` in the record, and Cloudflare shows it under **D1** on
the page of the database.

- **Back up:** `rer export --target remote --output exports/DATE.rer`.
  Vane answers nothing while Cloudflare makes the copy, usually a few seconds. Copy
  `.rer/deploy/` with it, which holds the record of what was deployed and, when Vane was
  deployed from this folder, `SESSION_SECRET` in a file ending in `.secrets.env`. If no
  such file is there, ask whoever deployed Vane where the secret is kept. Prove the copy
  locally as above. The SQL file that `wrangler d1 export` writes does not load again
  with `wrangler d1 execute`; use the archive.
  The archive holds every record: visits, goals, settings, the team's and report
  readers' names and addresses, and the audit history. Connections are in it sealed with
  `SESSION_SECRET`, API keys and share links only as hashes. Not in it: `SESSION_SECRET`,
  sign-in sessions, checkout secrets and the GitHub release key. Keep it like the local
  backup folder: private, encrypted and off this computer. The first backup writes one
  random name for the installation into its database, so that a later archive is known as
  its own; nothing else is changed there.
- **Restore:** see [Restore onto Cloudflare](#restore-onto-cloudflare) below. It has not
  been tried on a real account. Restore locally first: the records are then safe and can
  be read while you go on.
- **Update:** back up, merge as above, then `rer deploy --dry-run` and `rer deploy`
  with the same `--env-file`. The database stays; new migrations are applied.
- **Go back:** move the branch back as above, with the migrations kept, and run
  `rer deploy` again.
- **A setting is missing after a deploy:** `rer deploy --set-secret NAME` with the
  value from the backup in the private environment. Never `--rotate-secret
  SESSION_SECRET`: that locks every stored connection.

`rer deploy --dry-run` makes no provider request, so it does not prove the account,
the mail sender or the hosted health. First deployment:
[README.md](README.md#deploy). All flags: [RUN-LOCALLY.md](RUN-LOCALLY.md) and
`rer describe`.

### What a later export keeps ended

This is what `rer import --input OLDER --journal LATER` does with each kind of stop that
came after the older backup. Without `--journal` the older backup counts alone.

| Ended after the backup | In the restored copy |
| --- | --- |
| A site or its history was erased, or retention was applied | **Refused.** Restore the later export alone. |
| The ownership was handed over | **Refused.** Restore the later export alone. |
| An agent's site edit is missing from the backup, an approved edit would reopen, or a waiting edit has a different site or proposal history | **Refused.** [Reconcile the rules and decisions](#reconcile-site-rules-and-decisions-after-a-restore) before resuming. |
| The same site version has different contents or approved proposals in the two exports | **Refused.** Check the actual site rules in both copies. |
| A person was removed, lost sites, was made a member, or their access was ended by your company directory; a client user or a client's site was removed | Stays so. Everybody but the owner waits for a new invitation in any case. |
| An account got another email address | The new address counts. |
| Single sign-on or an authenticator became required; a recovery code was used; an address domain was taken off the company sign-in | Stays so, with the authenticators that belong to it. |
| A lost authenticator was reset | Stays gone, with its recovery codes. That person sets up a new one first. |
| An email address was erased, or a reader unsubscribed; mail to an address stopped after a bounce or complaint | Stays so. |
| Alerts, share links, webhooks, browser alerts, chat connections and their reports, notes and saved segments were deleted | Stay deleted. A segment that was changed lets through what it does now. |
| API keys, directory credentials, annotation secrets, GitHub release keys or collection proxies were revoked or replaced | The old one opens nothing. |
| Google, Bing or the daily export was disconnected or connected anew | The old connection is gone. Where there is a new one, connect it again. |
| Consent became required, the public statistics page was closed, retention became shorter, or something was excluded from collection | Stays so: these settings follow the later export whole. |
| Questions to a model, click maps, follow-up reminders or a client's own look and address were switched off | Stay off. |
| An agent was stopped, all agents were paused, records coming in were switched off, a lasting yes was taken back or a delegation was ended or narrowed | Stays so, under the latest rules. A delegation that was given anew is given once more. |
| An agent request was answered or expired, a settings proposal was rejected, a follow-up item was taken or resolved, or a kind of suggestion was dismissed | Does not wait or come back. An unchanged request still waiting keeps its original deadline. |
| The company settings that come from your Business were stopped | Stay stopped. |
| An import of older figures was undone | **Comes back**, and the import names the site: undo it again under **Data history**. |
| The checkout webhook, the connection for GitHub pull requests or approved redirects ended, or an own key from `/agents/keys` was stopped | In no archive, so none comes back. |

A refusal comes before this attempt writes any data. Check the later export for
completeness and for work on either copy since it was made.

### Restore onto Cloudflare

The archive goes into a fresh deployment that nobody has used yet. `rer deploy` claims
its owner by itself; the backup's own owner takes that place. A deployment in which
anybody did something else is refused.

1. When you have a later export as well, first restore the archive locally with
   `--journal`, do not start that copy, export it, and import that export below:
   `--journal` works for a local restore only, and without it everything that was ended
   since the backup is back.
2. Copy `.rer/deploy/` to a private place outside the folder. `rer deploy --remove`
   deletes it, with the only `SESSION_SECRET` in this folder.
3. Is the database gone, but the Worker still there? `/health` answers 200 even then, and
   `rer deploy` fails. Clear the rest away with `rer deploy --remove`. It asks nothing and
   **deletes a database that still exists as well**: look at the account's D1 list first,
   and take an export of whatever is still there.
4. Put back `production.secrets.env` alone, not `production.json`, and deploy.

   ```sh
   mkdir -p -m 700 .rer/deploy
   cp -p ../vane-backup-2026-11-22/deploy/production.secrets.env .rer/deploy/
   rer deploy --env-file PRIVATE_FILE
   ```

   It says that it reused the kept `SESSION_SECRET`. The owner's address, the mail sender
   and its key are not in a backup: give them in the private environment as at the first
   deployment.
5. Stop its scheduled runs before the first one, within five minutes: remove the Worker's
   Cron Trigger in the Cloudflare dashboard, under **Settings → Triggers**, or send `[]` to
   `PUT /accounts/ACCOUNT_ID/workers/scripts/WORKER/schedules`.
6. Import. The database ID is the `id` under `owned.d1` in the new `.rer/deploy/production.json`.

   ```sh
   export VANE_REMOTE_DATABASE_ID=DATABASE_ID VANE_REMOTE_TRANSFER_PAUSED=1
   rer import --target remote --input exports/vane.rer --yes
   ```

   It takes about two minutes. Lines such as `Broken pipe` do not matter when it ends with
   `Restored the hosted install`; go on here and not with the `rer setup` that it names. If it
   is cut off, run the same command again.
7. Prove it: `rer export --target remote --output exports/restored.rer`, then
   `compare-archives.mjs` as for a local copy, with `.rer/deploy/production.secrets.env` in
   place of `.dev.vars`.
8. Run `rer deploy` again. It keeps the owner and the records and puts the schedule back.
   Then go on with steps 5 and 6 of [Restore a backup](#restore-a-backup). The owner signs in by email
   at the address that the deploy prints and confirms **Finish setup** once more; no page
   opens before that. `rer signin --mail` sends that email and so proves that mail works,
   and `rer signin` makes a private link without mail, which is also the way in where single
   sign-on is required ([step 4](#restore-a-backup)). If the address is the old one, the
   websites go on reporting: check that a new visit arrives.

## Before you change the program

Run `rer check --profile first-party` and `rer verify`. Applied migration files stay
byte for byte; a schema change needs a new one. Never put a credential, a secret or a
local resource ID in the source.
