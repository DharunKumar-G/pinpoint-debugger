import { describe, expect, it } from 'vitest';
import { type RecordedHttp, templatize } from '../src/index';

const recorded: RecordedHttp[] = [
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
    t: 40,
    method: 'PATCH',
    path: '/api/cart/c2/items/p1',
    body: { qty: 0 },
    response: { status: 200, body: { cartId: 'c2', items: [] } },
  },
  {
    id: 's0006',
    t: 50,
    method: 'POST',
    path: '/api/checkout',
    body: { cartId: 'c2' },
    response: { status: 500, body: { error: 'INTERNAL' } },
  },
];

describe('templatize', () => {
  it('two carts get two variables', () => {
    const { steps, deps } = templatize(recorded);
    expect(steps[1]?.binds).toEqual({ cartId: '/cartId' });
    expect(steps[2]?.path).toBe('/api/cart/{{cartId}}/items');
    expect(steps[3]?.binds).toEqual({ cartId_2: '/cartId' });
    expect(steps[4]?.path).toBe('/api/cart/{{cartId_2}}/items/p1');
    expect(steps[5]?.body).toEqual({ cartId: '{{cartId_2}}' });
    expect(deps).toEqual({ s0003: ['s0002'], s0005: ['s0004'], s0006: ['s0004'] });
  });

  it('does not bind from GET responses or rebind echoed ids', () => {
    const { steps } = templatize(recorded);
    expect(steps[0]?.binds).toBeUndefined();
    expect(steps[2]?.binds).toBeUndefined();
    expect(steps[2]?.body).toEqual({ productId: 'p1', qty: 2 });
  });

  it('replaces bound numbers only at id-like keys', () => {
    const { steps, deps } = templatize([
      {
        id: 's0001',
        t: 0,
        method: 'POST',
        path: '/api/orders',
        response: { status: 201, body: { orderId: 7 } },
      },
      {
        id: 's0002',
        t: 5,
        method: 'POST',
        path: '/api/refunds',
        body: { orderId: 7, qty: 7, note: 'order 7' },
        response: { status: 200 },
      },
    ]);
    expect(steps[0]?.binds).toEqual({ orderId: '/orderId' });
    expect(steps[1]?.body).toEqual({ orderId: '{{orderId}}', qty: 7, note: 'order 7' });
    expect(steps[1]?.uses).toEqual(['orderId']);
    expect(deps).toEqual({ s0002: ['s0001'] });
  });
});
