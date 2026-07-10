# Changelog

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
