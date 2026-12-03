import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { httpTarget } from '@pinpoint/replay';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type ShopZeroProcess, startShopZeroProcess } from '../../../e2e/helpers/app-process';
import { coverageProbe } from '../src/index';

const CHECKOUT = 'demo/shopzero/src/checkout.ts';
const REPLAY = { 'content-type': 'application/json', 'x-pinpoint-replay': '1' };

let dir: string;
let app: ShopZeroProcess;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'pinpoint-localize-'));
  app = await startShopZeroProcess({ casesDir: dir });
}, 60_000);
afterAll(async () => {
  await app?.stop();
  await rm(dir, { recursive: true, force: true, maxRetries: 3 });
});

async function send(method: string, path: string, body?: unknown): Promise<Response> {
  return fetch(`${app.url}${path}`, {
    method,
    headers: REPLAY,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

describe('coverageProbe', () => {
  it('round-trips start and take and returns the app lines a replay ran', async () => {
    const probe = coverageProbe(httpTarget(app.url));
    await probe.start();
    const { cartId } = (await (await send('POST', '/api/cart')).json()) as { cartId: string };
    await send('POST', `/api/cart/${cartId}/items`, { productId: 'p1', qty: 2 });
    await send('PATCH', `/api/cart/${cartId}/items/p1`, { qty: 0 });
    expect((await send('POST', '/api/checkout', { cartId })).status).toBe(500);
    const hits = await probe.take();
    expect(Object.keys(hits[CHECKOUT] ?? {}).length).toBeGreaterThan(0);
    expect((await probe.take())[CHECKOUT]).toBeUndefined();
  });

  it('fails with E_TARGET when the app has no coverage routes', async () => {
    const probe = coverageProbe(httpTarget(`${app.url}/nowhere`));
    await expect(probe.start()).rejects.toMatchObject({ code: 'E_TARGET' });
  });
});
