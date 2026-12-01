# Upgrade a business copy of Vane

Keep Vane history in your Git repository and commit local changes on your
business branch. Put installation presentation, the site category label and
new-site defaults in `src/vane.profile.json`. This file belongs to your
installation. The seed ships without it. It is build-time configuration and
may be visible to browsers, so keep credentials in private installation settings.
See [Kettle & Crumb](../examples/kettle-and-crumb/README.md) for a working profile.

## Prepare a rehearsal checkout

Record the running commit and intended upstream tag. Stop the local listener and
take a [backup](history.md) on the running version. Keep the previous source,
lockfiles and backup together. For hosted installations, use the backup
procedure for the actual database.

Review upstream release notes, the diff and new migrations. A worktree shares
Git history and starts with its own local data. From the business branch:

```sh
git remote add upstream https://github.com/just-every/run-vane.git
git fetch upstream --tags
git worktree add -b rehearsal/seed-upgrade ../vane-upgrade HEAD
cd ../vane-upgrade
git log --oneline HEAD..UPSTREAM_TAG
git merge --no-commit --no-ff UPSTREAM_TAG
```

Substitute the tag you reviewed for `UPSTREAM_TAG`. Skip remote creation if you
already have an upstream remote. If `origin` is the seed, use it to fetch.

## Resolve the update

Keep the upstream tool pins and their matching `pnpm-lock.yaml`. Reapply any
intentional local dependency additions and regenerate with the declared pnpm,
then run the frozen install through `rer install`. Resolve code conflicts
around retained business behavior one at a time. Preserve the SQL bytes of
applied migrations and use a forward migration to resolve schema changes. For
a conflicting edition lock, resolve source and manifests first. Run the edition
lock check from [AGENTS.md](../AGENTS.md) after the merge. If it reports drift,
stage the resolved files and regenerate the lock.

## Verify data and access

Restore the backup in an empty checkout at the source commit. If the releases
use compatible archive schemas and migration histories, a direct restore into
the new release is also possible. Otherwise restore on the source version,
merge the release into that restored checkout, reinstall and apply its forward
migrations to the rehearsal database. For Vane's local database, run
`pnpm exec wrangler d1 migrations apply foundation --local` after installing the
release pins. If you changed the database configuration, use its binding and
the same state directory the app uses. Check the release notes for additional
migration steps.

Start the rehearsal. Compare site IDs, approved settings, report totals and
import journals with the running version. Inspect a new-site proposal. Sign
in as a scoped colleague and try an allowed and a withheld site. For a restored
local practice account, follow the [local grant check](approvals.md#verify-a-restored-local-grant).
Run the quick checks in [AGENTS.md](../AGENTS.md) and the affected product
tests. Commit the merge and use the rehearsed procedure on the real
installation when ready.
To roll back after a migration, restore the pre-upgrade backup with its
matching source in a fresh checkout.

## What merged in the rehearsal

From tag `v0.1.1` to the `0.1.2` source snapshot at `84d5e8f`, a
downstream-owned profile file and its edition lock merged cleanly. The merged
lock passed its check, and both revisions had the same applied migration files.
A deliberately edited
`@runeditrun/rer` version on the same manifest line conflicted with the
upstream bump from `0.2.134` to `0.2.158`. The upstream changes also included
the matching lockfile, release metadata and runtime adapter files. The profile
reader ships with the adaptation work, so the historical tag was used to test
the Git merge and the resulting profile was exercised on the current Worker.
