export type FileStatus = 'M' | 'A' | 'D' | 'R' | 'U';
export type ViewMode = 'flat' | 'tree';

export interface BranchFile {
  absolutePath: string;
  relativePath: string;
  status: FileStatus;
  oldPath?: string; // populated for renames
}
