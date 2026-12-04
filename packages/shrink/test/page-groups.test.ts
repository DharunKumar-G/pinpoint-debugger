import type { Step, Verdict } from '@pinpoint/core';
import { describe, expect, it } from 'vitest';
import { ddmin, hdd, pageGroups } from '../src/index';

const ui = (id: string, action: 'goto' | 'click' | 'fill', value?: string): Step => ({
  id,
  kind: 'ui',
  t: 0,
  action,
  ...(action === 'goto' ? { value: value ?? '/' } : { target: `testid=${id}` }),
});

describe('pageGroups', () => {
  it('opens a group at every goto; steps before the first goto form their own group', () => {
    const steps = [
      ui('s01', 'click'),
      ui('s02', 'goto', '/'),
      ui('s03', 'click'),
      ui('s04', 'fill'),
      ui('s05', 'goto', '/cart'),
      ui('s06', 'click'),
      ui('s07', 'goto', '/checkout'),
      ui('s08', 'click'),
      ui('s09', 'fill'),
      ui('s10', 'click'),
      ui('s11', 'click'),
      ui('s12', 'click'),
    ];
    expect(pageGroups(steps)).toEqual([
      ['s01'],
      ['s02', 's03', 's04'],
      ['s05', 's06'],
      ['s07', 's08', 's09', 's10', 's11', 's12'],
    ]);
  });

  it('puts an HTTP step in the group of the UI step before it', () => {
    const http = (id: string): Step => ({ id, kind: 'http', t: 0, method: 'GET', path: '/api/x' });
    const steps = [
      http('h0'),
      ui('a', 'goto'),
      http('h1'),
      ui('b', 'click'),
      ui('c', 'goto'),
      http('h2'),
    ];
    expect(pageGroups(steps)).toEqual([['h0'], ['a', 'h1', 'b'], ['c', 'h2']]);
  });

  it('keeps one group when there is no goto', () => {
    expect(pageGroups([ui('a', 'click'), ui('b', 'fill')])).toEqual([['a', 'b']]);
  });
});

// Six pages of five steps each: "p<page>s0" is the page's goto. The failure needs two steps on
// two pages, and a step without its page's goto cannot find its element (UNRESOLVED).
const PAGES = Array.from({ length: 6 }, (_, p) =>
  Array.from({ length: 5 }, (_, s) => `p${p}s${s}`),
);
const ALL = PAGES.flat();
const CAUSE = ['p2s3', 'p5s1'];
function oracle(verdicts: Verdict[]) {
  return async (subset: readonly string[]): Promise<Verdict> => {
    const has = new Set(subset);
    const orphan = subset.some((id) => !id.endsWith('s0') && !has.has(`${id.slice(0, 2)}s0`));
    const verdict: Verdict = orphan
      ? 'UNRESOLVED'
      : CAUSE.every((id) => has.has(id))
        ? 'FAIL'
        : 'PASS';
    verdicts.push(verdict);
    return verdict;
  };
}

describe('hdd', () => {
  it('reaches the same 1-minimal recipe as plain ddmin with fewer tests', async () => {
    const plainVerdicts: Verdict[] = [];
    const plain = await ddmin(ALL, oracle(plainVerdicts));
    const groupedVerdicts: Verdict[] = [];
    const grouped = await hdd(PAGES, oracle(groupedVerdicts));
    expect(grouped.result).toEqual(['p2s0', 'p2s3', 'p5s0', 'p5s1']);
    expect(plain.result).toEqual(grouped.result);
    expect(grouped.tests).toBeLessThan(plain.tests);
    expect(groupedVerdicts.filter((v) => v === 'UNRESOLVED').length).toBeLessThan(
      plainVerdicts.filter((v) => v === 'UNRESOLVED').length,
    );
  });

  it('never tests a page without its goto while whole pages are being dropped', async () => {
    const seen: string[][] = [];
    const verdicts: Verdict[] = [];
    const test = oracle(verdicts);
    await hdd(PAGES, async (subset) => {
      seen.push([...subset]);
      return test(subset);
    });
    // Level 1 tests are unions of whole pages: every test until the first non-union one.
    const firstPartial = seen.findIndex((subset) =>
      PAGES.some((page) => {
        const n = page.filter((id) => subset.includes(id)).length;
        return n > 0 && n < page.length;
      }),
    );
    expect(firstPartial).toBeGreaterThan(0);
    expect(verdicts.slice(0, firstPartial)).not.toContain('UNRESOLVED');
  });
});
