import { getProduct } from './catalog';
import { HttpError } from './errors';
import { shippingFor } from './shipping';
import type { Store } from './store';

export type Receipt = { orderId: string; total: number; shipping: number };

export function checkout(store: Store, cartId: string, opts: { fixed: boolean }): Receipt {
  const cart = store.cart(cartId);
  if (cart.items.length === 0) throw new HttpError(400, 'EMPTY_CART');

  const billable = cart.items
    .filter((item) => item.qty > 0)
    .map((item) => ({ ...getProduct(item.productId), qty: item.qty }));
  if (opts.fixed && billable.length === 0) throw new HttpError(400, 'EMPTY_CART');

  const heaviest = billable.reduce((a, b) => (b.weight > a.weight ? b : a));
  const itemCount = billable.reduce((count, item) => count + item.qty, 0);
  const total = billable.reduce((sum, item) => sum + item.price * item.qty, 0);
  const shipping = shippingFor(heaviest.weight, itemCount);

  const order = store.addOrder(cart.cartId, total, shipping);
  return { orderId: order.orderId, total, shipping };
}
