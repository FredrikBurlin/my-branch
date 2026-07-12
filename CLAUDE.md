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
- `src/types.ts` — `BranchFile`, `FileStatus` (`M`/`A`/`D`/`R`/`U`/`C`),
  `DiffStat`, `ViewMode`.
- `out/` — compiled JS (checked in? no — gitignored, build artifact).
- `my-branch-*.vsix` — packaged builds sitting in repo root (`vsce package`
  output); not rebuilt automatically by anything, don't assume the latest one
  reflects current `src/`. Stale ones from prior versions aren't cleaned up
  automatically — fine to leave them, they're gitignored (`*.vsix`).
- `.sfdx/` — leftover Salesforce DX tooling, gitignored, unrelated to this
  extension. Ignore it.
- `resources/screenshots/` — README screenshot slots. As of this writing
  they're placeholders only (see `NOTES.md` in that folder) — no VS Code GUI
  has been available in any agent session so far to capture real ones.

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
- **Editor TypeScript vs build TypeScript — pin to the workspace version.**
  VS Code bundles its own TypeScript for IntelliSense/the Problems panel,
  which can be *newer* than this project's `devDependencies` TypeScript that
  `tsc`/`npm run compile` actually use (seen in the wild: VS Code 1.128
  bundled TS 6.0.3 vs the project's 5.9.3). The bundled 6.0.x mis-analyzed
  `@types/node@20` and reported every Node built-in import (`'path'`,
  `'child_process'`, `'fs/promises'`, …) plus `setTimeout`/`clearTimeout` as
  phantom "Cannot find name" errors — **none of which `tsc -p ./` reproduces**
  (it compiles clean). If the Problems panel shows those but the CLI build is
  green, it's this version skew, *not* a real error and *not* missing
  `@types/node`. `.vscode/settings.json` pins `typescript.tsdk` to
  `node_modules/typescript/lib`; the one manual step VS Code gates behind
  consent is Command Palette → "TypeScript: Select TypeScript Version" → "Use
  Workspace Version". **Never accept a "Quick Fix → Implement missing
  function" for these phantom errors** — doing so once stubbed local
  throwing `setTimeout`/`clearTimeout` into `watcher.ts` that hoisted over the
  real globals and silently killed the debounce, so the tree stopped
  refreshing on save/delete.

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
- **Don't try to build a custom Collapse All / Expand All toggle.** This was
  attempted (mutating cached `FolderItem.collapsibleState` + firing a full
  `onDidChangeTreeData` refresh, swapping two toolbar buttons via a
  `myBranch:allExpanded` context key) and reverted — it visibly did nothing
  except swap the icon. VS Code's tree view only applies `collapsibleState`
  the first time a node is rendered; mutating it later and firing a generic
  refresh does not re-collapse/re-expand already-rendered nodes. The native
  `showCollapseAll: true` option is the only reliable collapse mechanism
  (it operates at the widget level, bypassing the data provider entirely) —
  there is no API-level "expand all" counterpart, so don't offer one.
- The active-editor reveal listener guards on `treeView.visible` before
  calling `.reveal()`. Without that guard, opening any file elsewhere (e.g.
  clicking a file in Source Control's Changes list) force-switches the
  sidebar to My Branch, because `reveal()` on a hidden view makes VS Code
  show that view's container. Explorer's real auto-reveal never does this —
  it only updates when already visible — so match that, not the naive
  always-reveal implementation.
- **Merge-conflict detection**: `git diff --name-status` itself already
  reports unmerged paths with raw status letter `U` — the same letter our
  own untracked-file listing (`git ls-files --others`) uses for a completely
  different meaning. `getBranchFiles` now runs
  `git diff --name-only --diff-filter=U` separately and reclassifies any
  match to status `'C'` *after* the normal merge, so real conflicts and
  plain untracked files never collide under the same badge.
- **Diff stats are opt-in** (`showDiffStats`, off by default — it's an extra
  `git diff --numstat` round trip per scope on every refresh). Computed in
  `gitService.getDiffStats` from three `--numstat` calls (committed/staged/
  unstaged) merged with the *same* precedence used for status
  (untracked < committed < staged < unstaged). Untracked files have no diff
  to numstat against, so their line count comes from reading the file
  directly off disk (`fs.readFile`, with a null-byte sniff for binary) —
  deliberately avoids `git diff --no-index`, which exits non-zero whenever
  there *is* a difference (the normal case here) and would need extra
  plumbing through `execFileAsync`'s rejected-promise stdout.
- **"Open Diff"** renders the merge-base side of the diff through a
  read-only `vscode.workspace.registerTextDocumentContentProvider` on a
  custom `myBranchGit:` scheme (URI query = JSON `{ref, relativePath}`,
  content = `git show <ref>:<path>`), rather than writing temp files or
  reaching into the built-in `vscode.git` extension's private `git:` URI
  format. `git show` on a path that didn't exist at that ref naturally
  returns empty via the swallow-errors `git()` helper — which is exactly the
  right "all lines added" content for new/untracked files.
- **Multi-select** (`canSelectMany: true`) means context-menu commands can
  receive a second argument: the full current selection. `resolveFileSelection`
  in `extension.ts` normalizes `(item, selected?)` into a `FileItem[]`,
  filtering out any `FolderItem`s that might be selected alongside files in
  tree mode. Only Copy Path/Relative Path/File Name, Open to the Side, and
  Stage honor multi-select — Rename and Delete deliberately don't (no sane
  batch semantics for either).

## Branding assets

- No Marketplace gallery icon is wired up yet (`package.json` has no top-level
  `"icon"` field). When one is added it must be a **128×128px+ square PNG**
  with a transparent or brand-colored background, no baked-in text (illegible
  at list/search thumbnail size), referenced as `"icon": "resources/icon.png"`.
  `vsce package`/`publish` will fail if that path doesn't exist once wired in.
- `resources/icon-activity-bar.svg` (already present, used in
  `viewsContainers.activitybar[0].icon`) must stay a **single-color/monochrome
  SVG** — VS Code re-tints it per theme, so gradients or multiple fill colors
  won't render as intended. Roughly a 24×24 viewBox with ~2px padding.
