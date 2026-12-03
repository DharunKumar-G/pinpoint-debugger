import { type Rng, seededRng, type Verdict } from '@pinpoint/core';
import { describe, expect, it } from 'vitest';
import vectors from '../../../bench/parity/ddmin/vectors.json';
import { ddmin } from '../src/index';

type Predicate = { all: readonly number[]; requires: readonly number[] };

// Same predicate as make_test in bench/parity/ddmin/generate.py.
const makeTest =
  (v: Predicate, calls: { n: number }) =>
  async (subset: readonly number[]): Promise<Verdict> => {
    calls.n += 1;
    const s = new Set(subset);
    if (!v.requires.every((r) => s.has(r))) return 'UNRESOLVED';
    return v.all.every((a) => s.has(a)) ? 'FAIL' : 'PASS';
  };
const range = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

describe('ddmin parity with debuggingbook 1.3.2', () => {
  for (const v of vectors.vectors) {
    it(`${v.name}: same result and same test count with the cache off`, async () => {
      const calls = { n: 0 };
      const out = await ddmin(range(v.n), makeTest(v, calls), { cache: false });
      expect(out.result).toEqual(v.result);
      expect(out.tests).toBe(v.tests);
      expect(calls.n).toBe(v.tests);
    });
    it(`${v.name}: same result with the cache on, never more tests`, async () => {
      const out = await ddmin(range(v.n), makeTest(v, { n: 0 }));
      expect(out.result).toEqual(v.result);
      expect(out.tests).toBeLessThanOrEqual(v.tests);
      // The cache changes only who answers, never which subsets are asked about.
      expect(out.tests + out.cacheHits).toBe(v.tests);
    });
  }
});

describe('ddmin', () => {
  it('rejects an input that already passes', async () => {
    await expect(ddmin([1, 2, 3], async () => 'PASS')).rejects.toMatchObject({
      code: 'E_PASSING_INPUT',
    });
  });

  it('results are 1-minimal on 50 seeded random cases', async () => {
    const rng = seededRng(7);
    for (let i = 0; i < 50; i += 1) {
      const c = randomCase(rng);
      const test = makeTest(c, { n: 0 });
      const { result } = await ddmin(range(c.n), test);
      expect(await test(result)).toBe('FAIL');
      for (const item of result) {
        expect(await test(result.filter((other) => other !== item))).not.toBe('FAIL');
      }
    }
  });

  it('uses a custom cache key', async () => {
    const keys: string[] = [];
    const key = (subset: readonly number[]) => {
      keys.push(subset.join(','));
      return subset.join(',');
    };
    const out = await ddmin(range(8), makeTest({ all: [5], requires: [] }, { n: 0 }), { key });
    expect(out.result).toEqual([5]);
    expect(keys).toHaveLength(out.tests + out.cacheHits);
  });
});

/** n in 2..40, 1-3 distinct causes, and 0-1 required items that are not causes. */
function randomCase(rng: Rng): Predicate & { n: number } {
  const n = 2 + Math.floor(rng.next() * 39);
  const pool = range(n);
  const pick = () => pool.splice(Math.floor(rng.next() * pool.length), 1)[0] ?? 0;
  const all = Array.from({ length: Math.min(n, 1 + Math.floor(rng.next() * 3)) }, pick);
  const requires = pool.length > 0 && rng.next() < 0.5 ? [pick()] : [];
  return { n, all, requires };
}
