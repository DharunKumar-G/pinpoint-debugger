import { describe, expect, it } from 'vitest';
import vectors from '../../../bench/parity/sbfl-ochiai/vectors.json';
import { ochiai, tarantula } from '../src/index';

describe('ochiai and tarantula (debuggingbook parity)', () => {
  for (const v of vectors.lines) {
    it(`middle() line ${v.line} matches debuggingbook`, () => {
      expect(ochiai(v.ef, v.ep, vectors.F)).toBeCloseTo(v.ochiai, 6);
      expect(tarantula(v.ef, v.ep, vectors.F, vectors.P)).toBeCloseTo(v.tarantula, 6);
    });
  }

  it('ochiai and tarantula are 0 for a line no failing run executes', () => {
    expect(ochiai(0, 3, 2)).toBe(0);
    expect(tarantula(0, 3, 2, 5)).toBe(0);
  });

  it('a zero divisor drops its term instead of failing', () => {
    expect(ochiai(0, 0, 0)).toBe(0);
    expect(tarantula(2, 0, 2, 0)).toBe(1); // no passing runs at all
    expect(tarantula(1, 1, 2, 2)).toBe(0.5);
  });
});
