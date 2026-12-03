import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LineHitsSchema, openCaseStore } from '@pinpoint/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type RunningApp, startShopZero } from '../../../demo/shopzero/src/app';
import { type ShopZeroProcess, startShopZeroProcess } from '../../../e2e/helpers/app-process';
import { pinpointRecorder } from '../src/index';

const PROJECT_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const CHECKOUT = 'demo/shopzero/src/checkout.ts';
const REPLAY = { 'x-pinpoint-replay': '1' };
/** The 1-based line of checkout.ts that reduces the billable items without an initial value. */
const REDUCE_LINE =
  readFileSync(join(PROJECT_ROOT, CHECKOUT), 'utf8')
    .split(/\r?\n/)
    .findIndex((line) => line.includes('billable.reduce((a, b)')) + 1;

let dir: string;
let app: ShopZeroProcess;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'pinpoint-coverage-'));
  app = await startShopZeroProcess({ casesDir: dir });
}, 60_000);
afterAll(async () => {
  await app?.stop();
  await rm(dir, { recursive: true, force: true, maxRetries: 3 });
});

async function call(
  base: string,
  method: string,
  path: string,
  init: { body?: unknown; headers?: Record<string, string> } = {},
): Promise<{ status: number; text: string }> {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...init.headers },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
  return { status: res.status, text: await res.text() };
}

async function post(path: string): Promise<unknown> {
  const res = await call(app.url, 'POST', path);
  expect(res.status).toBeLessThan(300);
  return res.text === '' ? undefined : JSON.parse(res.text);
}

/** The four quantity-0 requests; returns the checkout status. */
async function quantityZeroSession(base: string, headers: Record<string, string>): Promise<number> {
  const { cartId } = JSON.parse((await call(base, 'POST', '/api/cart', { headers })).text);
  const body = { productId: 'p1', qty: 2 };
  await call(base, 'POST', `/api/cart/${cartId}/items`, { headers, body });
  await call(base, 'PATCH', `/api/cart/${cartId}/items/p1`, { headers, body: { qty: 0 } });
  return (await call(base, 'POST', '/api/checkout', { headers, body: { cartId } })).status;
}

describe('coverage routes', () => {
  it("coverage: only the app's files, never Pinpoint's packages or node_modules", async () => {
    expect(REDUCE_LINE).toBeGreaterThan(0);
    await post('/__pinpoint/coverage/start');
    expect(await quantityZeroSession(app.url, REPLAY)).toBe(500);
    const hits = LineHitsSchema.parse(await post('/__pinpoint/coverage/take'));
    expect(hits[CHECKOUT]?.[String(REDUCE_LINE)]).toBeGreaterThan(0);
    const foreign = Object.keys(hits).filter(
      (file) => file.startsWith('packages/') || file.includes('node_modules'),
    );
    expect(foreign).toEqual([]);
  });

  it('coverage: maps to TypeScript lines with code only', async () => {
    await post('/__pinpoint/coverage/start');
    await quantityZeroSession(app.url, REPLAY);
    const lines = Object.keys(
      LineHitsSchema.parse(await post('/__pinpoint/coverage/take'))[CHECKOUT] ?? {},
    );
    const source = readFileSync(join(PROJECT_ROOT, CHECKOUT), 'utf8').split(/\r?\n/);
    const blank = lines.filter((line) => (source[Number(line) - 1] ?? '').trim() === '');
    expect(lines.length).toBeGreaterThan(5);
    expect(blank).toEqual([]);
  });

  it('coverage: lines after an early throw do not count as run', async () => {
    // An empty cart throws EMPTY_CART before the billable items are built.
    const source = readFileSync(join(PROJECT_ROOT, CHECKOUT), 'utf8').split(/\r?\n/);
    const lineOf = (text: string) => source.findIndex((line) => line.includes(text)) + 1;
    await post('/__pinpoint/coverage/start');
    const { cartId } = JSON.parse(
      (await call(app.url, 'POST', '/api/cart', { headers: REPLAY })).text,
    );
    const checkout = await call(app.url, 'POST', '/api/checkout', {
      headers: REPLAY,
      body: { cartId },
    });
    expect(checkout.status).toBe(400);
    const lines = LineHitsSchema.parse(await post('/__pinpoint/coverage/take'))[CHECKOUT] ?? {};
    expect(lines[String(lineOf('cart.items.length === 0'))]).toBe(1);
    expect(lines[String(lineOf('const billable'))]).toBeUndefined();
    expect(lines[String(REDUCE_LINE)]).toBeUndefined();
  });

  it('coverage: take resets the counters', async () => {
    await post('/__pinpoint/coverage/start');
    await quantityZeroSession(app.url, REPLAY);
    await post('/__pinpoint/coverage/take');
    const second = LineHitsSchema.parse(await post('/__pinpoint/coverage/take'));
    expect(second[CHECKOUT]).toBeUndefined();
  });

  it('coverage: start drops hits from before it', async () => {
    await quantityZeroSession(app.url, REPLAY);
    await post('/__pinpoint/coverage/start');
    const hits = LineHitsSchema.parse(await post('/__pinpoint/coverage/take'));
    expect(hits[CHECKOUT]).toBeUndefined();
  });
});

describe('coverage in process', () => {
  let local: RunningApp | undefined;
  afterAll(async () => {
    await local?.close();
  });

  it('has no coverage routes outside test mode', async () => {
    const store = openCaseStore(join(dir, 'other'));
    const recorder = pinpointRecorder({
      store,
      projectRoot: PROJECT_ROOT,
      appName: 'shopzero',
      testMode: false,
    });
    local = await startShopZero({ testMode: false, port: 0, recorder });
    expect((await call(local.url, 'POST', '/__pinpoint/coverage/start')).status).toBe(404);
    expect((await call(local.url, 'POST', '/__pinpoint/coverage/take')).status).toBe(404);
  });

  it('skips scripts it cannot map to their source instead of guessing lines', async () => {
    // Under Vitest the app's modules run as transformed code without a source map.
    await local?.close();
    const store = openCaseStore(join(dir, 'in-process'));
    const recorder = pinpointRecorder({
      store,
      projectRoot: PROJECT_ROOT,
      appName: 'shopzero',
      testMode: true,
    });
    local = await startShopZero({ testMode: true, port: 0, recorder });
    await call(local.url, 'POST', '/__pinpoint/coverage/start');
    expect(await quantityZeroSession(local.url, REPLAY)).toBe(500);
    const taken = await call(local.url, 'POST', '/__pinpoint/coverage/take');
    expect(taken.status).toBe(200);
    expect(LineHitsSchema.parse(JSON.parse(taken.text))[CHECKOUT]).toBeUndefined();
  });
});
