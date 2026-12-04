// AI-edit bisect inside one commit: the smallest set of diff hunks that turns a passing version
// into a failing one.
//
// Paper:   A. Zeller, "Yesterday, my program worked. Today, it does not. Why?", ESEC/FSE 1999.
// Source:  The Debugging Book, ChangeDebugger, debuggingbook 1.3.2 (MIT), which runs
//          DeltaDebugger.dd (mode '+-') over the patches between a passing and a failing source.
// Pinpoint does the same with git diff hunks as the patches and its dd port (./isolate.ts) as the
// algorithm. Parity: bench/parity/change-dd/vectors.json (registry entry change-dd).
import type { Verdict } from '@pinpoint/core';
import type { Hunk } from './hunks';
import { isolate } from './isolate';

export type BisectEditsResult = {
  /** The largest set of hunks that still passes. */
  pass: Hunk[];
  /** The smallest set that fails; it holds every hunk the failure needs. */
  fail: Hunk[];
  /** `fail` minus `pass`: the hunks that turn the passing version into the failing one. */
  diff: Hunk[];
  /** Real calls to `test`. */
  tests: number;
};

/**
 * Isolates the failure-inducing hunks. `test` applies a subset (in the given order) on the parent
 * version and answers FAIL for the case's failure, PASS for a clean run, and UNRESOLVED when the
 * subset does not apply, build or start. The empty set must pass and the full set must fail.
 */
export async function bisectEdits(
  hunks: readonly Hunk[],
  test: (subset: readonly Hunk[]) => Promise<Verdict>,
  opts: { cache?: boolean } = {},
): Promise<BisectEditsResult> {
  const index = new Map(hunks.map((hunk, i) => [hunk, i]));
  const result = await isolate([], hunks, test, {
    cache: opts.cache ?? true,
    key: (subset) => subset.map((hunk) => index.get(hunk)).join(','),
  });
  const passing = new Set(result.pass);
  return {
    pass: result.pass,
    fail: result.fail,
    diff: result.fail.filter((hunk) => !passing.has(hunk)),
    tests: result.tests,
  };
}
