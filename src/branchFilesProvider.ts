import * as vscode from 'vscode';
import * as path from 'path';
import { BranchFile, ViewMode } from './types';

export class FileItem extends vscode.TreeItem {
  constructor(public readonly file: BranchFile) {
    super(vscode.Uri.file(file.absolutePath), vscode.TreeItemCollapsibleState.None);

    this.id = file.relativePath;
    this.label = path.basename(file.relativePath);
    this.tooltip = file.status === 'C'
      ? `${file.relativePath} (merge conflict)`
      : file.status === 'R' && file.oldPath
      ? `${file.oldPath} → ${file.relativePath}`
      : file.relativePath;

    // VS Code already renders a status-letter decoration badge on the right
    // of any item with a resourceUri (see below) — only repeat the letter
    // here for statuses that skip resourceUri and so get no such badge.
    const descriptionParts: string[] = [];
    if (file.status === 'D' || file.status === 'C') {
      descriptionParts.push(file.status);
    }
    if (file.status === 'R' && file.oldPath) {
      descriptionParts.push(`← ${path.basename(file.oldPath)}`);
    }
    if (file.stat) {
      descriptionParts.push(file.stat.binary ? '(binary)' : `+${file.stat.added} -${file.stat.deleted}`);
    }
    this.description = descriptionParts.join('  ');

    if (file.status === 'D') {
      // File may not exist on disk — use ThemeIcon with git deletion color
      this.iconPath = new vscode.ThemeIcon(
        'file',
        new vscode.ThemeColor('gitDecoration.deletedResourceForeground')
      );
    } else if (file.status === 'C') {
      this.iconPath = new vscode.ThemeIcon(
        'warning',
        new vscode.ThemeColor('gitDecoration.conflictingResourceForeground')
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

  constructor(label: string, folderPath: string, folderRel: string) {
    super(label, vscode.TreeItemCollapsibleState.Expanded);
    this.id = `folder:${folderRel}`;
    this.resourceUri = vscode.Uri.file(folderPath);
    this.contextValue = 'myBranchFolder';
  }
}

type TreeNode = FileItem | FolderItem;

function collectFileUris(node: TreeNode, out: vscode.Uri[]): void {
  if (node instanceof FileItem) {
    out.push(vscode.Uri.file(node.file.absolutePath));
  } else {
    for (const child of node.children) {
      collectFileUris(child, out);
    }
  }
}

export class BranchFilesProvider
  implements vscode.TreeDataProvider<TreeNode>, vscode.TreeDragAndDropController<TreeNode>
{
  private _files: BranchFile[] = [];
  private _viewMode: ViewMode = 'flat';
  private _onDidChangeTreeData = new vscode.EventEmitter<TreeNode | undefined | null | void>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  readonly dropMimeTypes: readonly string[] = [];
  readonly dragMimeTypes: readonly string[] = ['text/uri-list'];

  private _cachedRoots: TreeNode[] | null = null;
  private _pathToNode = new Map<string, TreeNode>();
  private _parentMap = new Map<TreeNode, TreeNode | undefined>();

  setFiles(files: BranchFile[]): void {
    this._files = files;
    this._invalidateCache();
    this._onDidChangeTreeData.fire();
  }

  setViewMode(mode: ViewMode): void {
    this._viewMode = mode;
    this._invalidateCache();
    this._onDidChangeTreeData.fire();
  }

  getViewMode(): ViewMode {
    return this._viewMode;
  }

  refresh(): void {
    this._onDidChangeTreeData.fire();
  }

  findNode(relativePath: string): TreeNode | undefined {
    this._ensureBuilt();
    return this._pathToNode.get(relativePath);
  }

  getTreeItem(element: TreeNode): vscode.TreeItem {
    return element;
  }

  getParent(element: TreeNode): TreeNode | undefined {
    return this._parentMap.get(element);
  }

  getChildren(element?: TreeNode): TreeNode[] {
    if (element instanceof FolderItem) {
      return element.children;
    }

    this._ensureBuilt();
    return this._cachedRoots ?? [];
  }

  handleDrag(source: readonly TreeNode[], dataTransfer: vscode.DataTransfer): void {
    const uris: vscode.Uri[] = [];
    for (const node of source) {
      collectFileUris(node, uris);
    }
    if (uris.length === 0) return;
    dataTransfer.set(
      'text/uri-list',
      new vscode.DataTransferItem(uris.map((u) => u.toString()).join('\r\n'))
    );
  }

  private _invalidateCache(): void {
    this._cachedRoots = null;
    this._pathToNode = new Map();
    this._parentMap = new Map();
  }

  private _ensureBuilt(): void {
    if (this._cachedRoots) return;

    if (this._viewMode === 'flat') {
      const roots = this._files.map((f) => new FileItem(f));
      for (const node of roots) {
        this._pathToNode.set(node.file.relativePath, node);
        this._parentMap.set(node, undefined);
      }
      this._cachedRoots = roots;
      return;
    }

    this._cachedRoots = this._buildTree(this._files);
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
      const folder = new FolderItem(label, absoluteFolderPath, folderRel);
      folderMap.set(folderRel, folder);

      const parentRel = path.dirname(folderRel);
      if (parentRel === '.' || parentRel === '') {
        roots.push(folder);
        this._parentMap.set(folder, undefined);
      } else {
        const parent = getOrCreateFolder(parentRel, workspaceRoot);
        parent.children.push(folder);
        this._parentMap.set(folder, parent);
      }

      return folder;
    };

    for (const file of files) {
      const dirRel = path.dirname(file.relativePath);
      const item = new FileItem(file);
      this._pathToNode.set(file.relativePath, item);

      if (dirRel === '.') {
        roots.push(item);
        this._parentMap.set(item, undefined);
      } else {
        // Derive workspace root from absolutePath and relativePath
        const workspaceRoot = file.absolutePath.slice(
          0,
          file.absolutePath.length - file.relativePath.length - 1
        );
        const folder = getOrCreateFolder(dirRel, workspaceRoot);
        folder.children.push(item);
        this._parentMap.set(item, folder);
      }
    }

    return roots;
  }
}
