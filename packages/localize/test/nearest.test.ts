import type { LineHits, RunRecord, Verdict } from '@pinpoint/core';
import { describe, expect, it } from 'vitest';
import { coverageDiff, nearestPassingRun, ochiai, rankLines, tarantula } from '../src/index';

function run(id: string, verdict: Verdict): RunRecord {
  return { id, stepIds: [], verdict, durationMs: 1 };
}

describe('nearest passing run', () => {
  it('coverageDiff lists lines hit only in the failing run', () => {
    expect(
      coverageDiff({ 'a.ts': { '1': 1, '2': 1 } }, { 'a.ts': { '1': 3 }, 'b.ts': { '9': 1 } }),
    ).toEqual([{ file: 'a.ts', line: 2 }]);
  });

  it('coverageDiff sorts by file, then line', () => {
    expect(coverageDiff({ 'b.ts': { '3': 1 }, 'a.ts': { '10': 1, '9': 2 } }, {})).toEqual([
      { file: 'a.ts', line: 9 },
      { file: 'a.ts', line: 10 },
      { file: 'b.ts', line: 3 },
    ]);
  });

  it('nearestPassingRun picks the smallest symmetric difference, lowest id on ties', () => {
    const runs = [
      run('r0001', 'FAIL'),
      run('r0002', 'PASS'),
      run('r0003', 'PASS'),
      run('r0004', 'PASS'),
      run('r0005', 'UNRESOLVED'),
      run('r0006', 'PASS'),
    ];
    const hits = new Map<string, LineHits>([
      ['r0001', { 'a.ts': { '1': 1, '2': 1, '3': 1 } }],
      ['r0002', { 'a.ts': { '1': 1 } }], // distance 2
      ['r0003', { 'a.ts': { '1': 1, '2': 1, '4': 1 } }], // distance 2
      ['r0004', { 'a.ts': { '1': 1, '2': 1, '3': 1, '4': 1, '5': 1 } }], // distance 2
      ['r0005', { 'a.ts': { '1': 1, '2': 1, '3': 1 } }], // not a PASS
      // r0006 has no coverage
    ]);
    expect(nearestPassingRun(runs, hits, 'r0001')).toBe('r0002');
    hits.set('r0004', { 'a.ts': { '1': 1, '2': 1, '3': 1, '4': 1 } }); // distance 1
    expect(nearestPassingRun(runs, hits, 'r0001')).toBe('r0004');
    expect(nearestPassingRun([run('r0001', 'FAIL')], hits, 'r0001')).toBeUndefined();
  });

  it('rankLines: a diff adds a reason without changing the order', () => {
    const rows = [1, 2].map((line) => ({
      file: 'a.ts',
      line,
      ef: 2,
      ep: 1,
      nf: 0,
      np: 1,
      ochiai: ochiai(2, 1, 2),
      tarantula: tarantula(2, 1, 2, 2),
    }));
    const plain = rankLines(rows);
    const withDiff = rankLines(rows, { diff: [{ file: 'a.ts', line: 2 }] });
    expect(withDiff.map((r) => r.line)).toEqual(plain.map((r) => r.line));
    expect(withDiff[1]?.reasons).toContain(
      'only in the failing run, not in its nearest passing run',
    );
    expect(withDiff[0]?.reasons).not.toContain(
      'only in the failing run, not in its nearest passing run',
    );
  });
});
