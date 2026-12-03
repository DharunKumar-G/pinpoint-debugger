import { describe, expect, it } from 'vitest';
import { violatesDeps } from '../src/index';

const deps = { s0002: ['s0001'], s0003: ['s0001'], s0004: ['s0001'] };

describe('violatesDeps', () => {
  it('flags a consumer without its producer', () => {
    expect(violatesDeps(['s0002', 's0004'], deps)).toBe('deps:s0002<-s0001');
  });
  it('accepts a closed set', () => {
    expect(violatesDeps(['s0001', 's0004'], deps)).toBeUndefined();
  });
});
