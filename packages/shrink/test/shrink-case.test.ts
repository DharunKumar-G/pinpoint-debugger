import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  type CaseHandle,
  type CaseStore,
  fixedClock,
  LineHitsSchema,
  MinimalRecipeSchema,
  openCaseStore,
  RunRecordSchema,
} from '@pinpoint/core';
import { pinpointRecorder } from '@pinpoint/recorder';
import { type CoverageProbe, httpTarget } from '@pinpoint/replay';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type RunningApp, startShopZero } from '../../../demo/shopzero/src/app';
import { shrinkCase } from '../src/index';

const PROJECT_ROOT = fileURLToPath(new URL('../../../', import.meta.url));

let dir: string;
let store: CaseStore;
let app: RunningApp;
const extraApps: RunningApp[] = [];

/** ShopZero in test mode with a recorder on a fixed clock, so recorded step times repeat exactly. */
async function startRecorded(cases: CaseStore, fixed = false): Promise<RunningApp> {
  const recorder = pinpointRecorder({
    store: cases,
    projectRoot: PROJECT_ROOT,
    appName: 'shopzero',
    testMode: true,
    clock: fixedClock(0, 10),
  });
  return startShopZero({ testMode: true, fixed, port: 0, recorder });
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'pinpoint-shrink-'));
  store = openCaseStore(join(dir, 'store'));
  app = await startRecorded(store);
});
afterEach(async () => {
  await Promise.all([app, ...extraApps.splice(0)].map((running) => running.close()));
  await rm(dir, { recursive: true, force: true, maxRetries: 3 });
});

/**
 * 13 requests: 3 product listings, a first cart (p2 ×1, p3 ×2, p2 → 3), then the second cart
 * (p1 ×2, p1 → 0), 2 more listings and the second cart's checkout, which fails.
 */
async function recordPaddedSession(
  running: RunningApp,
  cases: CaseStore,
  session = 'padded',
): Promise<CaseHandle> {
  const send = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${running.url}${path}`, {
      method,
      headers: { 'content-type': 'application/json', 'x-pinpoint-session': session },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: res.status, json: await res.json() };
  };
  for (let i = 0; i < 3; i += 1) await send('GET', '/api/products');
  const first = (await send('POST', '/api/cart')).json.cartId;
  await send('POST', `/api/cart/${first}/items`, { productId: 'p2', qty: 1 });
  await send('POST', `/api/cart/${first}/items`, { productId: 'p3', qty: 2 });
  await send('PATCH', `/api/cart/${first}/items/p2`, { qty: 3 });
  const second = (await send('POST', '/api/cart')).json.cartId;
  await send('POST', `/api/cart/${second}/items`, { productId: 'p1', qty: 2 });
  await send('PATCH', `/api/cart/${second}/items/p1`, { qty: 0 });
  for (let i = 0; i < 2; i += 1) await send('GET', '/api/products');
  expect((await send('POST', '/api/checkout', { cartId: second })).status).toBe(500);

  const recorded = (await cases.list()).find((meta) => meta.sessionId === session);
  if (recorded === undefined) throw new Error(`no case recorded for ${session}`);
  return cases.get(recorded.id);
}

describe('shrinkCase', () => {
  it('shrinks the padded session to the four bug steps', async () => {
    const handle = await recordPaddedSession(app, store);
    const result = await shrinkCase(handle, httpTarget(app.url));
    const lines = result.recipe.steps.map((s) =>
      s.kind === 'http' ? `${s.method} ${s.path}` : s.id,
    );
    expect(lines).toEqual([
      'POST /api/cart',
      'POST /api/cart/{{cartId_2}}/items',
      'PATCH /api/cart/{{cartId_2}}/items/p1',
      'POST /api/checkout',
    ]);
    expect(result.recipe.from).toBe(13);
    expect(result.replays).toBeLessThan(result.requested);
    expect((await handle.meta()).status).toBe('shrunk');
    expect(await handle.read('minimal.json', MinimalRecipeSchema)).toEqual(result.recipe);
    const firstRun = result.runs[0];
    expect(await handle.read(`runs/${firstRun?.id}.json`, RunRecordSchema)).toEqual(firstRun);
  });

  it('is deterministic', async () => {
    const first = await recordPaddedSession(app, store, 'padded-a');
    await fetch(`${app.url}/__pinpoint/reset`, { method: 'POST' });
    const second = await recordPaddedSession(app, store, 'padded-b');
    await shrinkCase(first, httpTarget(app.url));
    await shrinkCase(second, httpTarget(app.url));
    expect(await readFile(join(first.dir, 'minimal.json'))).toEqual(
      await readFile(join(second.dir, 'minimal.json')),
    );
  });

  it('returns a partial recipe when the budget runs out', async () => {
    const handle = await recordPaddedSession(app, store);
    const result = await shrinkCase(handle, httpTarget(app.url), {
      budgetMs: 1,
      clock: fixedClock(0, 10),
    });
    expect(result.recipe.partial).toBe(true);
    expect(result.recipe.steps).toHaveLength(13);
  });

  it('refuses a case that no longer fails', async () => {
    const handle = await recordPaddedSession(app, store);
    const fixedApp = await startRecorded(openCaseStore(join(dir, 'fixed-store')), true);
    extraApps.push(fixedApp);
    await expect(shrinkCase(handle, httpTarget(fixedApp.url))).rejects.toMatchObject({
      code: 'E_NOT_REPRODUCED',
    });
  });

  it('writes per-run coverage when given a probe', async () => {
    const handle = await recordPaddedSession(app, store);
    let takes = 0;
    const coverage: CoverageProbe = {
      start: async () => undefined,
      take: async () => {
        takes += 1;
        return { 'demo/shopzero/src/checkout.ts': { '17': takes } };
      },
    };
    const result = await shrinkCase(handle, httpTarget(app.url), { coverage });
    const replayed = result.runs.filter((run) => !run.reason?.startsWith('deps:'));
    const skipped = result.runs.filter((run) => run.reason?.startsWith('deps:'));
    expect(replayed.length).toBeGreaterThan(0);
    expect(skipped.length).toBeGreaterThan(0);
    for (const run of replayed) {
      expect(run.coverageFile).toBe(`runs/${run.id}.coverage.json`);
      const hits = await handle.read(run.coverageFile ?? '', LineHitsSchema);
      expect(Object.keys(hits)).toEqual(['demo/shopzero/src/checkout.ts']);
      expect(await handle.read(`runs/${run.id}.json`, RunRecordSchema)).toEqual(run);
    }
    expect(skipped.every((run) => run.coverageFile === undefined)).toBe(true);
    expect(takes).toBe(replayed.length);
  });
});
