import type { LineHits, Trace } from '@pinpoint/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type CoverageProbe, makeTester, runSteps, type Target, type Tester } from '../src/index';
import { fixtureTrace, startShopZeroTarget, stepsOf, withRealFailure } from './helpers';

const flakyBase: Trace = {
  schemaVersion: 1,
  sessionId: 'flaky',
  app: { name: 'shopzero', baseUrl: 'http://127.0.0.1' },
  steps: [{ id: 's0001', kind: 'http', t: 0, method: 'GET', path: '/api/flaky' }],
  deps: {},
};

let target: Target;
let stop: () => Promise<void>;
let trace: Trace;
let tester: Tester;

beforeAll(async () => {
  ({ target, stop } = await startShopZeroTarget());
  trace = await withRealFailure(fixtureTrace, target);
  tester = makeTester(trace, target);
});
afterAll(async () => {
  await stop();
});

describe('makeTester', () => {
  it('the full recipe fails', async () => {
    expect(await tester.test(['s0001', 's0002', 's0003', 's0004'])).toBe('FAIL');
  });

  it('without the quantity change it passes', async () => {
    expect(await tester.test(['s0001', 's0002', 's0004'])).toBe('PASS');
  });

  it('without the cart it is unresolved and sends nothing', async () => {
    const outcome = await runSteps(stepsOf(trace, ['s0002', 's0003', 's0004']), target, {
      timeoutMs: 2000,
    });
    expect(outcome).toMatchObject({ completed: false, unboundVar: 'cartId', statuses: {} });
    expect(await tester.test(['s0002', 's0003', 's0004'])).toBe('UNRESOLVED');
    expect(tester.runs.at(-1)?.reason).toBe('unbound:cartId');
  });

  it('keeps the original step order and numbers its runs', async () => {
    const ordered = makeTester(trace, target);
    expect(await ordered.test(['s0004', 's0003', 's0002', 's0001'])).toBe('FAIL');
    expect(await ordered.test(['s0001'])).toBe('PASS');
    expect(ordered.runs.map((run) => [run.id, run.stepIds])).toEqual([
      ['r0001', ['s0001', 's0002', 's0003', 's0004']],
      ['r0002', ['s0001']],
    ]);
  });

  it('tester: a flaky endpoint is UNRESOLVED and flagged flaky', async () => {
    const flakyTrace = await withRealFailure(flakyBase, target, 2);
    const flaky = makeTester(flakyTrace, target, { repeats: 3 });
    expect(await flaky.test(['s0001'])).toBe('UNRESOLVED');
    expect(flaky.runs.at(-1)?.flaky).toBe(true);
    expect(flaky.replays).toBe(3);
  });

  it('skip avoids a replay', async () => {
    const t = makeTester(trace, target, {
      skip: (ids) => (ids.includes('s0001') ? undefined : 'deps:s0002<-s0001'),
    });
    expect(await t.test(['s0002'])).toBe('UNRESOLVED');
    expect(t.replays).toBe(0);
    expect(t.requested).toBe(1);
    expect(t.runs.at(-1)).toMatchObject({ reason: 'deps:s0002<-s0001', durationMs: 0 });
  });

  it('testSteps replays edited steps and records them as a run', async () => {
    const t = makeTester(trace, target);
    const steps = stepsOf(trace, ['s0001', 's0002', 's0003', 's0004']);
    const qtyOne = steps.map((step) =>
      step.id === 's0003' && step.kind === 'http' ? { ...step, body: { qty: 1 } } : step,
    );
    expect(await t.testSteps(steps)).toBe('FAIL');
    expect(await t.testSteps(qtyOne)).toBe('PASS');
    expect(t.runs.map((run) => [run.id, run.verdict, run.stepIds])).toEqual([
      ['r0001', 'FAIL', ['s0001', 's0002', 's0003', 's0004']],
      ['r0002', 'PASS', ['s0001', 's0002', 's0003', 's0004']],
    ]);
    expect(t.requested).toBe(2);
    // The steps each testSteps run sent, since its record has ids only.
    expect(t.replayed.get('r0002')).toEqual(qtyOne);
  });

  it('testSteps rejects steps of the wrong kind', async () => {
    const ui = {
      id: 's0009',
      kind: 'ui' as const,
      t: 0,
      action: 'click' as const,
      target: 'testid=x',
    };
    await expect(makeTester(trace, target).testSteps([ui])).rejects.toMatchObject({
      code: 'E_STEP_KIND',
    });
  });

  it('a coverage probe starts after each reset and keeps the first attempt of each run', async () => {
    const calls: string[] = [];
    let takes = 0;
    const probe: CoverageProbe = {
      async start() {
        calls.push('start');
      },
      async take(): Promise<LineHits> {
        takes += 1;
        calls.push('take');
        return { 'a.ts': { '1': takes } };
      },
    };
    const counted: Target = {
      baseUrl: target.baseUrl,
      async reset() {
        calls.push('reset');
        await target.reset();
      },
      lastFailure: () => target.lastFailure(),
    };
    const t = makeTester(trace, counted, {
      repeats: 2,
      coverage: probe,
      skip: (ids) => (ids.includes('s0001') ? undefined : 'deps:s0002<-s0001'),
    });
    expect(await t.test(['s0001', 's0002', 's0003', 's0004'])).toBe('FAIL');
    expect(await t.test(['s0002'])).toBe('UNRESOLVED');
    expect(calls).toEqual(['reset', 'start', 'take', 'reset', 'start', 'take']);
    expect([...t.coverage.entries()]).toEqual([['r0001', { 'a.ts': { '1': 1 } }]]);
  });
});
