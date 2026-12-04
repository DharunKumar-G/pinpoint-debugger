import type { HttpStep, RunRecord, Step, Trace, Verdict } from '@pinpoint/core';
import { stableStringify } from '@pinpoint/core';
import { describe, expect, it } from 'vitest';
import { valuePredicates } from '../src/index';

const patch = (id: string, product: string, qty: number): HttpStep => ({
  id,
  kind: 'http',
  t: 0,
  method: 'PATCH',
  path: `/api/cart/{{cartId}}/items/${product}`,
  body: { qty },
  uses: ['cartId'],
});
const checkout: HttpStep = {
  id: 's9',
  kind: 'http',
  t: 0,
  method: 'POST',
  path: '/api/checkout',
  body: { cartId: '{{cartId}}' },
};
// qty 2, 0 and 105 on the same route (three products), then the checkout. A run's truth comes from
// the last value it sent on the route.
const TRACE: Trace = {
  schemaVersion: 1,
  sessionId: 'pred',
  app: { name: 'shopzero', baseUrl: 'http://127.0.0.1:1' },
  steps: [patch('s2', 'p2', 2), patch('s1', 'p1', 0), patch('s3', 'p3', 105), checkout],
  deps: {},
};
const run = (id: string, stepIds: string[], verdict: Verdict): RunRecord => ({
  id,
  stepIds,
  verdict,
  durationMs: 1,
});
const RUNS: RunRecord[] = [
  run('r1', ['s1', 's9'], 'FAIL'),
  run('r2', ['s2', 's1', 's9'], 'FAIL'), // qty 2, then 0: the last value is 0
  run('r3', ['s2', 's9'], 'PASS'),
  run('r4', ['s3', 's9'], 'PASS'),
  run('r5', ['s1'], 'PASS'),
  run('r6', ['s9'], 'UNRESOLVED'),
];
const ROUTE = 'PATCH /api/cart/{cartId}/items/{id}';

describe('valuePredicates', () => {
  it('/qty ==0 has a positive increase and the highest importance; >0 is dropped', () => {
    const predicates = valuePredicates(TRACE, RUNS);
    expect(predicates[0]).toMatchObject({
      stepRoute: ROUTE,
      pointer: '/qty',
      op: '==0',
      failTrue: 2,
      passTrue: 1,
      failObserved: 2,
      passObserved: 3,
    });
    // Failure 2/3, Context 2/5: Increase 4/15. Two failing runs: log 2 / log 2 = 1.
    expect(predicates[0]?.increase).toBeCloseTo(4 / 15, 12);
    expect(predicates[0]?.importance).toBeCloseTo(2 / (15 / 4 + 1), 12);
    expect(predicates.some((p) => p.op === '>0')).toBe(false);
    expect(predicates.some((p) => p.op === '<0')).toBe(false);
    expect(predicates.every((p) => p.increase > 0)).toBe(true);
    for (let i = 1; i < predicates.length; i += 1) {
      expect(predicates[i - 1]?.importance).toBeGreaterThanOrEqual(predicates[i]?.importance ?? 0);
    }
  });

  it('the last value on a route decides: qty 2 then 0 is not qty > 0', () => {
    // "True at least once" would give >0 Failure 2/3 against Context 2/5 here, a positive increase.
    const runs = [
      run('f1', ['s2', 's1', 's9'], 'FAIL'),
      run('f2', ['s2', 's1', 's9'], 'FAIL'),
      run('p1', ['s1'], 'PASS'),
      run('p2', ['s1'], 'PASS'),
      run('p3', ['s3', 's9'], 'PASS'),
    ];
    const predicates = valuePredicates(TRACE, runs);
    expect(predicates.map((p) => p.op)).toEqual(['==0']);
  });

  it('values come from the steps a run replayed when they differ from the trace', () => {
    // Value shrinking replayed s3 with qty 0 and it failed: that run counts qty == 0 as true.
    const shrunk: Step[] = [{ ...patch('s3', 'p3', 0) }, checkout];
    const runs = [...RUNS, run('r7', ['s3', 's9'], 'FAIL')];
    const predicates = valuePredicates(TRACE, runs, new Map([['r7', shrunk]]));
    expect(predicates[0]).toMatchObject({ op: '==0', failTrue: 3, failObserved: 3 });
  });

  it('template values are not observed, and the output is byte-identical twice', () => {
    const predicates = valuePredicates(TRACE, RUNS);
    expect(predicates.some((p) => p.stepRoute === 'POST /api/checkout')).toBe(false);
    expect(stableStringify(valuePredicates(TRACE, RUNS))).toBe(stableStringify(predicates));
  });
});
