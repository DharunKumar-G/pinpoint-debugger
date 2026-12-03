import type { LineHits, RunRecord, Verdict } from '@pinpoint/core';
import { describe, expect, it } from 'vitest';
import { buildSpectrum } from '../src/index';

function run(id: string, verdict: Verdict): RunRecord {
  return { id, stepIds: [], verdict, durationMs: 1 };
}

describe('buildSpectrum', () => {
  it('buildSpectrum counts only PASS and FAIL runs with coverage', () => {
    const rows = buildSpectrum(
      [
        run('r0001', 'FAIL'),
        run('r0002', 'PASS'),
        run('r0003', 'UNRESOLVED'),
        run('r0004', 'PASS'),
      ],
      new Map<string, LineHits>([
        ['r0001', { 'a.ts': { '3': 1, '4': 1 } }],
        ['r0002', { 'a.ts': { '3': 2 } }],
        ['r0003', { 'a.ts': { '4': 9 } }],
        ['r0004', { 'a.ts': { '5': 1 } }],
      ]),
    );
    expect(rows.find((r) => r.line === 4)).toMatchObject({ ef: 1, ep: 0, nf: 0, np: 2, ochiai: 1 });
    expect(rows.find((r) => r.line === 3)).toMatchObject({ ef: 1, ep: 1, np: 1 });
  });

  it('skips runs without coverage and sorts rows by file, then line', () => {
    const rows = buildSpectrum(
      [run('r0001', 'FAIL'), run('r0002', 'FAIL'), run('r0003', 'PASS')],
      new Map<string, LineHits>([
        ['r0001', { 'b.ts': { '2': 1 }, 'a.ts': { '10': 1, '9': 1 } }],
        ['r0003', { 'a.ts': { '9': 1 } }],
      ]),
    );
    expect(rows.map((r) => `${r.file}:${r.line}`)).toEqual(['a.ts:9', 'a.ts:10', 'b.ts:2']);
    expect(rows[0]).toEqual({
      file: 'a.ts',
      line: 9,
      ef: 1,
      ep: 1,
      nf: 0,
      np: 0,
      // biome-ignore lint/suspicious/noApproximativeNumericConstant: scores are stored rounded to 6 decimals
      ochiai: 0.707107,
      tarantula: 0.5,
    });
  });
});
