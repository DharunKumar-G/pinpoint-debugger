import type { FailureSignature } from '@pinpoint/core';
import { describe, expect, it } from 'vitest';
import { judge, type RunOutcome } from '../src/index';

const crash: FailureSignature = {
  kind: 'exception',
  type: 'TypeError',
  message: 'Reduce of empty array with no initial value',
  frames: ['demo/shopzero/src/checkout.ts:checkout'],
  route: 'POST /api/checkout',
  status: 500,
  hash: '0123456789abcdef',
};
const other: FailureSignature = { ...crash, message: 'x is undefined', hash: 'fedcba9876543210' };
const done: RunOutcome = { completed: true, statuses: { s0001: 200 }, durationMs: 1 };

describe('judge', () => {
  it('a timeout is FAIL only when a timeout is expected', () => {
    const timedOut: RunOutcome = { completed: false, timedOut: true, statuses: {}, durationMs: 1 };
    expect(judge(timedOut, crash)).toBe('UNRESOLVED');
    expect(judge(timedOut, { ...crash, kind: 'timeout' })).toBe('FAIL');
  });
  it('an unbound variable is UNRESOLVED', () => {
    expect(
      judge({ completed: false, unboundVar: 'cartId', statuses: {}, durationMs: 0 }, crash),
    ).toBe('UNRESOLVED');
  });
  it('the same failure is FAIL', () => {
    expect(judge({ ...done, failure: { ...crash } }, crash)).toBe('FAIL');
  });
  it('a different failure is UNRESOLVED', () => {
    expect(judge({ ...done, failure: other }, crash)).toBe('UNRESOLVED');
  });
  it('no failure is PASS', () => {
    expect(judge(done, crash)).toBe('PASS');
  });
});
