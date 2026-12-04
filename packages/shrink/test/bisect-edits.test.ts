import { readFile } from 'node:fs/promises';
import type { Verdict } from '@pinpoint/core';
import { describe, expect, it } from 'vitest';
import { bisectEdits, type Hunk } from '../src/index';

type Vector = {
  name: string;
  patches: string[];
  outcomes: Record<string, Verdict>;
  pass: number[];
  fail: number[];
  diff: number[];
  tests: number;
};

const VECTORS = JSON.parse(
  await readFile(new URL('../../../bench/parity/change-dd/vectors.json', import.meta.url), 'utf8'),
) as { vectors: Vector[] };

/** Stand-in hunks: the parity test only needs distinct items in the original order. */
const hunksOf = (n: number): Hunk[] =>
  Array.from({ length: n }, (_, i) => ({
    file: 'f.py',
    fileHeader: [],
    header: `@@ -${i + 1} +${i + 1} @@ #${i}`,
    lines: [],
  }));

describe('bisectEdits', () => {
  for (const vector of VECTORS.vectors) {
    it(`reproduces ChangeDebugger on "${vector.name}"`, async () => {
      const hunks = hunksOf(vector.patches.length);
      const indexOf = new Map(hunks.map((hunk, i) => [hunk, i]));
      const result = await bisectEdits(
        hunks,
        async (subset) => {
          const key = subset.map((hunk) => indexOf.get(hunk)).join(',');
          const verdict = vector.outcomes[key];
          if (verdict === undefined) throw new Error(`no recorded outcome for [${key}]`);
          return verdict;
        },
        { cache: false },
      );
      const indices = (list: readonly Hunk[]) => list.map((hunk) => indexOf.get(hunk));
      expect(indices(result.pass)).toEqual(vector.pass);
      expect(indices(result.fail)).toEqual(vector.fail);
      expect(indices(result.diff)).toEqual(vector.diff);
      expect(result.tests).toBe(vector.tests);
    });
  }

  it('keeps two hunks that only fail together in the failing set', async () => {
    const hunks = hunksOf(6);
    const [helper, caller] = [hunks[1], hunks[4]];
    const result = await bisectEdits(hunks, async (subset) => {
      const has = (hunk: Hunk | undefined) => hunk !== undefined && subset.includes(hunk);
      if (has(caller) && !has(helper)) return 'UNRESOLVED'; // the caller does not compile alone
      return has(caller) && has(helper) ? 'FAIL' : 'PASS';
    });
    expect(result.fail).toEqual(expect.arrayContaining([helper, caller]));
    expect(result.diff).toEqual([caller]);
  });

  it('treats a subset that does not apply as UNRESOLVED, not as a failure', async () => {
    const hunks = hunksOf(4);
    const result = await bisectEdits(hunks, async (subset) => {
      if (subset.includes(hunks[0] as Hunk) !== subset.includes(hunks[1] as Hunk)) {
        return 'UNRESOLVED'; // hunks 0 and 1 overlap and only apply together
      }
      return subset.includes(hunks[3] as Hunk) ? 'FAIL' : 'PASS';
    });
    expect(result.diff).toEqual([hunks[3]]);
  });
});
