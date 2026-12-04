import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type AppOptions, type RunningApp, startShopZero } from '../src/app';
import { BUYER_EMAIL, BUYER_PASSWORD, DEMO_EMAIL, DEMO_PASSWORD } from '../src/auth';

type Json = Record<string, unknown>;

const jsonInit = (method: string, body?: unknown): RequestInit => ({
  method,
  headers: { 'content-type': 'application/json' },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});

async function send(method: string, url: string, path: string, body?: unknown): Promise<Json> {
  const res = await fetch(`${url}${path}`, jsonInit(method, body));
  if (!res.ok) throw new Error(`${method} ${path} answered ${res.status}`);
  return (await res.json()) as Json;
}
const post = (url: string, path: string, body?: unknown) => send('POST', url, path, body);

const running: RunningApp[] = [];
async function start(opts: Partial<AppOptions> = {}): Promise<RunningApp> {
  const started = await startShopZero({ testMode: true, port: 0, ...opts });
  running.push(started);
  return started;
}

let app: RunningApp;
beforeEach(async () => {
  app = await start();
});
afterEach(async () => {
  await Promise.all(running.splice(0).map((started) => started.close()));
});

describe('shopzero', () => {
  it('checks out a normal cart', async () => {
    const { cartId } = await post(app.url, '/api/cart');
    await post(app.url, `/api/cart/${cartId}/items`, { productId: 'p1', qty: 2 });
    const res = await fetch(`${app.url}/api/checkout`, jsonInit('POST', { cartId }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ orderId: 'o1', total: 998 });
  });

  it('rejects a cart with no items in both modes', async () => {
    const fixed = await start({ fixed: true });
    for (const target of [app, fixed]) {
      const { cartId } = await post(target.url, '/api/cart');
      const res = await fetch(`${target.url}/api/checkout`, jsonInit('POST', { cartId }));
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: 'EMPTY_CART' });
    }
  });

  it('rejects a quantity change for an item that is not in the cart', async () => {
    const { cartId } = await post(app.url, '/api/cart');
    const res = await fetch(
      `${app.url}/api/cart/${cartId}/items/p1`,
      jsonInit('PATCH', { qty: 0 }),
    );
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'ITEM_NOT_FOUND' });
  });

  it('reset restarts the id counters', async () => {
    const buyOne = async () => {
      const { cartId } = await post(app.url, '/api/cart');
      await post(app.url, `/api/cart/${cartId}/items`, { productId: 'p2', qty: 1 });
      return { cartId, ...(await post(app.url, '/api/checkout', { cartId })) };
    };
    expect(await buyOne()).toMatchObject({ cartId: 'c1', orderId: 'o1' });
    await fetch(`${app.url}/__pinpoint/reset`, { method: 'POST' });
    expect(await buyOne()).toMatchObject({ cartId: 'c1', orderId: 'o1' });
  });

  it('has no test routes outside test mode', async () => {
    const other = await start({ testMode: false });
    expect((await fetch(`${other.url}/__pinpoint/reset`, { method: 'POST' })).status).toBe(404);
    expect((await fetch(`${other.url}/api/slow?ms=1`)).status).toBe(404);
    expect((await fetch(`${other.url}/api/flaky`)).status).toBe(404);
  });

  it('serves the catalog', async () => {
    const res = await fetch(`${app.url}/api/products`);
    expect(await res.json()).toEqual([
      { id: 'p1', name: 'Mug', price: 499, weight: 350 },
      { id: 'p2', name: 'Notebook', price: 299, weight: 200 },
      { id: 'p3', name: 'Lamp', price: 1999, weight: 1200 },
    ]);
  });

  it('answers /api/slow after the wait', async () => {
    expect((await fetch(`${app.url}/api/slow?ms=5`)).status).toBe(200);
  });

  it('alternates on /api/flaky, and reset does not restart it', async () => {
    const flaky = async () => (await fetch(`${app.url}/api/flaky`)).status;
    // The call counter is shared across apps, so first line up on a failing (odd) call.
    if ((await flaky()) !== 500) expect(await flaky()).toBe(500);
    await fetch(`${app.url}/__pinpoint/reset`, { method: 'POST' });
    expect(await flaky()).toBe(200);
    expect(await flaky()).toBe(500);
  });

  it('logs in the demo user', async () => {
    const res = await fetch(
      `${app.url}/api/login`,
      jsonInit('POST', { email: DEMO_EMAIL, password: DEMO_PASSWORD }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ userId: 'u1', token: 't1' });
  });

  it('rejects a wrong password and a malformed email', async () => {
    const wrong = await fetch(
      `${app.url}/api/login`,
      jsonInit('POST', { email: DEMO_EMAIL, password: 'not-it' }),
    );
    expect(wrong.status).toBe(401);
    expect(await wrong.json()).toEqual({ error: 'BAD_CREDENTIALS' });
    const malformed = await fetch(
      `${app.url}/api/login`,
      jsonInit('POST', { email: 'not-an-email', password: DEMO_PASSWORD }),
    );
    expect(malformed.status).toBe(400);
    expect(await malformed.json()).toEqual({ error: 'BAD_EMAIL' });
    const missing = await fetch(`${app.url}/api/login`, jsonInit('POST', {}));
    expect(missing.status).toBe(400);
  });

  it('answers a short non-matching email quickly in both modes', async () => {
    // Never send long inputs here: the app runs in this process.
    const fixedApp = await start({ fixed: true });
    for (const target of [app, fixedApp]) {
      const res = await fetch(
        `${target.url}/api/login`,
        jsonInit('POST', { email: 'aaaaaaaaaa!', password: 'x' }),
      );
      expect(res.status).toBe(400);
      const ok = await fetch(
        `${target.url}/api/login`,
        jsonInit('POST', { email: DEMO_EMAIL, password: DEMO_PASSWORD }),
      );
      expect(ok.status).toBe(200);
    }
  });

  it('a signed-in user reads their own order; nobody reads one without signing in', async () => {
    const token = (
      await post(app.url, '/api/login', { email: BUYER_EMAIL, password: BUYER_PASSWORD })
    ).token as string;
    const auth = { authorization: `Bearer ${token}` };
    const { cartId } = await post(app.url, '/api/cart');
    await post(app.url, `/api/cart/${cartId}/items`, { productId: 'p2', qty: 1 });
    const res = await fetch(`${app.url}/api/checkout`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...auth },
      body: JSON.stringify({ cartId }),
    });
    const { orderId } = (await res.json()) as { orderId: string };
    const mine = await fetch(`${app.url}/api/orders/${orderId}`, { headers: auth });
    expect(mine.status).toBe(200);
    expect(await mine.json()).toMatchObject({ orderId, total: 299, userId: 'u2' });
    expect((await fetch(`${app.url}/api/orders/${orderId}`)).status).toBe(401);
    expect((await fetch(`${app.url}/api/orders/o99`, { headers: auth })).status).toBe(404);
  });
  it('sends a password reset without answering the token, and keeps it in the test outbox', async () => {
    const res = await fetch(
      `${app.url}/api/password-reset`,
      jsonInit('POST', { email: DEMO_EMAIL }),
    );
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ sent: true });
    const unknown = await fetch(
      `${app.url}/api/password-reset`,
      jsonInit('POST', { email: 'nobody@shopzero.test' }),
    );
    expect(unknown.status).toBe(202);
    const outbox = (await (await fetch(`${app.url}/__pinpoint/outbox`)).json()) as Json[];
    expect(outbox).toHaveLength(1);
    expect(outbox[0]?.email).toBe(DEMO_EMAIL);
    expect(typeof outbox[0]?.token).toBe('string');
    expect(String(outbox[0]?.token).length).toBeGreaterThan(0);
    const missing = await fetch(`${app.url}/api/password-reset`, jsonInit('POST', {}));
    expect(missing.status).toBe(400);
    await fetch(`${app.url}/__pinpoint/reset`, { method: 'POST' });
    expect(await (await fetch(`${app.url}/__pinpoint/outbox`)).json()).toEqual([]);
  });

  it('has no outbox outside test mode', async () => {
    const live = await start({ testMode: false });
    expect((await fetch(`${live.url}/__pinpoint/outbox`)).status).toBe(404);
  });
});
