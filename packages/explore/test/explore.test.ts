import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type CaseStore, openCaseStore, type Trace } from '@pinpoint/core';
import { pinpointRecorder, type RecordedHttp, templatize } from '@pinpoint/recorder';
import { httpTarget, makeTester } from '@pinpoint/replay';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type RunningApp, startShopZero } from '../../../demo/shopzero/src/app';
import {
  type ExploreFailure,
  importFailures,
  inferSpec,
  parseSchemathesisNdjson,
} from '../src/index';

const ROOT = new URL('../../../', import.meta.url);
const FIXTURE = new URL('./fixtures/schemathesis/run.ndjson', import.meta.url);

const recorded: RecordedHttp[] = [
  {
    id: 's0001',
    t: 0,
    method: 'POST',
    path: '/api/cart',
    response: { status: 201, body: { cartId: 'c1' } },
  },
  {
    id: 's0002',
    t: 10,
    method: 'POST',
    path: '/api/cart/c1/items',
    body: { productId: 'p1', qty: 2 },
    response: { status: 200, body: { cartId: 'c1', items: [{ productId: 'p1', qty: 2 }] } },
  },
  {
    id: 's0003',
    t: 20,
    method: 'POST',
    path: '/api/checkout',
    body: { cartId: 'c1' },
    response: { status: 200, body: { orderId: 'o1', total: 998, shipping: 499 } },
  },
];

function trace(): Trace {
  const { steps, deps } = templatize(recorded);
  return { schemaVersion: 1, sessionId: 't', app: { name: 'shopzero', baseUrl: 'x' }, steps, deps };
}

describe('inferSpec', () => {
  it('templated paths, body schemas, response codes and links from producer to consumers', () => {
    const spec = inferSpec([trace()]);
    expect(Object.keys(spec.paths).sort()).toEqual([
      '/api/cart',
      '/api/cart/{cartId}/items',
      '/api/checkout',
    ]);
    const addItem = spec.paths['/api/cart/{cartId}/items']?.post;
    expect(addItem?.parameters).toEqual([
      { name: 'cartId', in: 'path', required: true, schema: { type: 'string' } },
    ]);
    expect(addItem?.requestBody?.content['application/json'].schema).toEqual({
      type: 'object',
      properties: { productId: { type: 'string' }, qty: { type: 'integer' } },
      required: ['productId', 'qty'],
    });
    const created = spec.paths['/api/cart']?.post?.responses['201'];
    expect(created?.links).toEqual({
      'post_api_cart_cartId_items-cartId': {
        operationId: 'post_api_cart_cartId_items',
        parameters: { cartId: '$response.body#/cartId' },
      },
      'post_api_checkout-cartId': {
        operationId: 'post_api_checkout',
        requestBody: { cartId: '$response.body#/cartId' },
      },
    });
    expect(inferSpec([trace()])).toEqual(spec); // deterministic
  });
});

describe('parseSchemathesisNdjson', () => {
  it('turns failing scenarios into request chains; bodies that are not JSON are marked', () => {
    const failures = parseSchemathesisNdjson(readFileSync(FIXTURE, 'utf8'));
    expect(failures.length).toBeGreaterThan(0);
    for (const failure of failures) {
      expect(failure.check).toBe('not_a_server_error');
      expect(failure.requests.at(-1)?.status).toBeGreaterThanOrEqual(500);
      for (const request of failure.requests) expect(request.path.startsWith('/api/')).toBe(true);
    }
    const stateful = failures.find((f) => f.phase === 'stateful');
    expect(stateful?.requests[0]).toMatchObject({ method: 'POST', path: '/api/cart', status: 201 });
    expect(failures.some((f) => f.requests.some((r) => r.rawBody))).toBe(true);
    const keys = failures.map((f) => JSON.stringify(f.requests));
    expect(new Set(keys).size).toBe(keys.length); // deduplicated
  });
});

describe('importFailures', { timeout: 60_000 }, () => {
  let dir: string;
  let store: CaseStore;
  let app: RunningApp;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'explore-'));
    store = openCaseStore(dir);
    const recorder = pinpointRecorder({
      store: openCaseStore(join(dir, 'recorder')),
      projectRoot: new URL(ROOT).pathname.replace(/^\/([A-Za-z]:)/, '$1'),
      appName: 'shopzero',
      testMode: true,
    });
    app = await startShopZero({ testMode: true, port: 0, recorder });
  });
  afterAll(async () => {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('import creates a case whose replay is FAIL; others are skipped with a reason', async () => {
    const quantityZero: ExploreFailure = {
      phase: 'stateful',
      operation: 'POST /api/checkout',
      check: 'not_a_server_error',
      requests: [
        { method: 'POST', path: '/api/cart', status: 201 },
        {
          method: 'POST',
          path: '/api/cart/c1/items',
          body: { productId: 'p1', qty: 1 },
          status: 200,
        },
        { method: 'PATCH', path: '/api/cart/c1/items/p1', body: { qty: 0 }, status: 200 },
        { method: 'POST', path: '/api/checkout', body: { cartId: 'c1' }, status: 500 },
      ],
    };
    const fine: ExploreFailure = {
      ...quantityZero,
      requests: [{ method: 'GET', path: '/api/products', status: 500 }],
    };
    const raw: ExploreFailure = {
      ...quantityZero,
      requests: [{ method: 'POST', path: '/api/checkout', rawBody: true, status: 500 }],
    };
    const result = await importFailures(store, [quantityZero, fine, raw], httpTarget(app.url));
    expect(result.created).toHaveLength(1);
    expect(result.skipped.map((s) => s.reason)).toEqual([
      'did not reproduce',
      'a request body is not JSON',
    ]);
    const handle = await store.get(result.created[0] ?? '');
    const meta = await handle.meta();
    expect(meta.signature).toMatchObject({ type: 'TypeError', route: 'POST /api/checkout' });
    const t = await handle.read('trace.json', (await import('@pinpoint/core')).TraceSchema);
    expect(t.steps.find((s) => s.kind === 'http' && s.method === 'PATCH')).toMatchObject({
      path: '/api/cart/{{cartId}}/items/p1',
    });
    const tester = makeTester(t, httpTarget(app.url));
    expect(await tester.test(t.steps.map((s) => s.id))).toBe('FAIL');
  });
});
