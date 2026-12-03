import { getProduct } from './catalog';
import { HttpError } from './errors';

export type CartItem = { productId: string; qty: number };
export type Cart = { cartId: string; items: CartItem[] };
export type Order = { orderId: string; cartId: string; total: number; shipping: number };

/** In-memory carts and orders. Ids come from counters (c1, c2, … and o1, o2, …). */
export class Store {
  private readonly carts = new Map<string, Cart>();
  private readonly orders = new Map<string, Order>();
  private cartCount = 0;
  private orderCount = 0;

  createCart(): Cart {
    this.cartCount += 1;
    const cart: Cart = { cartId: `c${this.cartCount}`, items: [] };
    this.carts.set(cart.cartId, cart);
    return cart;
  }

  cart(cartId: string): Cart {
    const cart = this.carts.get(cartId);
    if (!cart) throw new HttpError(404, 'CART_NOT_FOUND');
    return cart;
  }

  addItem(cartId: string, productId: string, qty: number): Cart {
    const cart = this.cart(cartId);
    getProduct(productId);
    const item = cart.items.find((existing) => existing.productId === productId);
    if (item) item.qty += qty;
    else cart.items.push({ productId, qty });
    return cart;
  }

  setQuantity(cartId: string, productId: string, qty: number): Cart {
    const cart = this.cart(cartId);
    const item = cart.items.find((existing) => existing.productId === productId);
    if (!item) throw new HttpError(404, 'ITEM_NOT_FOUND');
    item.qty = qty;
    return cart;
  }

  addOrder(cartId: string, total: number, shipping: number): Order {
    this.orderCount += 1;
    const order: Order = { orderId: `o${this.orderCount}`, cartId, total, shipping };
    this.orders.set(order.orderId, order);
    return order;
  }

  reset(): void {
    this.carts.clear();
    this.orders.clear();
    this.cartCount = 0;
    this.orderCount = 0;
  }
}
