import * as vscode from "vscode";
import { invalidateMergeBaseCache } from "./gitService";

export function createWatcher(
  workspaceRoot: string,
  onRefresh: () => void,
): vscode.Disposable {
  const disposables: vscode.Disposable[] = [];

  let debounceTimer: ReturnType<typeof setTimeout> | undefined;
  const debouncedRefresh = () => {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(onRefresh, 500);
  };

  const headRefresh = () => {
    invalidateMergeBaseCache(workspaceRoot);
    debouncedRefresh();
  };

  // Trigger 1: VS Code git extension repo state changes
  // (commits, branch switches, staging via the VS Code UI)
  try {
    const gitExt = vscode.extensions.getExtension("vscode.git");
    if (gitExt) {
      const api = gitExt.exports.getAPI(1);
      const repo = api?.repositories?.[0];
      if (repo) {
        disposables.push(repo.state.onDidChange(debouncedRefresh));
      }
      // If a repository is added later (e.g. opening a folder)
      disposables.push(
        api?.onDidOpenRepository?.(
          (repo: {
            state: { onDidChange: (cb: () => void) => vscode.Disposable };
          }) => {
            disposables.push(repo.state.onDidChange(debouncedRefresh));
            debouncedRefresh();
          },
        ) ?? { dispose: () => undefined },
      );
    }
  } catch {
    // vscode.git may not be available — fall back to fs watchers only
  }

  // Trigger 2: File system watchers on .git internals
  const indexWatcher = vscode.workspace.createFileSystemWatcher(
    new vscode.RelativePattern(workspaceRoot, ".git/index"),
  );
  disposables.push(indexWatcher);
  disposables.push(indexWatcher.onDidChange(debouncedRefresh));

  const headWatcher = vscode.workspace.createFileSystemWatcher(
    new vscode.RelativePattern(workspaceRoot, ".git/HEAD"),
  );
  disposables.push(headWatcher);
  disposables.push(headWatcher.onDidChange(headRefresh));

  // Also watch packed-refs and refs/heads for branch operations
  const refsWatcher = vscode.workspace.createFileSystemWatcher(
    new vscode.RelativePattern(workspaceRoot, ".git/refs/heads/**"),
  );
  disposables.push(refsWatcher);
  disposables.push(refsWatcher.onDidChange(headRefresh));
  disposables.push(refsWatcher.onDidCreate(headRefresh));

  // Trigger 3: Document saves (captures unstaged modifications becoming visible)
  disposables.push(vscode.workspace.onDidSaveTextDocument(debouncedRefresh));

  // Trigger 4: Workspace folder changes
  disposables.push(vscode.workspace.onDidChangeWorkspaceFolders(headRefresh));

  return vscode.Disposable.from(...disposables);
}
