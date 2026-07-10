import * as vscode from 'vscode';
import * as path from 'path';
import { BranchFilesProvider, FileItem } from './branchFilesProvider';
import { getBranchFiles, isGitRepo } from './gitService';
import { createWatcher } from './watcher';
import { BranchFile, ViewMode } from './types';

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const provider = new BranchFilesProvider();
  let allFiles: BranchFile[] = [];

  context.subscriptions.push(
    vscode.window.registerTreeDataProvider('myBranch.filesView', provider)
  );

  // Restore view mode from previous session
  const savedMode = context.workspaceState.get<ViewMode>('viewMode', 'flat');
  provider.setViewMode(savedMode);
  await vscode.commands.executeCommand('setContext', 'myBranch:viewMode', savedMode);

  // Restore show-deleted preference
  let showDeleted = context.workspaceState.get<boolean>('showDeleted', true);
  await vscode.commands.executeCommand('setContext', 'myBranch:showDeleted', showDeleted);

  function applyFilter(): void {
    const files = showDeleted ? allFiles : allFiles.filter((f) => f.status !== 'D');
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

    const upstream = vscode.workspace
      .getConfiguration('myBranch')
      .get<string>('upstream') || undefined;

    allFiles = await getBranchFiles(root, upstream);
    applyFilter();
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

  // --- Filter commands ---
  context.subscriptions.push(
    vscode.commands.registerCommand('myBranch.showDeleted', async () => {
      showDeleted = true;
      await vscode.commands.executeCommand('setContext', 'myBranch:showDeleted', true);
      await context.workspaceState.update('showDeleted', true);
      applyFilter();
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('myBranch.hideDeleted', async () => {
      showDeleted = false;
      await vscode.commands.executeCommand('setContext', 'myBranch:showDeleted', false);
      await context.workspaceState.update('showDeleted', false);
      applyFilter();
    })
  );

  // --- Context menu commands ---
  context.subscriptions.push(
    vscode.commands.registerCommand('myBranch.openToSide', (item: FileItem) => {
      const uri = vscode.Uri.file(item.file.absolutePath);
      vscode.commands.executeCommand('vscode.open', uri, { viewColumn: vscode.ViewColumn.Beside });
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
    vscode.commands.registerCommand('myBranch.copyPath', (item: FileItem) => {
      vscode.env.clipboard.writeText(item.file.absolutePath);
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('myBranch.copyRelativePath', (item: FileItem) => {
      vscode.env.clipboard.writeText(item.file.relativePath);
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

  // Initial load
  await refresh();
}

function getWorkspaceRoot(): string | undefined {
  return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
}

export function deactivate(): void {
  // Disposables are cleaned up via context.subscriptions
}
