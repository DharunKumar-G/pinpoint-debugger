import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  type CaseStore,
  type HttpStep,
  MinimalRecipeSchema,
  openCaseStore,
  type Step,
  type UiStep,
  type Verdict,
} from '@pinpoint/core';
import { httpTarget } from '@pinpoint/replay';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RunningApp } from '../../../demo/shopzero/src/app';
import { shrinkCase, shrinkValues } from '../src/index';
import { recordPaddedSession, startRecorded } from './helpers';

function httpStep(fields: Partial<HttpStep> = {}): HttpStep {
  return { id: 's0001', kind: 'http', t: 0, method: 'POST', path: '/api/x', ...fields };
}

function uiFill(value: string): UiStep {
  return { id: 's0002', kind: 'ui', t: 0, action: 'fill', target: 'testid=qty-p1', value };
}

/** FAIL while `holds` is true of the steps; counts calls. */
function failWhile(holds: (steps: readonly Step[]) => boolean, calls = { n: 0 }) {
  return async (steps: readonly Step[]): Promise<Verdict> => {
    calls.n += 1;
    return holds(steps) ? 'FAIL' : 'PASS';
  };
}

type Body = { qty: number; name: string; items: number[] };
const bodyOf = (steps: readonly Step[], index = 0) => (steps[index] as HttpStep).body as Body;

describe('shrinkValues', () => {
  it('leaves placeholders and secret-looking keys alone', async () => {
    const steps = [httpStep({ body: { cartId: '{{cartId}}', password: 'hunter2', qty: 5 } })];
    const { steps: out } = await shrinkValues(steps, async () => 'FAIL');
    expect(out[0]).toMatchObject({ body: { cartId: '{{cartId}}', password: 'hunter2', qty: 0 } });
  });

  it('never edits the path, method, binds or uses', async () => {
    const step = httpStep({
      path: '/api/cart/{{cartId}}/items/7',
      binds: { cartId: '/cartId' },
      uses: ['cartId'],
    });
    const { steps: out, tests } = await shrinkValues([step], async () => 'FAIL');
    expect(out).toEqual([step]);
    expect(tests).toBe(0);
  });

  it('tries 0, 1, then halvings for integers and keeps the first that still fails', async () => {
    const calls = { n: 0 };
    const test = failWhile((steps) => bodyOf(steps).qty >= 10, calls);
    const { steps: out } = await shrinkValues([httpStep({ body: { qty: 37 } })], test);
    expect(bodyOf(out)).toEqual({ qty: 18 }); // 0 and 1 pass; 18 is the first halving that fails
    expect(calls.n).toBe(3);
  });

  it('shrinks other numbers to 0, strings to empty or their first half', async () => {
    const test = failWhile((steps) => String(bodyOf(steps).name).startsWith('ab'));
    const { steps: out } = await shrinkValues(
      [httpStep({ body: { name: 'abcdefgh', price: 2.5, flag: true, none: null } })],
      test,
    );
    expect(bodyOf(out)).toEqual({ name: 'abcd', price: 0, flag: true, none: null });
  });

  it('removes array elements one at a time, then shrinks what is left', async () => {
    const test = failWhile((steps) => (bodyOf(steps).items as number[]).includes(3));
    const { steps: out } = await shrinkValues([httpStep({ body: { items: [1, 3, 5] } })], test);
    expect(bodyOf(out)).toEqual({ items: [3] });
  });

  it('visits steps in order, then keys in sorted order', async () => {
    const seen: string[] = [];
    const steps = [
      httpStep({ id: 's0001', body: { b: 1, a: { d: 1, c: 1 } } }),
      httpStep({ id: 's0002', body: { z: 1 } }),
    ];
    await shrinkValues(steps, async (candidate) => {
      const changed = candidate.flatMap((step, index) =>
        JSON.stringify(step) === JSON.stringify(steps[index]) ? [] : [step.id],
      );
      seen.push(
        `${changed.join()}:${JSON.stringify((candidate[changed[0] === 's0001' ? 0 : 1] as HttpStep).body)}`,
      );
      return 'PASS';
    });
    expect(seen).toEqual([
      's0001:{"b":1,"a":{"d":1,"c":0}}',
      's0001:{"b":1,"a":{"d":0,"c":1}}',
      's0001:{"b":0,"a":{"d":1,"c":1}}',
      's0002:{"z":0}',
    ]);
  });

  it('shrinks numeric UI fill values like numbers and others like strings', async () => {
    const numeric = await shrinkValues([uiFill('12')], async () => 'FAIL');
    expect((numeric.steps[0] as UiStep).value).toBe('0');
    const text = await shrinkValues(
      [uiFill('hello')],
      failWhile((steps) => ((steps[0] as UiStep).value ?? '').length > 0),
    );
    expect((text.steps[0] as UiStep).value).toBe('he');
  });

  it('stops at maxTests', async () => {
    const steps = [httpStep({ body: { a: 100, b: 'long text', c: [1, 2, 3, 4] } })];
    const calls = { n: 0 };
    const { tests } = await shrinkValues(
      steps,
      failWhile(() => false, calls),
      { maxTests: 4 },
    );
    expect(tests).toBe(4);
    expect(calls.n).toBe(4);
  });
});

describe('shrinkCase with values', () => {
  let dir: string;
  let store: CaseStore;
  let app: RunningApp;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'pinpoint-values-'));
    store = openCaseStore(join(dir, 'store'));
    app = await startRecorded(store);
  });
  afterAll(async () => {
    await app?.close();
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  });

  it('shrinks the added quantity to 1 and keeps the 0', async () => {
    const handle = await recordPaddedSession(app, store); // adds p1 with qty 2, then sets it to 0
    const { recipe } = await shrinkCase(handle, httpTarget(app.url));
    const bodies = recipe.steps.map((s) => (s.kind === 'http' ? s.body : undefined));
    expect(bodies).toEqual([
      undefined,
      { productId: 'p1', qty: 1 },
      { qty: 0 },
      { cartId: '{{cartId_2}}' },
    ]);
    expect(await handle.read('minimal.json', MinimalRecipeSchema)).toEqual(recipe);
  });

  it('values: false keeps the recorded values', async () => {
    const handle = await recordPaddedSession(app, store, 'padded-2');
    const { recipe } = await shrinkCase(handle, httpTarget(app.url), { values: false });
    expect(recipe.steps.map((s) => (s.kind === 'http' ? s.body : undefined))[1]).toEqual({
      productId: 'p1',
      qty: 2,
    });
  });
});
