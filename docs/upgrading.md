# Upgrade a business copy of Vane

Keep Vane history in your Git repository and commit local changes on your
business branch. Put installation presentation, the site category label and
new-site defaults in `src/vane.profile.json`. This file belongs to your
installation. The seed ships without it. It is build-time configuration and
may be visible to browsers, so keep credentials in private installation settings.
See [Kettle & Crumb](../examples/kettle-and-crumb/README.md) for a working profile.

## Rehearse on disposable data first

1. Record the running commit and the intended upstream tag. Stop the local
   listener and take a [backup](history.md) at the running version. Keep the
   previous source, lockfiles and backup together. For hosted installations,
   use the backup procedure for the actual database.
2. Review upstream release notes, the diff and new migrations. Work on a branch
   made from the business commit. Use the release tag you reviewed as the merge
   target. A worktree shares Git history and starts with its own local data.

   ```sh
   git remote add upstream https://github.com/just-every/run-vane.git
   git fetch upstream --tags
   git worktree add -b rehearsal/seed-upgrade ../vane-upgrade HEAD
   cd ../vane-upgrade
   git log --oneline HEAD..UPSTREAM_TAG
   git merge --no-commit --no-ff UPSTREAM_TAG
   ```

   Skip remote creation if you already have an upstream remote. Substitute the
   actual tag for `UPSTREAM_TAG`. If you use `origin` for the seed, use it to fetch.
3. Keep the upstream tool pins and their matching `pnpm-lock.yaml`. Reapply
   any intentional local dependency additions and regenerate with the declared
   pnpm, then run the frozen install through `rer install`. Resolve code
   conflicts around retained business behavior one side at a time. Preserve the
   SQL bytes of applied migrations and use a forward migration to resolve schema
   changes. For a conflicting edition lock, resolve source and manifest files
   first, stage them, then run the edition authoring `lock` and `check` commands
   from [AGENTS.md](../AGENTS.md).
4. Rehearse restoring the backup into an empty checkout at the source commit.
   If the releases use compatible archive schemas and migration histories, a
   direct restore into the new release is also possible. Otherwise restore on
   the source version first, merge the release into that restored checkout,
   reinstall, and apply its forward migrations to the rehearsal database. For
   Vane's local database, run `pnpm exec wrangler d1 migrations apply foundation
   --local` from the checkout after installing the release pins. If you changed
   the database configuration, use its binding and the same state directory used
   by the app. Check each release's notes for extra migration steps.
5. Start the rehearsal. Compare site IDs, settings, report totals and import
   journals with the running version. Check a new-site proposal and verify a
   colleague's access to both an allowed and a withheld site. Run the quick
   checks in [AGENTS.md](../AGENTS.md) and the affected product tests. Commit the
   merge and use the rehearsed procedure on the real installation when ready.
   To roll back after a migration, restore the pre-upgrade backup with its
   matching source in a fresh checkout.

## What merged in the rehearsal

From tag `v0.1.1` to the `0.1.2` source snapshot at `84d5e8f`, a
downstream-owned profile file merged cleanly. A deliberately edited
`@runeditrun/rer` version on the same manifest line conflicted with the
upstream bump from `0.2.134` to `0.2.158`. The upstream changes also included
the matching lockfile, release metadata and runtime adapter files. The profile
reader ships with the adaptation work, so the historical tag was used to test
the Git merge and the resulting profile was exercised on the current Worker.
