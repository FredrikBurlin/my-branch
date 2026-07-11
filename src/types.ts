export type FileStatus = 'M' | 'A' | 'D' | 'R' | 'U' | 'C';
export type ViewMode = 'flat' | 'tree';

export interface DiffStat {
  added: number;
  deleted: number;
  binary: boolean;
}

export interface BranchFile {
  absolutePath: string;
  relativePath: string;
  status: FileStatus;
  oldPath?: string; // populated for renames
  stat?: DiffStat; // populated on demand when diff stats are shown
}
