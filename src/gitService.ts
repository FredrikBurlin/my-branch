import { execFile } from 'child_process';
import { promisify } from 'util';
import * as path from 'path';
import { BranchFile, FileStatus } from './types';

const execFileAsync = promisify(execFile);

async function git(args: string[], cwd: string): Promise<string> {
  try {
    const { stdout } = await execFileAsync('git', args, { cwd });
    return stdout.trim();
  } catch {
    return '';
  }
}

// Cache merge base per workspace root, keyed by HEAD commit hash
const mergeBaseCache = new Map<string, { head: string; mergeBase: string }>();

export async function getMergeBase(workspaceRoot: string, upstreamOverride?: string): Promise<string | null> {
  const head = await git(['rev-parse', 'HEAD'], workspaceRoot);
  if (!head) return null;

  const cached = mergeBaseCache.get(workspaceRoot);
  if (cached && cached.head === head) return cached.mergeBase;

  let mergeBase = '';

  if (upstreamOverride) {
    mergeBase = await git(['merge-base', 'HEAD', upstreamOverride], workspaceRoot);
  }

  if (!mergeBase) {
    mergeBase = await git(['merge-base', 'HEAD', '@{u}'], workspaceRoot);
  }

  if (!mergeBase) {
    mergeBase = await git(['merge-base', 'HEAD', 'main'], workspaceRoot);
  }

  if (!mergeBase) {
    mergeBase = await git(['merge-base', 'HEAD', 'master'], workspaceRoot);
  }

  if (!mergeBase) {
    mergeBase = await git(['merge-base', 'HEAD', 'develop'], workspaceRoot);
  }

  if (!mergeBase) return null;

  mergeBaseCache.set(workspaceRoot, { head, mergeBase });
  return mergeBase;
}

export function invalidateMergeBaseCache(workspaceRoot: string): void {
  mergeBaseCache.delete(workspaceRoot);
}

function parseNameStatus(output: string, workspaceRoot: string): BranchFile[] {
  const files: BranchFile[] = [];
  for (const line of output.split('\n')) {
    if (!line.trim()) continue;
    const parts = line.split('\t');
    const rawStatus = parts[0];

    if (rawStatus.startsWith('R') || rawStatus.startsWith('C')) {
      // Rename/copy: "R100\told\tnew" or just "R\told\tnew"
      const oldRel = parts[1];
      const newRel = parts[2];
      if (!newRel) continue;
      files.push({
        absolutePath: path.join(workspaceRoot, newRel),
        relativePath: newRel,
        status: 'R',
        oldPath: oldRel,
      });
    } else {
      const rel = parts[1];
      if (!rel) continue;
      const status = rawStatus[0] as FileStatus;
      if (!['M', 'A', 'D', 'R', 'U'].includes(status)) continue;
      files.push({
        absolutePath: path.join(workspaceRoot, rel),
        relativePath: rel,
        status,
      });
    }
  }
  return files;
}

async function getCommittedFiles(workspaceRoot: string, mergeBase: string): Promise<BranchFile[]> {
  const out = await git(['diff', '--name-status', `${mergeBase}..HEAD`], workspaceRoot);
  return parseNameStatus(out, workspaceRoot);
}

async function getStagedFiles(workspaceRoot: string): Promise<BranchFile[]> {
  const out = await git(['diff', '--cached', '--name-status'], workspaceRoot);
  return parseNameStatus(out, workspaceRoot);
}

async function getUnstagedFiles(workspaceRoot: string): Promise<BranchFile[]> {
  const out = await git(['diff', '--name-status'], workspaceRoot);
  return parseNameStatus(out, workspaceRoot);
}

async function getUntrackedFiles(workspaceRoot: string): Promise<BranchFile[]> {
  const out = await git(['ls-files', '--others', '--exclude-standard'], workspaceRoot);
  return out
    .split('\n')
    .filter(Boolean)
    .map((rel) => ({
      absolutePath: path.join(workspaceRoot, rel),
      relativePath: rel,
      status: 'U' as FileStatus,
    }));
}

export async function getBranchFiles(workspaceRoot: string, upstreamOverride?: string): Promise<BranchFile[]> {
  const mergeBase = await getMergeBase(workspaceRoot, upstreamOverride);

  const [committed, staged, unstaged, untracked] = await Promise.all([
    mergeBase ? getCommittedFiles(workspaceRoot, mergeBase) : Promise.resolve([]),
    getStagedFiles(workspaceRoot),
    getUnstagedFiles(workspaceRoot),
    getUntrackedFiles(workspaceRoot),
  ]);

  // Track which paths were added on this branch (for net-delete detection)
  const addedOnBranch = new Set(
    committed.filter((f) => f.status === 'A').map((f) => f.relativePath)
  );

  // Merge with precedence: untracked < committed < staged < unstaged
  const fileMap = new Map<string, BranchFile>();

  for (const f of [...untracked, ...committed, ...staged, ...unstaged]) {
    fileMap.set(f.relativePath, f);
  }

  // Remove net-deleted files: added on branch and now deleted
  for (const [relPath, file] of fileMap) {
    if (file.status === 'D' && addedOnBranch.has(relPath)) {
      fileMap.delete(relPath);
    }
  }

  return Array.from(fileMap.values()).sort((a, b) =>
    a.relativePath.localeCompare(b.relativePath)
  );
}

export async function isGitRepo(workspaceRoot: string): Promise<boolean> {
  const result = await git(['rev-parse', '--git-dir'], workspaceRoot);
  return result !== '';
}
