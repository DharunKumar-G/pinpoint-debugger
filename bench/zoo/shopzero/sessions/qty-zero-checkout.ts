import type { Session } from '../../../src/session-kit';
import { between, pick, sessionLength } from '../../../src/session-kit';

const PRODUCTS = ['p1', 'p2', 'p3'];

/** Shopping: carts, product listings, adds and quantity changes; then one cart's items all go to 0. */
const session: Session = async (c, rng) => {
  const length = sessionLength(rng);
  const carts = new Map<string, Set<string>>();
  while (c.requests < length) {
    const roll = rng.next();
    const withItems = [...carts].filter(([, items]) => items.size > 0);
    if (carts.size === 0 || roll < 0.15) {
      const { cartId } = await c.ok<{ cartId: string }>('POST', '/api/cart');
      carts.set(cartId, new Set());
    } else if (roll < 0.35) {
      await c.ok('GET', '/api/products');
    } else if (roll < 0.75 || withItems.length === 0) {
      const cartId = pick(rng, [...carts.keys()]);
      const productId = pick(rng, PRODUCTS);
      await c.ok('POST', `/api/cart/${cartId}/items`, { productId, qty: between(rng, 1, 3) });
      carts.get(cartId)?.add(productId);
    } else {
      const [cartId, items] = pick(rng, withItems);
      await c.ok('PATCH', `/api/cart/${cartId}/items/${pick(rng, [...items])}`, {
        qty: between(rng, 1, 3),
      });
    }
  }
  const cartId = pick(rng, [...carts.keys()]);
  await c.ok('POST', `/api/cart/${cartId}/items`, { productId: 'p1', qty: 1 });
  carts.get(cartId)?.add('p1');
  for (const productId of carts.get(cartId) ?? []) {
    await c.ok('PATCH', `/api/cart/${cartId}/items/${productId}`, { qty: 0 });
  }
  await c.crash('POST', '/api/checkout', { cartId });
};
export default session;
