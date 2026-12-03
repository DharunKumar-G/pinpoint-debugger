import { describe, expect, it } from 'vitest';
import { enclosingFunction, functionAt } from '../src/index';

const SOURCE = [
  'import { x } from "./x";', // 1
  'export function outer(a: number): number {', // 2
  '  const inner = (b: number) => {', // 3
  '    return b + 1;', // 4
  '  };', // 5
  '  return [a].map((v) => inner(v))[0] ?? 0;', // 6
  '}', // 7
  'class Cart {', // 8
  '  total(): number {', // 9
  '    return 1;', // 10
  '  }', // 11
  '}', // 12
  'const top = 1;', // 13
].join('\n');

describe('functionAt', () => {
  it('finds the innermost named function, method or named arrow', () => {
    expect(functionAt(SOURCE, 2)).toBe('outer');
    expect(functionAt(SOURCE, 4)).toBe('inner');
    expect(functionAt(SOURCE, 6)).toBe('outer'); // the arrow passed to map has no name
    expect(functionAt(SOURCE, 10)).toBe('total');
    expect(functionAt(SOURCE, 13)).toBeUndefined();
  });

  it('gives the function lines', () => {
    expect(enclosingFunction(SOURCE, 4)).toEqual({ name: 'inner', startLine: 3, endLine: 5 });
  });
});
