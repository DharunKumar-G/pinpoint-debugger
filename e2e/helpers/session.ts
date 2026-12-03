import { setTimeout as sleep } from 'node:timers/promises';
import type { Rng } from '@pinpoint/core';
import type { Page } from 'playwright';

const PRODUCTS = ['p1', 'p2', 'p3'] as const;

function pick<T>(rng: Rng, items: readonly T[]): T {
  const item = items[Math.floor(rng.next() * items.length)];
  if (item === undefined) throw new Error('pick from an empty list');
  return item;
}

const between = (rng: Rng, low: number, high: number) =>
  low + Math.floor(rng.next() * (high - low + 1));

/**
 * At least `length` random but valid requests (product listings, new carts, adds of quantity 1-3
 * to existing carts, quantity changes to 1-3 for items that exist), then, in one cart: add p1, set
 * every item of that cart to 0 and check it out, which fails. Returns the number of requests.
 */
export async function scriptedHttpSession(
  baseUrl: string,
  sessionId: string,
  rng: Rng,
  length: number,
): Promise<number> {
  let requests = 0;
  /** cartId -> productId -> quantity, as the server holds it */
  const carts = new Map<string, Map<string, number>>();

  async function send(method: string, path: string, body?: unknown) {
    requests += 1;
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: { 'content-type': 'application/json', 'x-pinpoint-session': sessionId },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const json = await res.json().catch(() => undefined);
    return { status: res.status, json };
  }
  async function ok(method: string, path: string, body?: unknown) {
    const res = await send(method, path, body);
    if (res.status >= 300) throw new Error(`${method} ${path} answered ${res.status}`);
    return res.json;
  }
  async function newCart(): Promise<string> {
    const { cartId } = await ok('POST', '/api/cart');
    carts.set(cartId, new Map());
    return cartId;
  }
  async function add(cartId: string, productId: string, qty: number) {
    await ok('POST', `/api/cart/${cartId}/items`, { productId, qty });
    const items = carts.get(cartId) ?? new Map();
    items.set(productId, (items.get(productId) ?? 0) + qty);
  }

  while (requests < length) {
    const roll = rng.next();
    const withItems = [...carts].filter(([, items]) => items.size > 0);
    if (carts.size === 0 || roll < 0.15) {
      await newCart();
    } else if (roll < 0.35) {
      await ok('GET', '/api/products');
    } else if (roll < 0.75 || withItems.length === 0) {
      await add(pick(rng, [...carts.keys()]), pick(rng, PRODUCTS), between(rng, 1, 3));
    } else {
      const [cartId, items] = pick(rng, withItems);
      const productId = pick(rng, [...items.keys()]);
      const qty = between(rng, 1, 3);
      await ok('PATCH', `/api/cart/${cartId}/items/${productId}`, { qty });
      items.set(productId, qty);
    }
  }

  const bug = pick(rng, [...carts.keys()]);
  await add(bug, 'p1', between(rng, 1, 3));
  for (const productId of carts.get(bug)?.keys() ?? []) {
    await ok('PATCH', `/api/cart/${bug}/items/${productId}`, { qty: 0 });
  }
  const checkout = await send('POST', '/api/checkout', { cartId: bug });
  if (checkout.status !== 500) throw new Error(`the final checkout answered ${checkout.status}`);
  return requests;
}

/**
 * The same idea through the page (session "e2e-ui", page created with a baseURL): one goto, then
 * product clicks, quantity changes to 1-3 and the odd successful checkout (which starts a new
 * cart) until `length` actions are near, then a checkout to empty the cart, and in that fresh cart:
 * add p1, set it to 0 and check out, which fails. Every action waits for the page's requests to
 * finish, like a user would. Returns the number of actions.
 */
export async function scriptedUiSession(page: Page, rng: Rng, length: number): Promise<number> {
  let actions = 0;
  let inFlight = 0;
  const done = () => {
    inFlight = Math.max(0, inFlight - 1);
  };
  page.on('request', () => {
    inFlight += 1;
  });
  page.on('requestfinished', done);
  page.on('requestfailed', done);
  async function act(action: () => Promise<unknown>) {
    await action();
    actions += 1;
    for (let quiet = 0; quiet < 5; ) {
      await sleep(10);
      quiet = inFlight === 0 ? quiet + 1 : 0;
    }
  }
  const fill = (productId: string, qty: number) =>
    act(async () => {
      const input = page.getByTestId(`qty-${productId}`);
      await input.fill(String(qty));
      await input.dispatchEvent('change');
    });
  const checkoutButton = page.getByTestId('checkout-button');

  /** productId -> quantity in the page's current cart */
  const cart = new Map<string, number>();
  await act(() => page.goto('/?pinpointSession=e2e-ui'));
  while (actions < length - 4) {
    const roll = rng.next();
    if (cart.size > 0 && roll < 0.12) {
      await act(() => checkoutButton.click()); // every quantity is at least 1, so this succeeds
      cart.clear();
    } else if (cart.size === 0 || roll < 0.55) {
      const productId = pick(rng, PRODUCTS);
      await act(() => page.getByTestId(`add-${productId}`).click());
      cart.set(productId, (cart.get(productId) ?? 0) + 1);
    } else {
      const productId = pick(rng, [...cart.keys()]);
      // A different value each time: the recorder records a repeated identical fill only once.
      const qty = pick(
        rng,
        [1, 2, 3].filter((value) => value !== cart.get(productId)),
      );
      await fill(productId, qty);
      cart.set(productId, qty);
    }
  }
  if (cart.size > 0) await act(() => checkoutButton.click());
  await act(() => page.getByTestId('add-p1').click());
  await fill('p1', 0);
  await act(() => checkoutButton.click());
  await page.getByTestId('status').filter({ hasText: 'Checkout failed' }).waitFor();
  return actions;
}
