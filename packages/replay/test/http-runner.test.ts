import { createServer, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { HttpStep, Trace } from '@pinpoint/core';
import { type RecordedHttp, templatize } from '@pinpoint/recorder';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { judge, makeTester, runSteps, type Target } from '../src/index';
import { fixtureTrace, startShopZeroTarget, withRealFailure } from './helpers';

// The Task 4 fixture plus s0005, which adds p1 to the second cart (see the plan's note).
const twoCarts: RecordedHttp[] = [
  {
    id: 's0001',
    t: 0,
    method: 'GET',
    path: '/api/products',
    response: { status: 200, body: [{ id: 'p1' }] },
  },
  {
    id: 's0002',
    t: 10,
    method: 'POST',
    path: '/api/cart',
    response: { status: 201, body: { cartId: 'c1' } },
  },
  {
    id: 's0003',
    t: 20,
    method: 'POST',
    path: '/api/cart/c1/items',
    body: { productId: 'p1', qty: 2 },
    response: { status: 200, body: { cartId: 'c1', items: [] } },
  },
  {
    id: 's0004',
    t: 30,
    method: 'POST',
    path: '/api/cart',
    response: { status: 201, body: { cartId: 'c2' } },
  },
  {
    id: 's0005',
    t: 35,
    method: 'POST',
    path: '/api/cart/c2/items',
    body: { productId: 'p1', qty: 1 },
    response: { status: 200, body: { cartId: 'c2', items: [] } },
  },
  {
    id: 's0006',
    t: 40,
    method: 'PATCH',
    path: '/api/cart/c2/items/p1',
    body: { qty: 0 },
    response: { status: 200, body: { cartId: 'c2', items: [] } },
  },
  {
    id: 's0007',
    t: 50,
    method: 'POST',
    path: '/api/checkout',
    body: { cartId: 'c2' },
    response: { status: 500, body: { error: 'INTERNAL' } },
  },
];

let target: Target;
let stop: () => Promise<void>;
let signature: NonNullable<Trace['failure']>;

beforeAll(async () => {
  ({ target, stop } = await startShopZeroTarget());
  const trace = await withRealFailure(fixtureTrace, target);
  if (trace.failure === undefined) throw new Error('no failure');
  signature = trace.failure;
});
afterAll(async () => {
  await stop();
});

describe('runSteps', () => {
  it('runSteps: the second cart binds even when the first is removed', async () => {
    const recorded: Trace = {
      schemaVersion: 1,
      sessionId: 'two-carts',
      app: { name: 'shopzero', baseUrl: target.baseUrl },
      ...templatize(twoCarts),
    };
    const twoCartTester = makeTester(await withRealFailure(recorded, target), target);
    expect(await twoCartTester.test(['s0004', 's0005', 's0006', 's0007'])).toBe('FAIL');
  });

  it('runSteps: a slow step times out and is UNRESOLVED', async () => {
    const slow: HttpStep = {
      id: 's0001',
      kind: 'http',
      t: 0,
      method: 'GET',
      path: '/api/slow?ms=2000',
    };
    const outcome = await runSteps([slow], target, { timeoutMs: 200 });
    expect(outcome.timedOut).toBe(true);
    expect(judge(outcome, signature)).toBe('UNRESOLVED');
    expect(judge(outcome, { ...signature, kind: 'timeout' })).toBe('FAIL');
  });

  it('sends x-pinpoint-replay and keeps the JSON type of a whole-value placeholder', async () => {
    const seen: { path: string; headers: IncomingHttpHeaders; body: string }[] = [];
    const echo = createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => {
        body += chunk;
      });
      req.on('end', () => {
        seen.push({ path: req.url ?? '', headers: req.headers, body });
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify(req.url === '/orders' ? { orderId: 7 } : {}));
      });
    });
    await new Promise<void>((resolve) => echo.listen(0, '127.0.0.1', resolve));
    const baseUrl = `http://127.0.0.1:${(echo.address() as AddressInfo).port}`;
    const fake: Target = { baseUrl, reset: async () => {}, lastFailure: async () => undefined };
    try {
      const outcome = await runSteps(
        [
          {
            id: 's0001',
            kind: 'http',
            t: 0,
            method: 'POST',
            path: '/orders',
            binds: { orderId: '/orderId' },
          },
          {
            id: 's0002',
            kind: 'http',
            t: 1,
            method: 'POST',
            path: '/orders/{{orderId}}/refund',
            body: { orderId: '{{orderId}}', note: 'order {{orderId}}' },
            uses: ['orderId'],
          },
        ],
        fake,
        { timeoutMs: 2000 },
      );
      expect(outcome).toMatchObject({ completed: true, statuses: { s0001: 200, s0002: 200 } });
      expect(seen.map((request) => request.headers['x-pinpoint-replay'])).toEqual(['1', '1']);
      expect(seen[1]?.path).toBe('/orders/7/refund');
      expect(JSON.parse(seen[1]?.body ?? '')).toEqual({ orderId: 7, note: 'order 7' });
      expect(outcome.responses).toBeUndefined();

      seen.length = 0;
      const withExtras = await runSteps(
        [{ id: 's0001', kind: 'http', t: 0, method: 'POST', path: '/orders' }],
        fake,
        { timeoutMs: 2000, headers: { authorization: 'Bearer t1' }, keepResponses: true },
      );
      expect(seen[0]?.headers.authorization).toBe('Bearer t1');
      expect(seen[0]?.headers['x-pinpoint-replay']).toBe('1');
      expect(withExtras.responses).toEqual({ s0001: { status: 200, body: { orderId: 7 } } });
      expect(withExtras.failure).toBeUndefined();
    } finally {
      echo.closeAllConnections();
      await new Promise((resolve) => echo.close(resolve));
    }
  });

  it('a 5xx answer with no recorded exception is an http5xx failure on the templated route', async () => {
    const app = createServer((req, res) => {
      res.statusCode = req.url?.startsWith('/carts/') ? 503 : 201;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ cartId: 'c9' }));
    });
    await new Promise<void>((resolve) => app.listen(0, '127.0.0.1', resolve));
    const baseUrl = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
    const fake: Target = { baseUrl, reset: async () => {}, lastFailure: async () => undefined };
    const steps: HttpStep[] = [
      {
        id: 's0001',
        kind: 'http',
        t: 0,
        method: 'POST',
        path: '/carts',
        binds: { cartId: '/cartId' },
      },
      {
        id: 's0002',
        kind: 'http',
        t: 1,
        method: 'POST',
        path: '/carts/{{cartId}}/pay',
        uses: ['cartId'],
      },
    ];
    try {
      const first = await runSteps(steps, fake, { timeoutMs: 2000 });
      expect(first.failure).toMatchObject({
        kind: 'http5xx',
        message: 'HTTP <n>', // signature messages normalise numbers; status keeps 503
        frames: [],
        route: 'POST /carts/{cartId}/pay',
        status: 503,
      });
      const second = await runSteps(steps, fake, { timeoutMs: 2000 });
      expect(judge(second, first.failure as NonNullable<typeof first.failure>)).toBe('FAIL');
    } finally {
      app.closeAllConnections();
      await new Promise((resolve) => app.close(resolve));
    }
  });
});
