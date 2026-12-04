// A throwaway copy of the project to check a patch in: a detached git worktree of HEAD, plus the
// main checkout's uncommitted tracked changes, plus links to its node_modules folders. The user's
// own working tree is never touched.
import {
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  symlink,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { PinpointError } from '@pinpoint/core';
import { runGit } from '../git';

/** A search-and-replace edit; an empty `search` creates `file`, which must not exist yet. */
export type Edit = { file: string; search: string; replace: string };
export type PatchInput = { edits: readonly Edit[] } | { diff: string };

export interface Workspace {
  /** The worktree's root folder. */
  readonly dir: string;
  /** The patch as a unified diff against the base (HEAD plus uncommitted tracked changes). */
  diff(): Promise<string>;
}

const SKIP = new Set(['node_modules', '.git', '.pinpoint']);
/** Ignore rule for the linked folders: unlike "node_modules/", it also matches symlinks. */
const LINKS_IGNORE = 'node_modules\n';

export type WorkspaceOptions = {
  /** Check out this commit instead of HEAD, without the main checkout's uncommitted changes. */
  ref?: string;
};

/**
 * Runs `fn` in a fresh worktree of `root` with `patch` applied, then removes the worktree even
 * when `fn` or the patch fails. A patch that cannot apply throws E_EDIT_* or E_PATCH_APPLY.
 */
export async function withWorkspace<T>(
  root: string,
  patch: PatchInput | undefined,
  fn: (ws: Workspace) => Promise<T>,
  opts: WorkspaceOptions = {},
): Promise<T> {
  // The long, real path: Windows temp folders can be 8.3 short names (C:\Users\RUNNER~1\...),
  // and tools that resolve real paths (Vitest's file filter) then match nothing under them.
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'pinpoint-wt-')));
  const excludes = `${dir}.exclude`;
  let links: string[] = [];
  try {
    await runGit(root, ['worktree', 'add', '--detach', dir, opts.ref ?? 'HEAD']);
    if (opts.ref === undefined) {
      const base = await runGit(root, ['diff', 'HEAD', '--binary']);
      if (base.trim() !== '') await runGit(dir, ['apply', '--whitespace=nowarn'], { input: base });
    }
    await runGit(dir, ['add', '-A']); // the base is the index; the patch is what differs from it
    links = await linkNodeModules(root, dir);
    if (patch !== undefined) await applyPatch(dir, patch);
    return await fn({
      dir,
      async diff() {
        // On Linux the linked node_modules are symlinks, which a "node_modules/" ignore rule
        // (directories only) does not cover. An extra excludes file for this command alone keeps
        // them out of the patch without touching the repository's own ignore files.
        await writeFile(excludes, LINKS_IGNORE, 'utf8');
        await runGit(dir, ['-c', `core.excludesFile=${excludes}`, 'add', '-A', '-N']);
        return runGit(dir, ['diff', '--no-color', '--no-ext-diff']);
      },
    });
  } finally {
    // Unlink our links first, so nothing below can ever reach the main checkout's node_modules.
    await Promise.all(links.map((link) => unlink(link).catch(() => undefined)));
    await runGit(root, ['worktree', 'remove', '--force', dir]).catch(() => undefined);
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    await rm(excludes, { force: true });
    await runGit(root, ['worktree', 'prune']).catch(() => undefined);
  }
}

/** Links every node_modules folder of the main checkout (up to two levels down) into `dir`. */
async function linkNodeModules(root: string, dir: string): Promise<string[]> {
  const links: string[] = [];
  const visit = async (rel: string, depth: number): Promise<void> => {
    const here = join(root, rel);
    const entries = await readdir(here, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const child = join(rel, entry.name);
      if (entry.name === 'node_modules') {
        const link = join(dir, child);
        if (await exists(dirname(link))) {
          await symlink(join(root, child), link, 'junction');
          links.push(link);
        }
      } else if (depth < 2 && !SKIP.has(entry.name) && !entry.name.startsWith('.')) {
        await visit(child, depth + 1);
      }
    }
  };
  await visit('', 0);
  return links;
}

async function applyPatch(dir: string, patch: PatchInput): Promise<void> {
  if ('diff' in patch) {
    await runGit(dir, ['apply', '--whitespace=nowarn', '-'], {
      input: patch.diff.endsWith('\n') ? patch.diff : `${patch.diff}\n`,
      code: 'E_PATCH_APPLY',
    });
    return;
  }
  for (const edit of patch.edits) {
    const file = insideRoot(dir, edit.file);
    if (edit.search === '') {
      if (await exists(file)) {
        throw new PinpointError('E_EDIT_EXISTS', `${edit.file} already exists; give a search text`);
      }
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, edit.replace, 'utf8');
      continue;
    }
    const text = await readFile(file, 'utf8').catch(() => {
      throw new PinpointError('E_EDIT_NOT_FOUND', `${edit.file} does not exist`);
    });
    const at = text.indexOf(edit.search);
    if (at === -1) {
      throw new PinpointError('E_EDIT_NOT_FOUND', `the search text is not in ${edit.file}`);
    }
    if (text.indexOf(edit.search, at + 1) !== -1) {
      throw new PinpointError(
        'E_EDIT_AMBIGUOUS',
        `the search text appears more than once in ${edit.file}; include more context`,
      );
    }
    await writeFile(file, text.slice(0, at) + edit.replace + text.slice(at + edit.search.length));
  }
}

function insideRoot(dir: string, file: string): string {
  const full = resolve(dir, file);
  const rel = relative(dir, full);
  if (
    rel === '' ||
    rel.startsWith('..') ||
    resolve(dir, rel) !== full ||
    /^[A-Za-z]:|^[\\/]/.test(file)
  ) {
    throw new PinpointError('E_EDIT_PATH', `${file} is outside the project`);
  }
  if (rel.split(/[\\/]/).some((part) => part === 'node_modules' || part === '.git')) {
    throw new PinpointError('E_EDIT_PATH', `${file} is not project source`);
  }
  return full;
}

async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch {
    return false;
  }
}
