// AI-edit bisect (registry entry change-dd): binary search over the commits between a good and a
// bad ref, replaying the case's minimal recipe on each in a worktree, then dd over the hunks of
// the first bad commit. The user's checkout is never touched (no `git bisect`).
import {
  type BisectResult,
  type CaseHandle,
  type FailureSignature,
  type HttpStep,
  MinimalRecipeSchema,
  PinpointError,
  type ProjectConfig,
  TraceSchema,
  type Verdict,
} from '@pinpoint/core';
import { judge } from '@pinpoint/replay';
import { bisectEdits, type Hunk, joinHunks, splitHunks } from '@pinpoint/shrink';
import { httpSteps, replay } from '../gates/replays';
import { runGit } from '../git';
import { launchApp } from './launch';
import { withWorkspace } from './worktree';

export type BisectOptions = {
  /** The project root: a git checkout. */
  root: string;
  /** A ref where the recipe passes. */
  good: string;
  /** A ref where it fails (default HEAD); `good` must be its ancestor. */
  bad?: string;
  /** How to start the app (pinpoint.config.json of the current checkout). */
  config: ProjectConfig;
  /** Per-request replay timeout (default 10 s). */
  timeoutMs?: number;
};

const DEFAULT_TIMEOUT_MS = 10_000;

/**
 * Finds the first commit on the first-parent line from `good` to `bad` whose app fails the case's
 * minimal recipe (or its whole trace when it was never shrunk), then isolates the hunks of that
 * commit that cause the failure. Writes bisect.json into the case folder.
 */
export async function bisectCase(handle: CaseHandle, opts: BisectOptions): Promise<BisectResult> {
  const { root } = opts;
  const meta = await handle.meta();
  if (meta.signature === undefined) {
    throw new PinpointError('E_NO_SIGNATURE', `case ${handle.id} has no failure signature`);
  }
  const signature = meta.signature;
  const steps = await recipeSteps(handle);
  const good = await commitOf(root, opts.good);
  const bad = await commitOf(root, opts.bad ?? 'HEAD');
  const isAncestor = await runGit(root, ['merge-base', '--is-ancestor', good, bad]).then(
    () => true,
    () => false,
  );
  if (!isAncestor || good === bad) {
    throw new PinpointError(
      'E_BAD_RANGE',
      `${opts.good} is not an ancestor of ${opts.bad ?? 'HEAD'}`,
    );
  }
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const verdictAt = (ref: string, diff?: string) =>
    versionVerdict(root, ref, diff, opts.config, steps, signature, timeoutMs);

  const commitsTested: BisectResult['commitsTested'] = [];
  const testCommit = async (sha: string): Promise<Verdict> => {
    const verdict = await verdictAt(sha);
    commitsTested.push({ sha, verdict });
    return verdict;
  };
  const goodVerdict = await testCommit(good);
  if (goodVerdict !== 'PASS') {
    throw new PinpointError(
      goodVerdict === 'FAIL' ? 'E_GOOD_FAILS' : 'E_GOOD_UNRESOLVED',
      `the recipe does not pass at ${opts.good} (${goodVerdict})`,
    );
  }
  if ((await testCommit(bad)) !== 'FAIL') {
    throw new PinpointError('E_BAD_PASSES', `the recipe does not fail at ${opts.bad ?? 'HEAD'}`);
  }

  // Oldest first; the last entry is `bad`. Index -1 stands for `good`.
  const line = (await runGit(root, ['rev-list', '--first-parent', '--reverse', `${good}..${bad}`]))
    .split('\n')
    .filter((sha) => sha !== '');
  let lo = -1;
  let hi = line.length - 1;
  while (hi - lo > 1) {
    let probe = Math.floor((lo + hi) / 2);
    let verdict = await testCommit(line[probe] as string);
    // Like `git bisect skip`: a commit that does not start or replay cleanly is stepped over.
    while (verdict === 'UNRESOLVED' && probe + 1 < hi) {
      probe += 1;
      verdict = await testCommit(line[probe] as string);
    }
    if (verdict === 'UNRESOLVED') break;
    if (verdict === 'PASS') lo = probe;
    else hi = probe;
  }
  const firstBad = line[hi] as string;

  const parent = (await runGit(root, ['rev-parse', `${firstBad}^`])).trim();
  const hunks = splitHunks(
    await runGit(root, ['diff', '--no-color', '--no-ext-diff', parent, firstBad]),
  );
  const edits = await bisectEdits(hunks, (subset) =>
    subset.length === 0 ? verdictAt(parent) : verdictAt(parent, joinHunks(subset)),
  );
  const result: BisectResult = {
    good,
    bad,
    firstBad,
    commitsTested,
    hunks: edits.diff.map(refOf),
    failing: edits.fail.map(refOf),
    diff: joinHunks(edits.diff),
    tests: edits.tests,
  };
  await handle.write('bisect.json', result);
  return result;
}

/** PASS, FAIL or UNRESOLVED for the recipe on `ref` (plus `diff`) in a throwaway worktree. */
async function versionVerdict(
  root: string,
  ref: string,
  diff: string | undefined,
  config: ProjectConfig,
  steps: readonly HttpStep[],
  signature: FailureSignature,
  timeoutMs: number,
): Promise<Verdict> {
  try {
    return await withWorkspace(
      root,
      diff === undefined ? undefined : { diff },
      async (ws) => {
        const app = await launchApp(config.app, ws.dir);
        try {
          return judge(await replay(steps, app.target, timeoutMs), signature);
        } finally {
          await app.stop();
        }
      },
      { ref },
    );
  } catch (error) {
    if (error instanceof PinpointError && ['E_PATCH_APPLY', 'E_APP_START'].includes(error.code)) {
      return 'UNRESOLVED';
    }
    throw error;
  }
}

async function recipeSteps(handle: CaseHandle): Promise<HttpStep[]> {
  try {
    return httpSteps((await handle.read('minimal.json', MinimalRecipeSchema)).steps);
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
    return httpSteps((await handle.read('trace.json', TraceSchema)).steps);
  }
}

async function commitOf(root: string, ref: string): Promise<string> {
  try {
    return (await runGit(root, ['rev-parse', '--verify', `${ref}^{commit}`])).trim();
  } catch {
    throw new PinpointError('E_BAD_RANGE', `${ref} is not a commit`);
  }
}

function refOf(hunk: Hunk): { file: string; header: string } {
  return { file: hunk.file, header: hunk.header };
}
