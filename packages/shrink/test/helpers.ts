import { fileURLToPath } from 'node:url';
import { type CaseHandle, type CaseStore, fixedClock } from '@pinpoint/core';
import { pinpointRecorder } from '@pinpoint/recorder';
import { expect } from 'vitest';
import { type RunningApp, startShopZero } from '../../../demo/shopzero/src/app';

const PROJECT_ROOT = fileURLToPath(new URL('../../../', import.meta.url));

/** ShopZero in test mode with a recorder on a fixed clock, so recorded step times repeat exactly. */
export async function startRecorded(cases: CaseStore, fixed = false): Promise<RunningApp> {
  const recorder = pinpointRecorder({
    store: cases,
    projectRoot: PROJECT_ROOT,
    appName: 'shopzero',
    testMode: true,
    clock: fixedClock(0, 10),
  });
  return startShopZero({ testMode: true, fixed, port: 0, recorder });
}

/**
 * 13 requests: 3 product listings, a first cart (p2 ×1, p3 ×2, p2 → 3), then the second cart
 * (p1 ×2, p1 → 0), 2 more listings and the second cart's checkout, which fails.
 */
export async function recordPaddedSession(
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
