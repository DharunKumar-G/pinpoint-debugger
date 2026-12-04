import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  type CaseStore,
  type HttpStep,
  openCaseStore,
  type Step,
  type Trace,
  TraceSchema,
} from '@pinpoint/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type RunningApp, startShopZero } from '../../../demo/shopzero/src/app';
import { pinpointRecorder } from '../src/index';

const PROJECT_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const SESSION = { 'x-pinpoint-session': 'sess-1' };
const REPLAY = { 'x-pinpoint-replay': '1' };
const RECIPE_PATHS = [
  '/api/cart',
  '/api/cart/{{cartId}}/items',
  '/api/cart/{{cartId}}/items/p1',
  '/api/checkout',
];

let dir: string;
let store: CaseStore;
let app: RunningApp;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'pinpoint-recorder-'));
  store = openCaseStore(dir);
  const recorder = pinpointRecorder({
    store,
    projectRoot: PROJECT_ROOT,
    appName: 'shopzero',
    testMode: true,
  });
  app = await startShopZero({ testMode: true, port: 0, recorder });
});
afterEach(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true, maxRetries: 3 });
});

async function call(
  method: string,
  path: string,
  init: { body?: unknown; headers?: Record<string, string> } = {},
): Promise<{ status: number; text: string }> {
  const res = await fetch(`${app.url}${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...init.headers },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
  return { status: res.status, text: await res.text() };
}

/** The four quantity-0 requests; returns the checkout status. */
async function quantityZeroSession(headers: Record<string, string>): Promise<number> {
  const { cartId } = JSON.parse((await call('POST', '/api/cart', { headers })).text);
  await call('POST', `/api/cart/${cartId}/items`, { headers, body: { productId: 'p1', qty: 2 } });
  await call('PATCH', `/api/cart/${cartId}/items/p1`, { headers, body: { qty: 0 } });
  return (await call('POST', '/api/checkout', { headers, body: { cartId } })).status;
}

async function onlyTrace(): Promise<Trace> {
  const cases = await store.list();
  expect(cases).toHaveLength(1);
  return (await store.get(cases[0]?.id ?? '')).read('trace.json', TraceSchema);
}

function http(step: Step | undefined): HttpStep {
  if (step?.kind !== 'http') throw new Error(`expected an http step, got ${step?.kind}`);
  return step;
}

describe('pinpointRecorder', () => {
  it('records a failing session as a case', async () => {
    expect(await quantityZeroSession(SESSION)).toBe(500);
    const trace = await onlyTrace();
    expect(trace.sessionId).toBe('sess-1');
    expect(trace.steps).toHaveLength(4);
    expect(trace.failure?.route).toBe('POST /api/checkout');
    expect(trace.failure?.type).toBe('TypeError');
    expect(trace.failure?.frames[0]).toBe('demo/shopzero/src/checkout.ts:checkout');
    expect(http(trace.steps[3]).body).toEqual({ cartId: '{{cartId}}' });
    expect(trace.steps.map((step) => http(step).path)).toEqual(RECIPE_PATHS);
    expect(trace.deps).toEqual({ s0002: ['s0001'], s0003: ['s0001'], s0004: ['s0001'] });
    expect((await store.list())[0]?.signature?.hash).toBe(trace.failure?.hash);
  });

  it('replays do not create cases', async () => {
    expect(await quantityZeroSession(REPLAY)).toBe(500);
    expect(await store.list()).toHaveLength(0);
    const replayed = await call('GET', '/__pinpoint/last-failure');
    expect(replayed.status).toBe(200);
    // A recorded run of the same requests fails with the same signature.
    await quantityZeroSession({});
    expect(JSON.parse(replayed.text).hash).toBe((await onlyTrace()).failure?.hash);
  });

  it('reset clears the last failure', async () => {
    await quantityZeroSession(REPLAY);
    expect((await call('GET', '/__pinpoint/last-failure')).status).toBe(200);
    expect((await call('POST', '/__pinpoint/reset')).status).toBe(204);
    expect((await call('GET', '/__pinpoint/last-failure')).status).toBe(204);
  });

  it('serves the crash sites of a failure by signature hash, kept across resets', async () => {
    await quantityZeroSession(REPLAY);
    const failure = JSON.parse((await call('GET', '/__pinpoint/last-failure')).text);
    await call('POST', '/__pinpoint/reset');
    const res = await call('GET', `/__pinpoint/last-crash-site?hash=${failure.hash}`);
    expect(res.status).toBe(200);
    const sites = JSON.parse(res.text);
    expect(sites[0]).toEqual({ file: 'demo/shopzero/src/checkout.ts', line: 17, fn: 'checkout' });
    expect(sites.every((site: { file: string }) => site.file.startsWith('demo/'))).toBe(true);
    expect(JSON.parse((await call('GET', '/__pinpoint/last-crash-site?hash=nope')).text)).toEqual(
      [],
    );
  });

  it('reset clears the session logs', async () => {
    await call('POST', '/api/cart', { headers: SESSION });
    await call('POST', '/__pinpoint/reset');
    await quantityZeroSession(SESSION);
    expect((await onlyTrace()).steps).toHaveLength(4);
  });

  it('static files are not recorded', async () => {
    expect((await call('GET', '/', { headers: SESSION })).status).toBe(200);
    await quantityZeroSession(SESSION);
    expect((await onlyTrace()).steps.map((step) => http(step).path)).toEqual(RECIPE_PATHS);
  });

  it('client errors (4xx) are not failures', async () => {
    const res = await call('PATCH', '/api/cart/c99/items/p1', {
      headers: SESSION,
      body: { qty: 0 },
    });
    expect(res.status).toBe(404);
    expect((await call('GET', '/__pinpoint/last-failure')).status).toBe(204);
    expect(await store.list()).toHaveLength(0);
  });
});
