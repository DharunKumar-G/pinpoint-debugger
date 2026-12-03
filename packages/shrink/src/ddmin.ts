// ddmin, minimizing delta debugging.
//
// Paper:   A. Zeller and R. Hildebrandt, "Simplifying and Isolating Failure-Inducing Input",
//          IEEE Transactions on Software Engineering 28(2), 2002. https://doi.org/10.1109/32.988498
// Source:  The Debugging Book, DeltaDebugger.ddmin, debuggingbook 1.3.2 (PyPI),
//          https://github.com/uds-se/debuggingbook
// License: MIT. Copyright (c) 2018-2021 CISPA, authors, and contributors.
//          The full MIT notice is in THIRD_PARTY_NOTICES.md.
// Ported to TypeScript for Pinpoint, line by line (including the `start += subset_length` loop); the
// only additions are async test calls and an optional verdict cache. Parity: running the original
// produced bench/parity/ddmin/vectors.json, which packages/shrink/test/ddmin.test.ts reproduces.
import { PinpointError, type Verdict } from '@pinpoint/core';

export type DdminOptions<T> = {
  /** Remember verdicts by `key` so a subset is never tested twice (default true). */
  cache?: boolean;
  /** Cache key of a subset (default JSON.stringify). */
  key?: (subset: readonly T[]) => string;
};

export type DdminResult<T> = {
  result: T[];
  /** Real calls to `test`, including the initial check of the full input. */
  tests: number;
  cacheHits: number;
};

export async function ddmin<T>(
  items: readonly T[],
  test: (subset: readonly T[]) => Promise<Verdict>,
  opts: DdminOptions<T> = {},
): Promise<DdminResult<T>> {
  const useCache = opts.cache ?? true;
  const key = opts.key ?? ((subset: readonly T[]) => JSON.stringify(subset));
  const cache = new Map<string, Verdict>();
  let tests = 0;
  let cacheHits = 0;

  async function run(subset: readonly T[]): Promise<Verdict> {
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

  let inp: readonly T[] = [...items];
  // assert test(inp) != PASS
  if ((await run(inp)) === 'PASS') {
    throw new PinpointError('E_PASSING_INPUT', 'ddmin needs an input that does not pass');
  }

  let n = 2; // Initial granularity
  while (inp.length >= 2) {
    let start = 0;
    const subsetLength = Math.floor(inp.length / n);
    let someComplementIsFailing = false;
    while (start < inp.length) {
      const complement = [...inp.slice(0, start), ...inp.slice(start + subsetLength)];
      if ((await run(complement)) === 'FAIL') {
        inp = complement;
        n = Math.max(n - 1, 2);
        someComplementIsFailing = true;
        break;
      }
      start += subsetLength;
    }
    if (!someComplementIsFailing) {
      if (n === inp.length) break;
      n = Math.min(n * 2, inp.length);
    }
  }
  return { result: [...inp], tests, cacheHits };
}
