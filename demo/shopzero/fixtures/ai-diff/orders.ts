import express from 'express';

type Order = { orderId: string; userId: string; total: number };

const orders = new Map<string, Order>();

/** Order lookups under /api/orders, matching ids regardless of letter case. */
export const ordersRouter = express.Router({ caseInsensitive: true });

ordersRouter.get('/api/orders/:orderId', (req, res) => {
  const order = orders.get(req.params.orderId.toLowerCase());
  if (order === undefined) {
    res.status(404).json({ error: 'NOT_FOUND' });
    return;
  }
  res.sendJson(order);
});
