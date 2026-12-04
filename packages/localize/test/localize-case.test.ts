import { readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  type CaseHandle,
  CrashSiteSchema,
  openCaseStore,
  PredicateSchema,
  type RankedLine,
  RankedLineSchema,
  TraceSchema,
} from '@pinpoint/core';
import { httpTarget } from '@pinpoint/replay';
import { shrinkCase } from '@pinpoint/shrink';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type ShopZeroProcess, startShopZeroProcess } from '../../../e2e/helpers/app-process';
import { contextPack, coverageProbe, DIFF_REASON, localizeCase } from '../src/index';

const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const CHECKOUT = 'demo/shopzero/src/checkout.ts';
const REDUCE_LINE =
  readFileSync(join(REPO_ROOT, CHECKOUT), 'utf8')
    .split(/\r?\n/)
    .findIndex((line) => line.includes('billable.reduce((a, b)')) + 1;

let dir: string;
let app: ShopZeroProcess;
let handle: CaseHandle;
let ranked: RankedLine[];

/**
 * 13 requests: 3 product listings, a first cart (p2 x1, p3 x2, p2 -> 3), then the second cart
 * (p1 x2, p1 -> 0), 2 more listings and the second cart's checkout, which fails.
 */
async function recordPaddedSession(): Promise<CaseHandle> {
  const send = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${app.url}${path}`, {
      method,
      headers: { 'content-type': 'application/json', 'x-pinpoint-session': 'padded' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return (await res.json()) as { cartId?: string };
  };
  for (let i = 0; i < 3; i += 1) await send('GET', '/api/products');
  const first = (await send('POST', '/api/cart')).cartId;
  await send('POST', `/api/cart/${first}/items`, { productId: 'p2', qty: 1 });
  await send('POST', `/api/cart/${first}/items`, { productId: 'p3', qty: 2 });
  await send('PATCH', `/api/cart/${first}/items/p2`, { qty: 3 });
  const second = (await send('POST', '/api/cart')).cartId;
  await send('POST', `/api/cart/${second}/items`, { productId: 'p1', qty: 2 });
  await send('PATCH', `/api/cart/${second}/items/p1`, { qty: 0 });
  for (let i = 0; i < 2; i += 1) await send('GET', '/api/products');
  await send('POST', '/api/checkout', { cartId: second });
  const store = openCaseStore(dir);
  const cases = await store.list();
  expect(cases).toHaveLength(1);
  return store.get(cases[0]?.id ?? '');
}

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'pinpoint-localize-case-'));
  app = await startShopZeroProcess({ casesDir: dir });
  handle = await recordPaddedSession();
  const target = httpTarget(app.url);
  await shrinkCase(handle, target, { coverage: coverageProbe(target) });
  ranked = await localizeCase(handle, { root: REPO_ROOT, target });
}, 120_000);
afterAll(async () => {
  await app?.stop();
  await rm(dir, { recursive: true, force: true, maxRetries: 3 });
});

describe('localizeCase', () => {
  it('the faulty function ranks first and its faulty line is in the top 5', async () => {
    expect(REDUCE_LINE).toBeGreaterThan(0);
    expect(ranked[0]).toMatchObject({ file: CHECKOUT, fn: 'checkout' });
    const top5 = ranked.slice(0, 5);
    expect(top5.some((r) => r.file === CHECKOUT && r.line === REDUCE_LINE)).toBe(true);
    expect(ranked[0]?.reasons[0]).toBe('on the crash stack (frame 1: checkout)');
    expect(ranked.some((r) => r.reasons.includes(DIFF_REASON))).toBe(true);
    expect((await handle.meta()).status).toBe('localized');
    expect(await handle.read('ranked.json', RankedLineSchema.array())).toEqual(ranked);
  });

  it('the crash line ranks first: the reduce line, from crash.json', async () => {
    expect(ranked[0]).toMatchObject({ file: CHECKOUT, line: REDUCE_LINE, fn: 'checkout' });
    expect(ranked[0]?.reasons).toContain('crash line (frame 1)');
    const crash = await handle.read('crash.json', CrashSiteSchema.array());
    expect(crash[0]).toEqual({ file: CHECKOUT, line: REDUCE_LINE, fn: 'checkout' });
  });

  it('predicates.json puts body.qty == 0 on the cart item route first', async () => {
    const predicates = await handle.read('predicates.json', PredicateSchema.array());
    expect(predicates[0]).toMatchObject({
      stepRoute: 'PATCH /api/cart/{cartId}/items/{id}',
      pointer: '/qty',
      op: '==0',
    });
    expect(predicates[0]?.increase).toBeGreaterThan(0);
  });

  it('without a target, a second localize keeps the crash line from crash.json', async () => {
    const again = await localizeCase(handle, { root: REPO_ROOT });
    expect(again).toEqual(ranked);
  });

  it('spectrum.json is byte-identical for the same runs', async () => {
    const first = await readFile(join(handle.dir, 'spectrum.json'), 'utf8');
    const firstRanked = await readFile(join(handle.dir, 'ranked.json'), 'utf8');
    await localizeCase(handle, { root: REPO_ROOT });
    expect(await readFile(join(handle.dir, 'spectrum.json'), 'utf8')).toBe(first);
    expect(await readFile(join(handle.dir, 'ranked.json'), 'utf8')).toBe(firstRanked);
  });

  it('contextPack returns the top 5 with their function text', async () => {
    const pack = await contextPack(ranked, REPO_ROOT);
    expect(pack).toHaveLength(5);
    expect(pack[0]).toMatchObject({ file: CHECKOUT, fn: 'checkout' });
    expect(pack[0]?.snippet).toContain('billable.reduce');
    expect(pack[0]?.snippet.startsWith('export function checkout(')).toBe(true);
  });

  it('refuses a case without runs', async () => {
    const empty = await openCaseStore(join(dir, 'empty')).create(
      await handle.read('trace.json', TraceSchema),
    );
    await expect(localizeCase(empty, { root: REPO_ROOT })).rejects.toMatchObject({
      code: 'E_NO_RUNS',
    });
  });
});
