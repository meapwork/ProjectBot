# Merging newer ProjectManager work

The git remote `projectmanager` points at ProjectManager and is **fetch only** (its push URL is
`no_push`). Nothing goes back to it from here.

ProjectBot's names were changed by `scripts/rename-upstream.mjs`. Running the same script on
upstream's tree first keeps the merge down to real differences.

This procedure has not been tried yet. Correct this page after the first merge.

1. Commit or set aside your own work, then `git fetch projectmanager`.
2. Make a worktree of the upstream branch on a temporary branch:

   ```bash
   git worktree add -b upstream-renamed ../pb-upstream projectmanager/main
   ```

3. From the root of that worktree, run ProjectBot's copy of the script. Upstream does not have the
   file.

   ```bash
   cd ../pb-upstream
   node ../ProjectBot/scripts/rename-upstream.mjs
   git commit -am "Rename upstream before merging"
   ```

4. Back in ProjectBot: `git merge upstream-renamed`.
5. Resolve conflicts, run `npm run check` and `npm run launch`, then remove the worktree and branch:

   ```bash
   git worktree remove ../pb-upstream
   git branch -d upstream-renamed
   ```

## What to expect

- The script changes code, launchers and package files. It does not change Markdown, so `README.md`,
  `AGENTS.md`, `ROADMAP.md`, `DESIGN.md` and `docs/` can conflict. Keep ProjectBot's versions and copy
  over what is new. Upstream's new gotchas go into `docs/GOTCHAS.md`.
- `scripts/owner-pages*.mjs`, `server/ownerPages.test.ts` and `owner-pages.config.json` were rewritten
  here. Keep ours.
- `server/db.ts` keeps upstream's `MIGRATIONS` in upstream's order. ProjectBot's own migrations are
  separate (`docs/DECISIONS.md`).
- `server/lan*.ts`, `remote.ts`, `cfAccess.ts`, `previewOrigin.ts` and their screens were removed here (`docs/DECISIONS.md`,
  19), all but `lanBundle.ts`. Upstream still changes them: keep them deleted.
- After merging, look for new names the script does not know, such as a new cookie or port.
