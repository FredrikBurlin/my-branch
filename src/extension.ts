import * as vscode from 'vscode';
import * as path from 'path';
import { BranchFilesProvider, FileItem, FolderItem } from './branchFilesProvider';
import {
  getBranchFiles,
  getDiffStats,
  getFileContentAtRef,
  getMergeBase,
  invalidateMergeBaseCache,
  isGitRepo,
  listBranches,
  stageFiles,
} from './gitService';
import { createWatcher } from './watcher';
import { BranchFile, ViewMode } from './types';

const GIT_CONTENT_SCHEME = 'myBranchGit';

function resolveFileSelection(item: FileItem, selected?: (FileItem | FolderItem)[]): FileItem[] {
  const items = selected && selected.length > 0 ? selected : [item];
  return items.filter((i): i is FileItem => i instanceof FileItem);
}

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const provider = new BranchFilesProvider();
  let allFiles: BranchFile[] = [];

  const treeView = vscode.window.createTreeView('myBranch.filesView', {
    treeDataProvider: provider,
    dragAndDropController: provider,
    showCollapseAll: true,
    canSelectMany: true,
  });
  context.subscriptions.push(treeView);

  // Serves the merge-base (or empty, for new/deleted files) version of a file's
  // content for "Open Diff", without touching the working tree or temp files.
  context.subscriptions.push(
    vscode.workspace.registerTextDocumentContentProvider(GIT_CONTENT_SCHEME, {
      provideTextDocumentContent: async (uri) => {
        const { ref, relativePath } = JSON.parse(decodeURIComponent(uri.query)) as {
          ref: string;
          relativePath: string;
        };
        const root = getWorkspaceRoot();
        if (!root) return '';
        return getFileContentAtRef(root, ref, relativePath);
      },
    })
  );

  // Restore view mode from previous session
  const savedMode = context.workspaceState.get<ViewMode>('viewMode', 'tree');
  provider.setViewMode(savedMode);
  await vscode.commands.executeCommand('setContext', 'myBranch:viewMode', savedMode);

  // Restore show-deleted preference
  let showDeleted = context.workspaceState.get<boolean>('showDeleted', true);
  await vscode.commands.executeCommand('setContext', 'myBranch:showDeleted', showDeleted);

  // Restore diff-stats preference (hidden by default — an extra git call per refresh)
  let showDiffStats = context.workspaceState.get<boolean>('showDiffStats', false);
  await vscode.commands.executeCommand('setContext', 'myBranch:showDiffStats', showDiffStats);

  function getUpstreamOverride(): string | undefined {
    const compareBranch = context.workspaceState.get<string>('compareBranch');
    const configUpstream = vscode.workspace
      .getConfiguration('myBranch')
      .get<string>('upstream') || undefined;
    return compareBranch || configUpstream;
  }

  async function applyFilter(): Promise<void> {
    let files = showDeleted ? allFiles : allFiles.filter((f) => f.status !== 'D');

    if (showDiffStats) {
      const root = getWorkspaceRoot();
      if (root) {
        const stats = await getDiffStats(root, files, getUpstreamOverride());
        files = files.map((f) => ({ ...f, stat: stats.get(f.relativePath) }));
      }
    }

    provider.setFiles(files);
  }

  async function refresh(): Promise<void> {
    const root = getWorkspaceRoot();
    if (!root) {
      await vscode.commands.executeCommand('setContext', 'myBranch:noRepo', true);
      allFiles = [];
      provider.setFiles([]);
      return;
    }

    const hasGit = await isGitRepo(root);
    if (!hasGit) {
      await vscode.commands.executeCommand('setContext', 'myBranch:noRepo', true);
      allFiles = [];
      provider.setFiles([]);
      return;
    }

    await vscode.commands.executeCommand('setContext', 'myBranch:noRepo', false);

    const upstream = getUpstreamOverride();
    const result = await getBranchFiles(root, upstream);
    allFiles = result.files;
    treeView.description = result.label ?? (upstream ? `${upstream} (not found)` : 'no base branch');
    await applyFilter();
  }

  // --- View mode commands ---
  context.subscriptions.push(
    vscode.commands.registerCommand('myBranch.refresh', refresh)
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('myBranch.setViewFlat', async () => {
      provider.setViewMode('flat');
      await vscode.commands.executeCommand('setContext', 'myBranch:viewMode', 'flat');
      await context.workspaceState.update('viewMode', 'flat');
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('myBranch.setViewTree', async () => {
      provider.setViewMode('tree');
      await vscode.commands.executeCommand('setContext', 'myBranch:viewMode', 'tree');
      await context.workspaceState.update('viewMode', 'tree');
    })
  );

  // --- Compare branch picker ---
  context.subscriptions.push(
    vscode.commands.registerCommand('myBranch.pickCompareBranch', async () => {
      const root = getWorkspaceRoot();
      if (!root) return;

      const selection = await pickCompareBranch(root);
      if (selection === undefined) return;

      if (selection === null) {
        await context.workspaceState.update('compareBranch', undefined);
      } else {
        await context.workspaceState.update('compareBranch', selection);
      }
      invalidateMergeBaseCache(root);
      await refresh();
    })
  );

  // --- Filter commands ---
  context.subscriptions.push(
    vscode.commands.registerCommand('myBranch.showDeleted', async () => {
      showDeleted = true;
      await vscode.commands.executeCommand('setContext', 'myBranch:showDeleted', true);
      await context.workspaceState.update('showDeleted', true);
      await applyFilter();
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('myBranch.hideDeleted', async () => {
      showDeleted = false;
      await vscode.commands.executeCommand('setContext', 'myBranch:showDeleted', false);
      await context.workspaceState.update('showDeleted', false);
      await applyFilter();
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('myBranch.showDiffStats', async () => {
      showDiffStats = true;
      await vscode.commands.executeCommand('setContext', 'myBranch:showDiffStats', true);
      await context.workspaceState.update('showDiffStats', true);
      await applyFilter();
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('myBranch.hideDiffStats', async () => {
      showDiffStats = false;
      await vscode.commands.executeCommand('setContext', 'myBranch:showDiffStats', false);
      await context.workspaceState.update('showDiffStats', false);
      await applyFilter();
    })
  );

  // --- Context menu commands ---
  context.subscriptions.push(
    vscode.commands.registerCommand('myBranch.openToSide', (item: FileItem, selected?: (FileItem | FolderItem)[]) => {
      for (const f of resolveFileSelection(item, selected)) {
        const uri = vscode.Uri.file(f.file.absolutePath);
        vscode.commands.executeCommand('vscode.open', uri, { viewColumn: vscode.ViewColumn.Beside });
      }
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('myBranch.openDiff', async (item: FileItem) => {
      const root = getWorkspaceRoot();
      if (!root) return;

      const mergeBaseResult = await getMergeBase(root, getUpstreamOverride());
      const ref = mergeBaseResult?.mergeBase ?? 'HEAD';
      const label = mergeBaseResult?.label ?? 'base';
      const { relativePath, absolutePath, status } = item.file;

      const leftUri = vscode.Uri.from({
        scheme: GIT_CONTENT_SCHEME,
        path: `/${relativePath}`,
        query: encodeURIComponent(JSON.stringify({ ref, relativePath })),
      });
      const rightUri =
        status === 'D'
          ? vscode.Uri.from({
              scheme: GIT_CONTENT_SCHEME,
              path: `/${relativePath}`,
              query: encodeURIComponent(JSON.stringify({ ref: '', relativePath: '' })),
            })
          : vscode.Uri.file(absolutePath);

      const title = `${path.basename(relativePath)} (${label} ↔ Working Tree)`;
      await vscode.commands.executeCommand('vscode.diff', leftUri, rightUri, title);
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('myBranch.revealInExplorer', (item: FileItem) => {
      const uri = vscode.Uri.file(item.file.absolutePath);
      vscode.commands.executeCommand('revealInExplorer', uri);
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('myBranch.revealInOS', (item: FileItem) => {
      const uri = vscode.Uri.file(item.file.absolutePath);
      vscode.commands.executeCommand('revealFileInOS', uri);
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('myBranch.copyPath', (item: FileItem, selected?: (FileItem | FolderItem)[]) => {
      const text = resolveFileSelection(item, selected)
        .map((f) => f.file.absolutePath)
        .join('\n');
      vscode.env.clipboard.writeText(text);
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand(
      'myBranch.copyRelativePath',
      (item: FileItem, selected?: (FileItem | FolderItem)[]) => {
        const text = resolveFileSelection(item, selected)
          .map((f) => f.file.relativePath)
          .join('\n');
        vscode.env.clipboard.writeText(text);
      }
    )
  );

  context.subscriptions.push(
    vscode.commands.registerCommand(
      'myBranch.copyFileName',
      (item: FileItem, selected?: (FileItem | FolderItem)[]) => {
        const text = resolveFileSelection(item, selected)
          .map((f) => path.basename(f.file.relativePath))
          .join('\n');
        vscode.env.clipboard.writeText(text);
      }
    )
  );

  context.subscriptions.push(
    vscode.commands.registerCommand(
      'myBranch.stageFiles',
      async (item: FileItem, selected?: (FileItem | FolderItem)[]) => {
        const root = getWorkspaceRoot();
        if (!root) return;

        const files = resolveFileSelection(item, selected);
        if (files.length === 0) return;

        try {
          await stageFiles(
            root,
            files.map((f) => f.file.relativePath)
          );
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          vscode.window.showErrorMessage(`Failed to stage: ${message}`);
        }
      }
    )
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('myBranch.copyMarkdownList', async () => {
      const files = showDeleted ? allFiles : allFiles.filter((f) => f.status !== 'D');
      if (files.length === 0) {
        vscode.window.showInformationMessage('No changed files to copy.');
        return;
      }

      const lines = files.map((f) => `- \`${f.relativePath}\``);
      await vscode.env.clipboard.writeText(lines.join('\n'));
      vscode.window.showInformationMessage(
        `Copied ${files.length} file${files.length === 1 ? '' : 's'} as a Markdown list.`
      );
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('myBranch.renameFile', async (item: FileItem) => {
      const oldUri = vscode.Uri.file(item.file.absolutePath);
      const oldName = path.basename(item.file.absolutePath);
      const dir = path.dirname(item.file.absolutePath);

      const newName = await vscode.window.showInputBox({
        prompt: 'New file name',
        value: oldName,
        valueSelection: [0, oldName.lastIndexOf('.') > 0 ? oldName.lastIndexOf('.') : oldName.length],
      });

      if (!newName || newName === oldName) return;

      const newUri = vscode.Uri.file(path.join(dir, newName));
      await vscode.workspace.fs.rename(oldUri, newUri, { overwrite: false });
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('myBranch.deleteFile', async (item: FileItem) => {
      const fileName = path.basename(item.file.relativePath);

      if (item.file.status === 'D') {
        vscode.window.showInformationMessage(`'${fileName}' is already deleted.`);
        return;
      }

      const confirm = await vscode.window.showWarningMessage(
        `Are you sure you want to delete '${fileName}'?`,
        { modal: true },
        'Delete'
      );
      if (confirm !== 'Delete') return;

      const uri = vscode.Uri.file(item.file.absolutePath);
      try {
        await vscode.workspace.fs.delete(uri, { useTrash: true });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        vscode.window.showErrorMessage(`Failed to delete '${fileName}': ${message}`);
      }
    })
  );

  // Watch for config changes
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('myBranch')) {
        refresh();
      }
    })
  );

  // Set up live update watchers
  const root = getWorkspaceRoot();
  if (root) {
    const watcher = createWatcher(root, refresh);
    context.subscriptions.push(watcher);
  }

  // Highlight the active editor's file in the tree, same as Explorer's auto-reveal.
  // Only do this while the view is already visible — reveal() on a hidden view
  // forces VS Code to switch the sidebar to it, which hijacks focus away from
  // whatever the user was actually doing (e.g. reviewing diffs in Source Control).
  context.subscriptions.push(
    vscode.window.onDidChangeActiveTextEditor((editor) => {
      if (!treeView.visible) return;

      const workspaceRoot = getWorkspaceRoot();
      if (!editor || !workspaceRoot || editor.document.uri.scheme !== 'file') return;

      const filePath = editor.document.uri.fsPath;
      if (!filePath.startsWith(workspaceRoot + path.sep)) return;

      const relativePath = path.relative(workspaceRoot, filePath);
      const node = provider.findNode(relativePath);
      if (!node) return;

      treeView.reveal(node, { select: true, focus: false, expand: true }).then(undefined, () => {
        // Element not currently visible in the tree — ignore
      });
    })
  );

  // Initial load
  await refresh();
}

async function pickCompareBranch(root: string): Promise<string | null | undefined> {
  const branches = await listBranches(root);

  return new Promise((resolve) => {
    const qp = vscode.window.createQuickPick();
    qp.placeholder = 'Select a branch to compare against, or type a custom one';
    qp.items = [{ label: '$(sync) Auto-detect' }, ...branches.map((b) => ({ label: b }))];

    qp.onDidChangeValue((value) => {
      if (value && !branches.includes(value)) {
        qp.items = [
          { label: `$(edit) Use "${value}"` },
          { label: '$(sync) Auto-detect' },
          ...branches.filter((b) => b.includes(value)).map((b) => ({ label: b })),
        ];
      } else {
        qp.items = [{ label: '$(sync) Auto-detect' }, ...branches.map((b) => ({ label: b }))];
      }
    });

    let resolved = false;
    qp.onDidAccept(() => {
      resolved = true;
      const selected = qp.selectedItems[0];
      qp.hide();
      if (!selected) return resolve(undefined);
      if (selected.label === '$(sync) Auto-detect') return resolve(null);
      if (selected.label.startsWith('$(edit) Use "')) return resolve(qp.value);
      resolve(selected.label);
    });

    qp.onDidHide(() => {
      if (!resolved) resolve(undefined);
      qp.dispose();
    });

    qp.show();
  });
}

function getWorkspaceRoot(): string | undefined {
  return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
}

export function deactivate(): void {
  // Disposables are cleaned up via context.subscriptions
}
