import { getProduct } from './catalog';
import { HttpError } from './errors';

export type CartItem = { productId: string; qty: number };
export type Cart = { cartId: string; items: CartItem[] };
export type MailedReset = { email: string; token: string };
export type Order = {
  orderId: string;
  cartId: string;
  total: number;
  shipping: number;
  userId?: string;
};

/** In-memory carts, orders, sessions and mailed password resets. Ids come from counters (c1…, o1…, t1…). */
export class Store {
  private readonly carts = new Map<string, Cart>();
  private readonly orders = new Map<string, Order>();
  private readonly sessions = new Map<string, string>();
  private readonly mailed: MailedReset[] = [];
  private cartCount = 0;
  private orderCount = 0;
  private sessionCount = 0;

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

  order(orderId: string): Order {
    const order = this.orders.get(orderId);
    if (!order) throw new HttpError(404, 'ORDER_NOT_FOUND');
    return order;
  }

  /** Records who placed an order. */
  setOwner(orderId: string, userId: string): void {
    this.order(orderId).userId = userId;
  }

  /** A session token for a signed-in user. */
  createSession(userId: string): string {
    this.sessionCount += 1;
    const token = `t${this.sessionCount}`;
    this.sessions.set(token, userId);
    return token;
  }

  userFor(token: string): string | undefined {
    return this.sessions.get(token);
  }

  /** Keeps a password-reset mail (test mode shows them at GET /__pinpoint/outbox). */
  mailReset(email: string, token: string): void {
    this.mailed.push({ email, token });
  }

  outbox(): readonly MailedReset[] {
    return this.mailed;
  }

  reset(): void {
    this.mailed.length = 0;
    this.carts.clear();
    this.orders.clear();
    this.sessions.clear();
    this.cartCount = 0;
    this.orderCount = 0;
    this.sessionCount = 0;
  }
}
