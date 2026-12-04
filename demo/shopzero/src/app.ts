import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import express, {
  type ErrorRequestHandler,
  type Express,
  type Request,
  type RequestHandler,
} from 'express';
import { resetToken } from './account';
import { login, userByEmail } from './auth';
import { listProducts } from './catalog';
import { checkout } from './checkout';
import { HttpError } from './errors';
import { Store } from './store';

export type AppOptions = {
  testMode: boolean;
  fixed?: boolean;
  recorder?: { before: RequestHandler; after: ErrorRequestHandler };
};

export type RunningApp = { url: string; close(): Promise<void> };

const PUBLIC_DIR = fileURLToPath(new URL('../public', import.meta.url));
const MAX_SLOW_MS = 60_000;
const RECORDER_TAG = '<script type="module" src="/__pinpoint/recorder.js"></script>';

/** index.html with the Pinpoint browser recorder loaded ahead of the page's own scripts. */
async function pageWithRecorder(): Promise<string> {
  const html = await readFile(join(PUBLIC_DIR, 'index.html'), 'utf8');
  const at = html.indexOf('<script');
  const insertAt = at === -1 ? html.lastIndexOf('</body>') : at;
  return `${html.slice(0, insertAt)}${RECORDER_TAG}\n    ${html.slice(insertAt)}`;
}

/** Calls to /api/flaky since the process started. POST /__pinpoint/reset does not clear it. */
let flakyCalls = 0;

export function createApp(opts: AppOptions): Express {
  const store = new Store();
  const fixed = opts.fixed ?? false;
  const app = express();

  app.use(express.json());
  if (opts.recorder) app.use(opts.recorder.before);

  if (opts.testMode) {
    app.post('/__pinpoint/reset', (_req, res) => {
      store.reset();
      res.status(204).end();
    });
    app.get('/__pinpoint/outbox', (_req, res) => {
      res.json(store.outbox());
    });
    app.get('/api/slow', async (req, res) => {
      const ms = Number(req.query.ms ?? 0);
      if (!Number.isInteger(ms) || ms < 0 || ms > MAX_SLOW_MS) {
        throw new HttpError(400, 'BAD_DELAY');
      }
      await sleep(ms);
      res.json({ waitedMs: ms });
    });
    app.get('/api/flaky', (_req, res) => {
      flakyCalls += 1;
      if (flakyCalls % 2 === 1) throw new Error('flaky');
      res.json({ ok: true });
    });
  }

  app.get('/api/products', (_req, res) => {
    res.json(listProducts());
  });
  app.post('/api/cart', (_req, res) => {
    res.status(201).json({ cartId: store.createCart().cartId });
  });
  app.post('/api/cart/:cartId/items', (req, res) => {
    const body = bodyOf(req.body);
    const productId = stringField(body.productId);
    res.json(store.addItem(req.params.cartId, productId, quantity(body.qty, 1)));
  });
  app.patch('/api/cart/:cartId/items/:productId', (req, res) => {
    const qty = quantity(bodyOf(req.body).qty, 0);
    res.json(store.setQuantity(req.params.cartId, req.params.productId, qty));
  });
  app.post('/api/checkout', (req, res) => {
    const cartId = stringField(bodyOf(req.body).cartId);
    const receipt = checkout(store, cartId, { fixed });
    const userId = signedInUser(store, req);
    if (userId !== undefined) store.setOwner(receipt.orderId, userId);
    res.json(receipt);
  });
  app.get('/api/orders/:orderId', (req, res) => {
    const userId = signedInUser(store, req);
    if (userId === undefined) throw new HttpError(401, 'SIGN_IN_REQUIRED');
    const order = store.order(req.params.orderId);
    if (fixed && order.userId !== userId) throw new HttpError(404, 'ORDER_NOT_FOUND');
    res.json(order);
  });
  app.post('/api/login', (req, res) => {
    const body = bodyOf(req.body);
    const { userId } = login(body.email, body.password, { fixed });
    res.json({ userId, token: store.createSession(userId) });
  });

  app.post('/api/password-reset', (req, res) => {
    const email = stringField(bodyOf(req.body).email);
    const user = userByEmail(email);
    if (user !== undefined) store.mailReset(email, resetToken({ fixed }));
    res.status(202).json({ sent: true }); // the same answer either way, so emails do not leak
  });

  if (opts.testMode && opts.recorder) {
    app.get(['/', '/index.html'], async (_req, res) => {
      res.type('html').send(await pageWithRecorder());
    });
  }
  app.use(express.static(PUBLIC_DIR));
  if (opts.recorder) app.use(opts.recorder.after);
  app.use(handleErrors);
  return app;
}

/** Starts ShopZero on 127.0.0.1 (port 0 picks a free port). */
export async function startShopZero(opts: AppOptions & { port?: number }): Promise<RunningApp> {
  const { port = 0, ...appOptions } = opts;
  const server = createServer(createApp(appOptions));
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  const { port: actualPort } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${actualPort}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeAllConnections(); // don't wait for keep-alive sockets or a pending /api/slow
      }),
  };
}

const handleErrors: ErrorRequestHandler = (err, _req, res, next) => {
  if (res.headersSent) {
    next(err);
    return;
  }
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.code });
    return;
  }
  res.status(500).json({ error: 'INTERNAL' });
};

/** The user behind an `Authorization: Bearer <token>` header, if the token is valid. */
function signedInUser(store: Store, req: Request): string | undefined {
  const match = /^Bearer (\S+)$/.exec(req.get('authorization') ?? '');
  return match?.[1] === undefined ? undefined : store.userFor(match[1]);
}

function bodyOf(body: unknown): Record<string, unknown> {
  return typeof body === 'object' && body !== null && !Array.isArray(body)
    ? (body as Record<string, unknown>)
    : {};
}

function stringField(value: unknown): string {
  if (typeof value !== 'string' || value === '') throw new HttpError(400, 'BAD_REQUEST');
  return value;
}

function quantity(value: unknown, min: number): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min) {
    throw new HttpError(400, 'BAD_QUANTITY');
  }
  return value;
}
