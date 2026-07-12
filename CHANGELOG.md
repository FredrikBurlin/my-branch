# Changelog

## [0.4.0] — 2026-07-12

### Changed

- Merge-conflict detection no longer spends a dedicated `git diff
--diff-filter=U` call — conflicts are now identified directly from the
  unstaged diff that's already fetched on every refresh
- The "is this a git repository?" check is now cached per workspace root
  instead of re-run on every refresh (including on every file save)
- Packaged extension no longer bundles `resources/screenshots/`; the
  Marketplace listing renders them from GitHub instead (via the
  `repository` field in `package.json`), shrinking the installed package

### Fixed

- The `myBranchGit:` diff-content provider now validates that `ref` looks
  like a commit SHA/`HEAD`/empty before using it in a git command, closing
  a git argument-injection gap that was reachable if anything other than
  this extension's own "Open Diff" command opened a crafted `myBranchGit:`
  URI

## [0.3.0] — 2026-07-10

### Added

- Optional per-file diff stats (`+12 -4` line-count badges), off by default,
  toggled from the view title bar
- "Open Diff" context menu action — diffs a file against the resolved
  merge-base without leaving the tree
- Multi-select: Copy Path / Copy Relative Path / Copy File Name / Open to the
  Side / Stage all act on every selected file when more than one is selected
- "Stage" context menu action (works on single or multiple selected files)
- "Copy as Markdown List" — copies the current file list as a paste-ready
  bullet list (`` - `path` ``) for PR descriptions
- New `C` (merge conflict) status, distinct from `U` (untracked) — previously
  a conflicted file could be mislabeled as untracked since both used the
  same raw git status letter

### Fixed

- Opening a file from Source Control's Changes list (or anywhere else) no
  longer force-switches the sidebar to My Branch — active-file highlighting
  now only happens while the My Branch view is already visible, matching
  Explorer's behavior
- File status letter (M/A/D/R/U/C) no longer duplicated in the row text —
  VS Code already renders it as a decoration badge on the right for any
  status that has a real on-disk file; only deleted/conflicted files (which
  have no such file to decorate) still show their own letter

## [0.2.0] — 2026-07-10

### Added

- Compare-branch picker (toolbar button) — pick any local/remote branch from a
  recency-sorted list, or type one in; overrides `myBranch.upstream` for the
  workspace
- View header now shows the resolved compare branch
- Active editor file is highlighted/revealed in the tree, like Explorer
- Drag a file out of the list onto the editor area or a chat panel
- "Copy File Name" context menu command
- "Delete" context menu command (confirms, moves to trash)

### Changed

- Folder tree is now the default view mode (was flat list)

## [0.1.0] — 2026-04-02

### Added

- Sidebar view showing all files changed on the current branch since it diverged
- Flat list and folder tree view modes with toggle
- Status badges: M (modified), A (added), D (deleted), R (renamed), U (untracked)
- Show/hide deleted files toggle
- Click to open file
- Right-click context menu: Open to the Side, Reveal in Explorer, Reveal in Finder, Copy Path, Copy Relative Path
- Auto-detection of upstream branch with fallback to `main` / `master`
- `myBranch.upstream` setting to override the upstream branch
- Live updates on stage, commit, save, and branch switch
- View mode and filter preferences persist across sessions
