// dd, isolating delta debugging: the smallest difference between a passing and a failing input.
//
// Paper:   A. Zeller and R. Hildebrandt, "Simplifying and Isolating Failure-Inducing Input",
//          IEEE Transactions on Software Engineering 28(2), 2002. https://doi.org/10.1109/32.988498
// Source:  The Debugging Book, DeltaDebugger.dd with mode '+-', debuggingbook 1.3.2 (PyPI),
//          https://github.com/uds-se/debuggingbook
// License: MIT. Copyright (c) 2018-2021 CISPA, authors, and contributors.
//          The full MIT notice is in THIRD_PARTY_NOTICES.md.
// Ported to TypeScript for Pinpoint, line by line, including its `offset` rotation and its repeated
// test of the complement when n == 2. Differences: the search starts from a given passing input
// (debuggingbook starts from the empty input; the parity generator runs it over the items the
// passing input lacks, which is the same search), `split` takes indices in ascending order (the
// original uses Python set order), the two initial checks require PASS and FAIL exactly, and test
// calls are async with an optional verdict cache. Parity: bench/parity/dd-isolate/vectors.json.
import { PinpointError, type Verdict } from '@pinpoint/core';
import type { DdminOptions } from './ddmin';

export type IsolateResult<T> = {
  /** The largest passing input found (a superset of the given passing input). */
  pass: T[];
  /** The smallest failing input found; `fail` minus `pass` is a 1-minimal difference. */
  fail: T[];
  /** Real calls to `test`, including the two initial checks. */
  tests: number;
  cacheHits: number;
};

/**
 * Narrows the difference between a passing input and a failing one until it is 1-minimal: adding
 * any part of it to `pass` no longer passes, and removing any part from `fail` no longer fails.
 * `passing` must be a subset of `failing`; results keep the order of `failing`.
 */
export async function isolate<T>(
  passing: readonly T[],
  failing: readonly T[],
  test: (subset: readonly T[]) => Promise<Verdict>,
  opts: DdminOptions<T> = {},
): Promise<IsolateResult<T>> {
  const inFailing = new Set(failing);
  const outside = passing.filter((item) => !inFailing.has(item));
  if (outside.length > 0) {
    throw new PinpointError(
      'E_ISOLATE_INPUT',
      `the passing input must be a subset of the failing one; not in it: ${JSON.stringify(outside)}`,
    );
  }
  const given = new Set(passing);
  // dd works on the indices of the items the passing input lacks (debuggingbook's to_set).
  const rest = failing.filter((item) => !given.has(item));
  /** The full input for a set of indices into `rest`, in the order of `failing`. */
  const fromSet = (c: ReadonlySet<number>): T[] => {
    const chosen = new Set(rest.filter((_, index) => c.has(index)));
    return failing.filter((item) => given.has(item) || chosen.has(item));
  };

  const useCache = opts.cache ?? true;
  const key = opts.key ?? ((subset: readonly T[]) => JSON.stringify(subset));
  const cache = new Map<string, Verdict>();
  let tests = 0;
  let cacheHits = 0;
  async function run(c: ReadonlySet<number>): Promise<Verdict> {
    const subset = fromSet(c);
    if (!useCache) {
      tests += 1;
      return test(subset);
    }
    const k = key(subset);
    const cached = cache.get(k);
    if (cached !== undefined) {
      cacheHits += 1;
      return cached;
    }
    tests += 1;
    const verdict = await test(subset);
    cache.set(k, verdict);
    return verdict;
  }
  const result = (cPass: ReadonlySet<number>, cFail: ReadonlySet<number>): IsolateResult<T> => ({
    pass: fromSet(cPass),
    fail: fromSet(cFail),
    tests,
    cacheHits,
  });

  let n = 2; // Initial granularity
  let cPass = new Set<number>();
  let cFail = new Set(rest.map((_, index) => index));
  let offset = 0;

  // Validate inputs
  const passVerdict = await run(cPass);
  if (passVerdict !== 'PASS') {
    throw new PinpointError('E_ISOLATE_INPUT', `the passing input does not pass: ${passVerdict}`);
  }
  const failVerdict = await run(cFail);
  if (failVerdict !== 'FAIL') {
    throw new PinpointError('E_ISOLATE_INPUT', `the failing input does not fail: ${failVerdict}`);
  }

  // Main loop
  for (;;) {
    const delta = [...cFail].filter((index) => !cPass.has(index)).sort((a, b) => a - b);
    if (delta.length < n) return result(cPass, cFail);
    const deltas = split(delta, n);

    let reductionFound = false;
    let j = 0;
    while (j < n) {
      const i = (j + offset) % n;
      const part = deltas[i] ?? [];
      const nextCPass = new Set([...cPass, ...part]);
      const nextCFail = new Set([...cFail].filter((index) => !part.includes(index)));

      if (n === 2 && (await run(nextCPass)) === 'FAIL') {
        cFail = nextCPass; // Reduce to subset
        offset = i; // was offset = 0 in original dd()
        reductionFound = true;
        break;
      } else if (n === 2 && (await run(nextCFail)) === 'PASS') {
        cPass = nextCFail; // Increase to subset
        offset = i; // was offset = 0 in original dd()
        reductionFound = true;
        break;
      } else if ((await run(nextCFail)) === 'FAIL') {
        cFail = nextCFail; // Reduce to complement
        n = Math.max(n - 1, 2);
        offset = i;
        reductionFound = true;
        break;
      } else if ((await run(nextCPass)) === 'PASS') {
        cPass = nextCPass; // Increase to complement
        n = Math.max(n - 1, 2);
        offset = i;
        reductionFound = true;
        break;
      } else {
        j += 1; // choose next subset
      }
    }

    if (!reductionFound) {
      if (n >= delta.length) return result(cPass, cFail);
      n = Math.min(n * 2, delta.length); // Increase granularity
    }
  }
}

/** debuggingbook's split: n consecutive parts, the first len % n of them one longer. */
function split(elems: readonly number[], n: number): number[][] {
  const k = Math.floor(elems.length / n);
  const m = elems.length % n;
  return Array.from({ length: n }, (_, i) =>
    elems.slice(i * k + Math.min(i, m), (i + 1) * k + Math.min(i + 1, m)),
  );
}
