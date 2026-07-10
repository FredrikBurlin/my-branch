# My Branch — VS Code extension

Sidebar tree view that lists every file changed on the current git branch
(committed, staged, unstaged, untracked) relative to a merge-base. Publisher
`nordiccloudlabs`, extension id `myBranch`.

## Layout

- `src/extension.ts` — activation, command registration, wiring between the
  git layer and the tree view. `activate()` is the entry point; almost
  everything happens there.
- `src/gitService.ts` — all git access, via `execFile('git', ...)` (no git
  library dependency). Computes the merge-base, lists changed files, lists
  branches for the picker.
- `src/branchFilesProvider.ts` — `TreeDataProvider` + `TreeDragAndDropController`
  for the view. Builds either a flat list or a folder tree from `BranchFile[]`.
- `src/watcher.ts` — file-system + `vscode.git` API watchers that trigger
  refresh on commits/staging/branch-switches/saves.
- `src/types.ts` — `BranchFile`, `FileStatus`, `ViewMode`.
- `out/` — compiled JS (checked in? no — gitignored, build artifact).
- `my-branch-0.1.0.vsix` — a packaged build sitting in repo root; it is not
  rebuilt automatically by anything, don't assume it reflects current `src/`.
- `.sfdx/` — leftover Salesforce DX tooling, gitignored, unrelated to this
  extension. Ignore it.

## Conventions

- Always update `CHANGELOG.md` (under an `[Unreleased]` section, Keep a
  Changelog style) when you change behavior — this repo expects every
  user-visible change to be logged there, not just in commit messages.

## Build / run

- `npm run compile` (= `tsc -p ./`) — no bundler, just `tsc` to `out/`.
- `npm run watch` for incremental builds.
- No test suite exists in this repo.
- The only real way to verify behavior is launching the Extension
  Development Host (F5 in VS Code, per `.vscode/launch.json`). This cannot
  be done headlessly from a CLI coding-agent session — if you're an agent
  without a VS Code GUI, say so explicitly rather than claiming you verified
  UI behavior.

## Design points worth knowing before touching the tree view

- The view is created with `vscode.window.createTreeView` (not
  `registerTreeDataProvider`) specifically to get a `TreeView` handle — it's
  needed for `.description` (shows the resolved compare-branch in the view
  header) and `.reveal()` (active-file highlighting).
- `TreeView.reveal()` only works reliably if: (a) each `TreeItem` has a
  stable `id` (we use the file's `relativePath`, and `folder:<relPath>` for
  folders), and (b) `getParent()` is implemented. `BranchFilesProvider`
  caches the built tree (`_cachedRoots`/`_pathToNode`/`_parentMap`) rather
  than rebuilding it on every `getChildren()` call — rebuilding fresh nodes
  each time breaks element identity and silently breaks reveal.
- Drag-out (to the editor area or a chat panel) is implemented via
  `TreeDragAndDropController.handleDrag`, setting a `text/uri-list`
  `DataTransferItem`. `dropMimeTypes` is intentionally empty — dropping
  *into* the tree isn't supported.
- Compare-branch resolution precedence (see `refresh()` in `extension.ts`):
  workspaceState `compareBranch` (set via the branch-picker toolbar button)
  → `myBranch.upstream` config setting → auto-detect chain in
  `gitService.getMergeBase` (`@{u}` → `main` → `master` → `develop`).
  `getMergeBase`/`getBranchFiles` return `{ ..., label }` so the resolved
  branch name can be shown in `treeView.description`.
- View-mode default is `'tree'` (workspaceState key `viewMode`), not flat.
- Deleting a file uses `vscode.workspace.fs.delete(uri, { useTrash: true })`
  behind a modal confirmation, matching Explorer's delete UX. Files with
  status `D` (already deleted from disk) are short-circuited with an info
  message instead of attempting a delete.
