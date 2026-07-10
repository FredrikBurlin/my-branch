import * as vscode from 'vscode';
import * as path from 'path';
import { BranchFile, ViewMode } from './types';

export class FileItem extends vscode.TreeItem {
  constructor(public readonly file: BranchFile) {
    super(vscode.Uri.file(file.absolutePath), vscode.TreeItemCollapsibleState.None);

    this.label = path.basename(file.relativePath);
    this.tooltip = file.status === 'R' && file.oldPath
      ? `${file.oldPath} → ${file.relativePath}`
      : file.relativePath;
    this.description = file.status === 'R' && file.oldPath
      ? `R  ← ${path.basename(file.oldPath)}`
      : file.status;

    if (file.status === 'D') {
      // File may not exist on disk — use ThemeIcon with git deletion color
      this.iconPath = new vscode.ThemeIcon(
        'file',
        new vscode.ThemeColor('gitDecoration.deletedResourceForeground')
      );
    } else {
      // resourceUri drives native file icon theme (same as Explorer)
      this.resourceUri = vscode.Uri.file(file.absolutePath);
    }

    this.command = {
      command: 'vscode.open',
      title: 'Open File',
      arguments: [vscode.Uri.file(file.absolutePath)],
    };

    this.contextValue = 'myBranchFile';
  }
}

export class FolderItem extends vscode.TreeItem {
  public children: (FileItem | FolderItem)[] = [];

  constructor(label: string, folderPath: string) {
    super(label, vscode.TreeItemCollapsibleState.Expanded);
    this.resourceUri = vscode.Uri.file(folderPath);
    this.contextValue = 'myBranchFolder';
  }
}

type TreeNode = FileItem | FolderItem;

export class BranchFilesProvider implements vscode.TreeDataProvider<TreeNode> {
  private _files: BranchFile[] = [];
  private _viewMode: ViewMode = 'flat';
  private _onDidChangeTreeData = new vscode.EventEmitter<TreeNode | undefined | null | void>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  setFiles(files: BranchFile[]): void {
    this._files = files;
    this._onDidChangeTreeData.fire();
  }

  setViewMode(mode: ViewMode): void {
    this._viewMode = mode;
    this._onDidChangeTreeData.fire();
  }

  getViewMode(): ViewMode {
    return this._viewMode;
  }

  refresh(): void {
    this._onDidChangeTreeData.fire();
  }

  getTreeItem(element: TreeNode): vscode.TreeItem {
    return element;
  }

  getChildren(element?: TreeNode): TreeNode[] {
    if (element instanceof FolderItem) {
      return element.children;
    }

    if (this._viewMode === 'flat') {
      return this._files.map((f) => new FileItem(f));
    }

    return this._buildTree(this._files);
  }

  private _buildTree(files: BranchFile[]): TreeNode[] {
    // Build a map from folder path to FolderItem
    const folderMap = new Map<string, FolderItem>();
    const roots: TreeNode[] = [];

    const getOrCreateFolder = (folderRel: string, workspaceRoot: string): FolderItem => {
      if (folderMap.has(folderRel)) {
        return folderMap.get(folderRel)!;
      }

      const label = path.basename(folderRel);
      const absoluteFolderPath = path.join(workspaceRoot, folderRel);
      const folder = new FolderItem(label, absoluteFolderPath);
      folderMap.set(folderRel, folder);

      const parentRel = path.dirname(folderRel);
      if (parentRel === '.' || parentRel === '') {
        roots.push(folder);
      } else {
        const parent = getOrCreateFolder(parentRel, workspaceRoot);
        parent.children.push(folder);
      }

      return folder;
    };

    for (const file of files) {
      const dirRel = path.dirname(file.relativePath);
      const item = new FileItem(file);

      if (dirRel === '.') {
        roots.push(item);
      } else {
        // Derive workspace root from absolutePath and relativePath
        const workspaceRoot = file.absolutePath.slice(
          0,
          file.absolutePath.length - file.relativePath.length - 1
        );
        const folder = getOrCreateFolder(dirRel, workspaceRoot);
        folder.children.push(item);
      }
    }

    return roots;
  }
}
