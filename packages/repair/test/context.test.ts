import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  type CaseHandle,
  fixedClock,
  type MinimalRecipe,
  openCaseStore,
  type RankedLine,
  seededRng,
  stableStringify,
  type Trace,
} from '@pinpoint/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildContext } from '../src/index';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const CHECKOUT = 'demo/shopzero/src/checkout.ts';
const REDUCE_LINE =
  readFileSync(join(ROOT, CHECKOUT), 'utf8')
    .split(/\r?\n/)
    .findIndex((line) => line.includes('billable.reduce((a, b)')) + 1;
const SIGNATURE = {
  kind: 'exception' as const,
  type: 'TypeError',
  message: 'Reduce of empty array with no initial value',
  frames: [`${CHECKOUT}:checkout`],
  route: 'POST /api/checkout',
  status: 500,
  hash: '0123456789abcdef',
};
const STEPS: MinimalRecipe['steps'] = [
  {
    id: 's0001',
    kind: 'http',
    t: 0,
    method: 'POST',
    path: '/api/login',
    body: { email: 'demo@shopzero.test', password: 'hunter2-secret' },
    response: { status: 200, body: { userId: 'u1', token: 'tok-abc' } },
  },
  {
    id: 's0002',
    kind: 'http',
    t: 10,
    method: 'POST',
    path: '/api/checkout',
    body: { cartId: 'c1' },
    response: { status: 500, body: { error: 'INTERNAL' } },
  },
];
const RANKED: RankedLine[] = [
  { file: 'demo/shopzero/BUGS.md', line: 3, score: 1, reasons: [] },
  { file: '../outside/secret.ts', line: 1, score: 1, reasons: [] },
  { file: CHECKOUT, line: REDUCE_LINE, fn: 'checkout', score: 0.9, reasons: [] },
  { file: 'demo/shopzero/src/store.ts', line: 30, score: 0.5, reasons: [] },
  { file: 'demo/shopzero/src/app.ts', line: 70, score: 0.4, reasons: [] },
];

describe('buildContext', () => {
  let dir: string;
  let handle: CaseHandle;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'repair-context-'));
    const store = openCaseStore(dir, { clock: fixedClock(0), rng: seededRng(1) });
    const trace: Trace = {
      schemaVersion: 1,
      sessionId: 'ctx',
      app: { name: 'shopzero', baseUrl: 'http://127.0.0.1:1' },
      steps: STEPS,
      deps: {},
      failure: SIGNATURE,
    };
    handle = await store.create(trace, SIGNATURE);
    await handle.write('minimal.json', { stepIds: ['s0001', 's0002'], steps: STEPS, from: 2 });
    await handle.write('ranked.json', RANKED);
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('buildContext: passwords are redacted and BUGS.md never appears', async () => {
    const ctx = await buildContext(handle, ROOT);
    const text = stableStringify(ctx);
    expect(text).not.toContain('hunter2-secret');
    expect(text).not.toContain('tok-abc');
    expect(text).toContain('<redacted>');
    expect(text).not.toContain('BUGS.md');
    expect(text).not.toContain('answer key');
    expect(text).not.toContain('outside/secret');
    expect(ctx.suspects[0]).toMatchObject({ file: CHECKOUT, fn: 'checkout' });
    expect(ctx.suspects[0]?.snippet).toContain('billable.reduce((a, b)');
    expect(ctx.signature).toEqual(SIGNATURE);
    expect(ctx.recipe.map((step) => step.id)).toEqual(['s0001', 's0002']);
  });

  it('buildContext: the budget is respected and the top suspect is kept', async () => {
    const full = stableStringify(await buildContext(handle, ROOT));
    const small = await buildContext(handle, ROOT, { budgetChars: 1_800 });
    expect(stableStringify(small).length).toBeLessThanOrEqual(1_800);
    expect(stableStringify(small).length).toBeLessThan(full.length);
    expect(small.suspects[0]).toMatchObject({ file: CHECKOUT, line: REDUCE_LINE });
    expect(small.suspects[0]?.snippet).toContain('billable.reduce((a, b)');
  });

  it('buildContext: the top 3 value predicates are the values at the failure', async () => {
    const predicate = (pointer: string, op: string, importance: number) => ({
      stepRoute: 'PATCH /api/cart/{cartId}/items/{id}',
      pointer,
      op,
      failTrue: 4,
      passTrue: 1,
      failObserved: 4,
      passObserved: 6,
      increase: 0.4,
      importance,
    });
    await handle.write('predicates.json', [
      predicate('/qty', '==0', 0.6),
      predicate('/password', 'nonempty', 0.5), // a secret field: never named
      predicate('/note', 'empty', 0.4),
      predicate('/sku', 'nonempty', 0.3),
      predicate('/size', '>0', 0.2),
    ]);
    const ctx = await buildContext(handle, ROOT);
    expect(ctx.values).toEqual([
      'PATCH /api/cart/{cartId}/items/{id} body /qty == 0: true in 4 of 4 failing runs, 1 of 6 passing runs',
      'PATCH /api/cart/{cartId}/items/{id} body /note is empty: true in 4 of 4 failing runs, 1 of 6 passing runs',
      'PATCH /api/cart/{cartId}/items/{id} body /sku is not empty: true in 4 of 4 failing runs, 1 of 6 passing runs',
    ]);
    expect(ctx.values?.join(' ')).not.toContain('password');
  });

  it('buildContext: no predicates.json, no values field', async () => {
    expect(await buildContext(handle, ROOT)).not.toHaveProperty('values');
  });

  it('buildContext: nothing time-dependent (case id, step times) reaches the prompt', async () => {
    const text = stableStringify(await buildContext(handle, ROOT));
    expect(text).not.toContain(handle.id);
    expect(text).not.toMatch(/"t":/);
  });

  it('buildContext: the same case gives byte-identical JSON twice', async () => {
    const a = stableStringify(await buildContext(handle, ROOT));
    const b = stableStringify(await buildContext(handle, ROOT));
    expect(a).toBe(b);
  });
});
