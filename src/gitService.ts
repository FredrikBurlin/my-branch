import { execFile } from 'child_process';
import { promisify } from 'util';
import * as path from 'path';
import * as fs from 'fs/promises';
import { BranchFile, DiffStat, FileStatus } from './types';

const execFileAsync = promisify(execFile);

async function git(args: string[], cwd: string): Promise<string> {
  try {
    const { stdout } = await execFileAsync('git', args, { cwd });
    return stdout.trim();
  } catch {
    return '';
  }
}

export interface MergeBaseResult {
  mergeBase: string;
  label: string;
}

// Cache merge base per workspace root, keyed by HEAD commit hash
const mergeBaseCache = new Map<string, { head: string; result: MergeBaseResult }>();

export async function getMergeBase(workspaceRoot: string, upstreamOverride?: string): Promise<MergeBaseResult | null> {
  const head = await git(['rev-parse', 'HEAD'], workspaceRoot);
  if (!head) return null;

  const cached = mergeBaseCache.get(workspaceRoot);
  if (cached && cached.head === head) return cached.result;

  let mergeBase = '';
  let label = '';

  if (upstreamOverride) {
    mergeBase = await git(['merge-base', 'HEAD', upstreamOverride], workspaceRoot);
    if (mergeBase) label = upstreamOverride;
  }

  if (!mergeBase) {
    mergeBase = await git(['merge-base', 'HEAD', '@{u}'], workspaceRoot);
    if (mergeBase) {
      label = (await git(['rev-parse', '--abbrev-ref', '@{u}'], workspaceRoot)) || '@{u}';
    }
  }

  if (!mergeBase) {
    mergeBase = await git(['merge-base', 'HEAD', 'main'], workspaceRoot);
    if (mergeBase) label = 'main';
  }

  if (!mergeBase) {
    mergeBase = await git(['merge-base', 'HEAD', 'master'], workspaceRoot);
    if (mergeBase) label = 'master';
  }

  if (!mergeBase) {
    mergeBase = await git(['merge-base', 'HEAD', 'develop'], workspaceRoot);
    if (mergeBase) label = 'develop';
  }

  if (!mergeBase) return null;

  const result: MergeBaseResult = { mergeBase, label };
  mergeBaseCache.set(workspaceRoot, { head, result });
  return result;
}

export async function listBranches(workspaceRoot: string): Promise<string[]> {
  const out = await git(
    ['for-each-ref', '--sort=-committerdate', '--format=%(refname:short)', 'refs/heads/', 'refs/remotes/'],
    workspaceRoot
  );
  return out
    .split('\n')
    .map((b) => b.trim())
    .filter((b) => b && !b.endsWith('/HEAD'));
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

export interface BranchFilesResult {
  files: BranchFile[];
  label: string | null;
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

export async function getBranchFiles(workspaceRoot: string, upstreamOverride?: string): Promise<BranchFilesResult> {
  const mergeBaseResult = await getMergeBase(workspaceRoot, upstreamOverride);

  const [committed, staged, unstaged, untracked] = await Promise.all([
    mergeBaseResult ? getCommittedFiles(workspaceRoot, mergeBaseResult.mergeBase) : Promise.resolve([]),
    getStagedFiles(workspaceRoot),
    getUnstagedFiles(workspaceRoot),
    getUntrackedFiles(workspaceRoot),
  ]);

  // Merge conflicts surface as raw git status 'U' (unmerged) from `git diff
  // --name-status`, colliding with our own 'U' meaning "untracked". Untracked
  // files can never appear in a tracked-file diff, so any 'U' in `unstaged` is
  // unambiguously a real conflict — reclassify to 'C' here, before merging,
  // instead of spending a second `git diff --diff-filter=U` call to recompute
  // the same set.
  for (const file of unstaged) {
    if (file.status === 'U') {
      file.status = 'C';
    }
  }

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

  const files = Array.from(fileMap.values()).sort((a, b) =>
    a.relativePath.localeCompare(b.relativePath)
  );

  return { files, label: mergeBaseResult?.label ?? null };
}

// Once a root is confirmed to be a git repo, stop re-checking — that can't
// change short of deleting .git, whereas a plain folder becoming a repo
// (`git init` after opening it) is the common case worth still detecting, so
// a negative result is never cached.
const gitRepoCache = new Set<string>();

export async function isGitRepo(workspaceRoot: string): Promise<boolean> {
  if (gitRepoCache.has(workspaceRoot)) return true;
  const result = await git(['rev-parse', '--git-dir'], workspaceRoot);
  const isRepo = result !== '';
  if (isRepo) gitRepoCache.add(workspaceRoot);
  return isRepo;
}

function parseNumstat(output: string): Map<string, DiffStat> {
  const map = new Map<string, DiffStat>();
  for (const line of output.split('\n')) {
    if (!line.trim()) continue;
    const [addedStr, deletedStr, ...pathParts] = line.split('\t');
    let pathField = pathParts.join('\t');

    // Renames show up as "old => new" or "common/{old => new}/suffix"
    const arrowIdx = pathField.indexOf(' => ');
    if (arrowIdx !== -1) {
      pathField = pathField.slice(arrowIdx + 4).replace(/[{}]/g, '');
    }

    const binary = addedStr === '-' || deletedStr === '-';
    map.set(pathField.trim(), {
      added: binary ? 0 : parseInt(addedStr, 10) || 0,
      deleted: binary ? 0 : parseInt(deletedStr, 10) || 0,
      binary,
    });
  }
  return map;
}

async function getUntrackedStats(workspaceRoot: string, relativePaths: string[]): Promise<Map<string, DiffStat>> {
  const map = new Map<string, DiffStat>();
  await Promise.all(
    relativePaths.map(async (rel) => {
      try {
        const content = await fs.readFile(path.join(workspaceRoot, rel));
        if (content.includes(0)) {
          map.set(rel, { added: 0, deleted: 0, binary: true });
          return;
        }
        const text = content.toString('utf8');
        const added = text.length === 0 ? 0 : text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
        map.set(rel, { added, deleted: 0, binary: false });
      } catch {
        // File may have been removed/renamed between listing and reading — skip it
      }
    })
  );
  return map;
}

// Only computed on demand (diff stats are opt-in, hidden by default)
export async function getDiffStats(
  workspaceRoot: string,
  files: BranchFile[],
  upstreamOverride?: string
): Promise<Map<string, DiffStat>> {
  const mergeBaseResult = await getMergeBase(workspaceRoot, upstreamOverride);
  const untrackedPaths = files.filter((f) => f.status === 'U').map((f) => f.relativePath);

  const [committed, staged, unstaged, untracked] = await Promise.all([
    mergeBaseResult
      ? git(['diff', '--numstat', `${mergeBaseResult.mergeBase}..HEAD`], workspaceRoot).then(parseNumstat)
      : Promise.resolve(new Map<string, DiffStat>()),
    git(['diff', '--cached', '--numstat'], workspaceRoot).then(parseNumstat),
    git(['diff', '--numstat'], workspaceRoot).then(parseNumstat),
    getUntrackedStats(workspaceRoot, untrackedPaths),
  ]);

  // Same precedence as file-status merging: untracked < committed < staged < unstaged
  const merged = new Map<string, DiffStat>();
  for (const map of [untracked, committed, staged, unstaged]) {
    for (const [relPath, stat] of map) {
      merged.set(relPath, stat);
    }
  }
  return merged;
}

// ref is always the leading characters of the combined `ref:path` argument
// below; restricting its shape to SHA/HEAD/empty stops it from being parsed
// as a git option (e.g. `--output=`) if this ever gets fed something other
// than a value this module computed itself — the content provider that calls
// this is registered on a scheme any extension or command URI can invoke.
const SAFE_REF_PATTERN = /^([0-9a-f]{4,40}|HEAD)?$/;

export async function getFileContentAtRef(workspaceRoot: string, ref: string, relativePath: string): Promise<string> {
  if (!SAFE_REF_PATTERN.test(ref)) return '';
  // git show returns '' (via the swallow-errors git() helper) when the path
  // didn't exist at that ref — which is exactly the right empty-diff-side content
  return git(['show', `${ref}:${relativePath.split(path.sep).join('/')}`], workspaceRoot);
}

export async function stageFiles(workspaceRoot: string, relativePaths: string[]): Promise<void> {
  await execFileAsync('git', ['add', '--', ...relativePaths], { cwd: workspaceRoot });
}
