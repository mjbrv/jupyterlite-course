# course-site

## Commit, changelog and push

The GitHub remote is `origin` → `github.com/mjbrv/jupyterlite-course` (account `mjbrv`).

After every request that changed files in this repo:

1. Ask the user to approve the commit as usual. Commit only once they approve.
   Stage only the files this request changed; never sweep in unrelated
   modified or untracked files.
2. Right after the commit, push without asking again, by running
   `scripts/ship.ps1`. Do not push anything the user did not approve to commit.
3. Decide whether the change is **major**:
   - Major: a new feature or behavior, new files or folders, a change spread
     over several files, a refactor, new or changed dependencies, build or
     distribution changes, a removed feature.
   - Not major: typo or wording fixes, a small bug fix in one place, style
     tweaks, notebook content edits, test-only touch-ups.
4. Run, from the repo root:
   - Not major:
     `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/ship.ps1`
   - Major:
     `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/ship.ps1 -Major -Summary "<3-6 words>" -Description "<one or two lines on what changed and why>"`

   For a major change the script writes
   `docs/changelogs/<yyyy-MM-dd>/<N>. <few-words>-<yyyy-MM-dd-HHmm>.md`
   (N restarts at 1 each day), appends the entry under its date in
   `docs/changelogs/changelog.json` with the branch and commit, commits those
   two files, then pushes the branch with `git push -u origin <branch>`.
5. Never edit or renumber changelog entries that are already on `main`, never
   force-push, and never push straight to `main` unless the user says so; work
   goes on a branch and reaches `main` through a pull request.
6. If the push fails, report the error and stop; do not retry with `--force`.
7. Before creating a pull request, and again after merging `main` into the
   branch, check the changelog numbering against `main`:
   `git fetch origin`, then find the highest `N` that `origin/main` has for the
   same date (in `docs/changelogs/changelog.json` and that date's folder).
   Every changelog entry this branch adds for that date must come after it:
   renumber the branch's own entries to the last number on `main` + 1, + 2, …
   in time order. That means renaming the file (`git mv`), the `# N.` heading
   inside it, and the `counter` and `file` fields of its `changelog.json`
   entry. Example: if `main` already has a 4 for that day and the branch also
   added a 4, the branch's entry becomes 5. Commit the renumbering, then push
   it with `scripts/ship.ps1` (not major).
