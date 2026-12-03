import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openCaseStore, type Trace } from '@pinpoint/core';
import { pinpointRecorder, type RecordedHttp, templatize } from '@pinpoint/recorder';
import { httpTarget } from '@pinpoint/replay';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type RunningApp, startShopZero } from '../../../demo/shopzero/src/app';
import {
  BUYER_EMAIL,
  BUYER_PASSWORD,
  DEMO_EMAIL,
  DEMO_PASSWORD,
} from '../../../demo/shopzero/src/auth';
import { crossUserCheck, inferSpec, type UserSpec } from '../src/index';

/** A recorded session: create a cart, add an item, check out, read the order. */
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
    body: { productId: 'p1', qty: 1 },
    response: { status: 200, body: { cartId: 'c1', items: [{ productId: 'p1', qty: 1 }] } },
  },
  {
    id: 's0003',
    t: 20,
    method: 'POST',
    path: '/api/checkout',
    body: { cartId: 'c1' },
    response: { status: 200, body: { orderId: 'o1', total: 499, shipping: 499 } },
  },
  {
    id: 's0004',
    t: 30,
    method: 'GET',
    path: '/api/orders/o1',
    response: { status: 200, body: { orderId: 'o1', cartId: 'c1', total: 499, shipping: 499 } },
  },
];

const users: UserSpec[] = [
  {
    name: 'buyer',
    login: {
      path: '/api/login',
      body: { email: BUYER_EMAIL, password: BUYER_PASSWORD },
      token: '/token',
    },
  },
  {
    name: 'demo',
    login: {
      path: '/api/login',
      body: { email: DEMO_EMAIL, password: DEMO_PASSWORD },
      token: '/token',
    },
  },
];

describe('crossUserCheck', { timeout: 30_000 }, () => {
  let buggy: RunningApp;
  let fixed: RunningApp;
  let trace: Trace;
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'cross-user-'));
    const recorder = () =>
      pinpointRecorder({
        store: openCaseStore(dir),
        projectRoot: fileURLToPath(new URL('../../../', import.meta.url)),
        appName: 'shopzero',
        testMode: true,
      });
    buggy = await startShopZero({ testMode: true, port: 0, recorder: recorder() });
    fixed = await startShopZero({ testMode: true, fixed: true, port: 0, recorder: recorder() });
    const { steps, deps } = templatize(recorded);
    trace = {
      schemaVersion: 1,
      sessionId: 'orders',
      app: { name: 'shopzero', baseUrl: '' },
      steps,
      deps,
    };
  });
  afterAll(async () => {
    await Promise.all([buggy.close(), fixed.close()]);
    await rm(dir, { recursive: true, force: true });
  });

  it('on buggy ShopZero it reports GET /api/orders/{orderId}', async () => {
    const spec = inferSpec([trace]);
    const violations = await crossUserCheck(spec, httpTarget(buggy.url), users, { trace });
    expect(violations).toEqual([
      {
        route: 'GET /api/orders/{orderId}',
        path: '/api/orders/o1',
        owner: 'buyer',
        other: 'demo',
        status: 200,
      },
    ]);
  });

  it('on --fixed ShopZero it reports none', async () => {
    const spec = inferSpec([trace]);
    expect(await crossUserCheck(spec, httpTarget(fixed.url), users, { trace })).toEqual([]);
  });

  it('needs two users, and logins that work', async () => {
    const spec = inferSpec([trace]);
    const [first] = users;
    await expect(
      crossUserCheck(spec, httpTarget(buggy.url), first ? [first] : [], { trace }),
    ).rejects.toMatchObject({
      code: 'E_USERS',
    });
    const wrong: UserSpec = {
      name: 'x',
      login: { path: '/api/login', body: { email: DEMO_EMAIL, password: 'nope' }, token: '/token' },
    };
    await expect(
      crossUserCheck(spec, httpTarget(buggy.url), [...users, wrong], { trace }),
    ).rejects.toMatchObject({ code: 'E_LOGIN' });
  });
});
