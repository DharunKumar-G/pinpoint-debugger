import type { Finding, SpectrumRow } from '@pinpoint/core';
import { describe, expect, it } from 'vitest';
import { ochiai, rankLines, tarantula } from '../src/index';

const F = 5;
const P = 4;

function row(file: string, line: number, { ef, ep }: { ef: number; ep: number }): SpectrumRow {
  return {
    file,
    line,
    ef,
    ep,
    nf: F - ef,
    np: P - ep,
    ochiai: ochiai(ef, ep, F),
    tarantula: tarantula(ef, ep, F, P),
  };
}

function finding(file: string, line: number): Finding {
  return { id: 'f1', guard: 'redos', file, line, severity: 'high', message: 'slow regex' };
}

describe('rankLines', () => {
  it('rankLines: an error handler that only runs on failure ranks below the crash function', () => {
    const rows = [
      row('demo/shopzero/src/app.ts', 140, { ef: 5, ep: 0 }), // ochiai 1.0
      row('demo/shopzero/src/checkout.ts', 17, { ef: 5, ep: 4 }),
    ];
    const ranked = rankLines(rows, {
      frames: ['demo/shopzero/src/checkout.ts:checkout', 'demo/shopzero/src/app.ts:<anonymous>'],
      functionOf: (file) => (file.endsWith('checkout.ts') ? 'checkout' : 'handleErrors'),
    });
    expect(ranked[0]).toMatchObject({
      file: 'demo/shopzero/src/checkout.ts',
      line: 17,
      fn: 'checkout',
    });
    expect(ranked[0]?.reasons).toContain('on the crash stack (frame 1: checkout)');
    expect(ranked[1]).toMatchObject({ file: 'demo/shopzero/src/app.ts', score: 1 });
  });

  it('crash line ranks first within its function', () => {
    // Ten lines of checkout share one score (function-level coverage); line 17 threw.
    const rows = Array.from({ length: 10 }, (_, i) =>
      row('demo/shopzero/src/checkout.ts', 9 + i, { ef: 5, ep: 4 }),
    );
    const ranked = rankLines(rows, {
      frames: ['demo/shopzero/src/checkout.ts:checkout'],
      functionOf: () => 'checkout',
      crash: [{ file: 'demo/shopzero/src/checkout.ts', line: 17, fn: 'checkout' }],
    });
    expect(ranked[0]).toMatchObject({ line: 17 });
    expect(ranked[0]?.reasons).toEqual([
      'on the crash stack (frame 1: checkout)',
      'crash line (frame 1)',
      'ochiai 0.745 (failing 5/5, passing 4/4)',
    ]);
    expect(ranked.slice(1).map((r) => r.line)).toEqual([9, 10, 11, 12, 13, 14, 15, 16, 18]);
  });

  it('rankLines: a guard finding breaks a tie', () => {
    const rows = [row('a.ts', 1, { ef: 3, ep: 1 }), row('b.ts', 7, { ef: 3, ep: 1 })];
    const ranked = rankLines(rows, { findings: [finding('b.ts', 7)] });
    expect(ranked.map((r) => r.file)).toEqual(['b.ts', 'a.ts']);
    expect(ranked[0]?.reasons).toContain('guard finding: redos');
  });

  it('orders by stack frame, then Ochiai, then file and line, and explains the score', () => {
    const rows = [
      row('z.ts', 3, { ef: 5, ep: 0 }),
      row('a.ts', 8, { ef: 4, ep: 2 }),
      row('a.ts', 2, { ef: 4, ep: 2 }),
      row('lib.ts', 5, { ef: 5, ep: 4 }),
      row('main.ts', 1, { ef: 5, ep: 4 }),
    ];
    const ranked = rankLines(rows, {
      frames: ['lib.ts:inner', 'main.ts:outer'],
      functionOf: (file) => ({ 'lib.ts': 'inner', 'main.ts': 'outer' })[file],
    });
    expect(ranked.map((r) => `${r.file}:${r.line}`)).toEqual([
      'lib.ts:5',
      'main.ts:1',
      'z.ts:3',
      'a.ts:2',
      'a.ts:8',
    ]);
    expect(ranked[1]?.reasons).toEqual([
      'on the crash stack (frame 2: outer)',
      'ochiai 0.745 (failing 5/5, passing 4/4)',
    ]);
    expect(ranked[2]).toEqual({
      file: 'z.ts',
      line: 3,
      score: 1,
      reasons: ['ochiai 1.000 (failing 5/5, passing 0/4)'],
    });
  });
});
