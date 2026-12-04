// Behaviour that differs between ShopZero's two modes (default and --fixed). These are the only
// tests that pin the default mode's behaviour on such paths; the app's own suite (app.test.ts)
// holds what both modes share, and is what Pinpoint's gate 5 runs against a patch.
import { afterEach, describe, expect, it } from 'vitest';
import { type AppOptions, type RunningApp, startShopZero } from '../src/app';
import { BUYER_EMAIL, BUYER_PASSWORD, DEMO_EMAIL, DEMO_PASSWORD } from '../src/auth';

const jsonInit = (method: string, body?: unknown): RequestInit => ({
  method,
  headers: { 'content-type': 'application/json' },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});

async function send(url: string, method: string, path: string, body?: unknown) {
  const res = await fetch(`${url}${path}`, jsonInit(method, body));
  if (!res.ok) throw new Error(`${method} ${path} answered ${res.status}`);
  return (await res.json()) as Record<string, unknown>;
}

/** Adds 2 × p1, sets its quantity to 0, then checks out; returns the checkout response. */
async function checkoutAfterZeroQuantity(url: string): Promise<Response> {
  const { cartId } = await send(url, 'POST', '/api/cart');
  await send(url, 'POST', `/api/cart/${cartId}/items`, { productId: 'p1', qty: 2 });
  await send(url, 'PATCH', `/api/cart/${cartId}/items/p1`, { qty: 0 });
  return fetch(`${url}/api/checkout`, jsonInit('POST', { cartId }));
}

const running: RunningApp[] = [];
async function start(opts: Partial<AppOptions> = {}): Promise<RunningApp> {
  const started = await startShopZero({ testMode: true, port: 0, ...opts });
  running.push(started);
  return started;
}
afterEach(async () => {
  await Promise.all(running.splice(0).map((started) => started.close()));
});

describe('shopzero modes', () => {
  it('crashes when every item has quantity 0', async () => {
    const res = await checkoutAfterZeroQuantity((await start()).url);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'INTERNAL' });
  });

  it('returns EMPTY_CART when started with fixed: true', async () => {
    const res = await checkoutAfterZeroQuantity((await start({ fixed: true })).url);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'EMPTY_CART' });
  });

  /** The buyer orders; then the demo user asks for that order. Returns that request's status. */
  async function otherUsersOrder(url: string): Promise<number> {
    const login = async (email: string, password: string) =>
      `Bearer ${(await send(url, 'POST', '/api/login', { email, password })).token}`;
    const buyer = await login(BUYER_EMAIL, BUYER_PASSWORD);
    const demo = await login(DEMO_EMAIL, DEMO_PASSWORD);
    const { cartId } = await send(url, 'POST', '/api/cart');
    await send(url, 'POST', `/api/cart/${cartId}/items`, { productId: 'p1', qty: 1 });
    const res = await fetch(`${url}/api/checkout`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: buyer },
      body: JSON.stringify({ cartId }),
    });
    const { orderId } = (await res.json()) as { orderId: string };
    return (await fetch(`${url}/api/orders/${orderId}`, { headers: { authorization: demo } }))
      .status;
  }

  it("answers another user's order", async () => {
    expect(await otherUsersOrder((await start()).url)).toBe(200);
  });

  it("hides another user's order when started with fixed: true", async () => {
    expect(await otherUsersOrder((await start({ fixed: true })).url)).toBe(404);
  });
});

describe('password reset tokens', () => {
  async function resetToken(url: string): Promise<string> {
    await send(url, 'POST', '/api/password-reset', { email: DEMO_EMAIL });
    const outbox = (await (await fetch(`${url}/__pinpoint/outbox`)).json()) as { token: string }[];
    return outbox[0]?.token ?? '';
  }

  it('makes a short base-36 token', async () => {
    expect(await resetToken((await start()).url)).toMatch(/^[0-9a-z]{1,16}$/);
  });

  it('makes a 64-hex-character token when started with fixed: true', async () => {
    expect(await resetToken((await start({ fixed: true })).url)).toMatch(/^[0-9a-f]{64}$/);
  });
});
