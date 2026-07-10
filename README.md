# My Branch

**Nordic Cloud Labs**

Instantly see every file changed on your current git branch — committed, staged, unstaged, and untracked — without leaving VS Code.

## Features

- **Branch-scoped file list** — shows only files that differ from where your branch diverged, not all modified files in the repo
- **All change types included** — committed, staged, unstaged, and untracked files in one view
- **List or tree view** — toggle between a flat file list and a folder tree
- **Native file icons** — uses your active icon theme (Material Icons, VSCode Icons, etc.)
- **Status badges** — each file is labeled `M` (modified), `A` (added), `D` (deleted), `R` (renamed)
- **Hide deleted files** — toggle deleted files on or off when you don't need them
- **Click to open** — click any file to open it directly (not a diff)
- **Right-click context menu** — Open to the Side, Reveal in Explorer, Reveal in Finder, Copy Path
- **Live updates** — refreshes automatically when you stage, commit, save, or switch branches
- **Smart base detection** — auto-detects your upstream branch; falls back to `main`, then `master`

## How It Works

My Branch finds the **merge base** between your current branch and its upstream (the commit where the branch diverged), then combines:

- `git diff <merge-base>..HEAD` — committed changes on your branch
- `git diff --cached` — staged changes
- `git diff` — unstaged changes
- `git ls-files --others` — untracked files

Files that were added and then deleted on the branch (net zero) are excluded automatically.

## Usage

Open any git repository in VS Code. The **My Branch** tab appears in the activity bar.

| Action | How |
|---|---|
| Toggle flat / tree view | Buttons in the view title bar |
| Show / hide deleted files | Eye icon in the view title bar |
| Refresh manually | Refresh icon in the view title bar |
| Open a file | Click it |
| Open to the Side | Right-click → Open to the Side |
| Reveal in Explorer | Right-click → Reveal in Explorer View |
| Copy file path | Right-click → Copy Path / Copy Relative Path |

## Configuration

| Setting | Default | Description |
|---|---|---|
| `myBranch.upstream` | `""` | Override the upstream branch used for merge-base calculation (e.g. `origin/develop`). Leave empty for auto-detection. |

**Example** — if your team branches off `develop` instead of `main`:

```json
"myBranch.upstream": "origin/develop"
```

## Requirements

- VS Code 1.93.0 or higher
- Git installed and available on your `PATH`

## Development

```bash
git clone https://github.com/FredrikBurlin/my-branch
cd my-branch
npm install
npm run compile
# Press F5 to launch the Extension Development Host
```

## License

MIT
