// Hierarchical delta debugging over page visits.
//
// Paper:   G. Misherghi and Z. Su, "HDD: Hierarchical Delta Debugging", ICSE 2006.
//          https://doi.org/10.1145/1134285.1134307
// Reference (read, not copied): picireny, https://github.com/renatahodovan/picireny (BSD-3-Clause),
//          which runs ddmin over the nodes of each level of a parse tree, top down.
// Reimplemented for Pinpoint: a UI trace has two levels, page visits and their steps. Level 1 runs
// ddmin over whole page groups, so a page's `goto` never leaves without the steps that need it;
// level 2 runs ddmin over the steps of the groups left. Decision: research/registry.yaml `hdd`.
import type { Step, Verdict } from '@pinpoint/core';
import { ddmin } from './ddmin';

/**
 * Splits a trace's step ids into page visits: every UI `goto` opens a group, steps before the first
 * `goto` form group 0, and an HTTP step joins the group of the step before it.
 */
export function pageGroups(steps: readonly Step[]): string[][] {
  const groups: string[][] = [];
  let current: string[] | undefined;
  for (const step of steps) {
    if (current === undefined || (step.kind === 'ui' && step.action === 'goto')) {
      current = [];
      groups.push(current);
    }
    current.push(step.id);
  }
  return groups;
}

export type HddOptions<T> = {
  /** Cache key of a subset (default JSON.stringify). One cache serves both levels. */
  key?: (subset: readonly T[]) => string;
};

export type HddResult<T> = {
  result: T[];
  /** Indexes of the groups level 1 kept. */
  groups: number[];
  /** Real calls to `test` over both levels, including the initial check of the full input. */
  tests: number;
  cacheHits: number;
};

/** Two-level ddmin: whole groups first, then the items of the groups left, in input order. */
export async function hdd<T>(
  groups: readonly (readonly T[])[],
  test: (subset: readonly T[]) => Promise<Verdict>,
  opts: HddOptions<T> = {},
): Promise<HddResult<T>> {
  const key = opts.key ?? ((subset: readonly T[]) => JSON.stringify(subset));
  const cache = new Map<string, Verdict>();
  let tests = 0;
  let cacheHits = 0;

  async function run(subset: readonly T[]): Promise<Verdict> {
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

  const nonEmpty = groups.flatMap((group, index) => (group.length > 0 ? [index] : []));
  const items = (indexes: readonly number[]) =>
    indexes.flatMap((index) => [...(groups[index] ?? [])]);
  const level1 = await ddmin(nonEmpty, (indexes) => run(items(indexes)), { cache: false });
  const level2 = await ddmin(items(level1.result), run, { cache: false });
  return { result: level2.result, groups: level1.result, tests, cacheHits };
}
