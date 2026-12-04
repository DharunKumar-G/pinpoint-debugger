import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stableStringify } from '@pinpoint/core';
import { caseApi } from './api';

export type DashboardOptions = {
  /** The case store folder (`.pinpoint/`). */
  root: string;
  /** Default 4317; 0 picks a free port. */
  port?: number;
  /** The project whose source lines are quoted (default: the parent of `root`). */
  projectRoot?: string;
};

export type Dashboard = {
  url: string;
  /** The address the server listens on: always 127.0.0.1. */
  address: string;
  close(): Promise<void>;
};

const HOST = '127.0.0.1';
const PUBLIC_DIR = fileURLToPath(new URL('../public/', import.meta.url));
const TYPES: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
};

/** Static files by URL path: the page itself and rrweb's player bundle and stylesheet. */
function staticFiles(): Map<string, { file: string; type: string }> {
  const rrwebDist = dirname(createRequire(import.meta.url).resolve('rrweb'));
  return new Map([
    ['/', { file: join(PUBLIC_DIR, 'index.html'), type: TYPES.html ?? '' }],
    ['/app.js', { file: join(PUBLIC_DIR, 'app.js'), type: TYPES.js ?? '' }],
    ['/style.css', { file: join(PUBLIC_DIR, 'style.css'), type: TYPES.css ?? '' }],
    ['/vendor/rrweb.js', { file: join(rrwebDist, 'rrweb.umd.min.cjs'), type: TYPES.js ?? '' }],
    ['/vendor/rrweb.css', { file: join(rrwebDist, 'style.css'), type: TYPES.css ?? '' }],
  ]);
}

const CASE_ROUTE = /^\/api\/cases\/([^/]+)(\/rrweb)?$/;

/**
 * Serves the case browser on 127.0.0.1 only: a fixed set of static files and a read-only JSON
 * API. Nothing else on disk is reachable, whatever the path says.
 */
export async function startDashboard(opts: DashboardOptions): Promise<Dashboard> {
  const api = caseApi(opts.root, opts.projectRoot);
  const files = staticFiles();

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      send(res, 405, 'application/json', '{"error":"READ_ONLY"}\n');
      return;
    }
    const path = new URL(req.url ?? '/', 'http://localhost').pathname;
    const asset = files.get(path);
    if (asset !== undefined) {
      send(res, 200, asset.type, await readFile(asset.file));
      return;
    }
    if (path === '/api/cases') return json(res, await api.list());
    if (path === '/api/checks') return json(res, await api.checks());
    const match = CASE_ROUTE.exec(path);
    if (match !== null) {
      let id: string;
      try {
        id = decodeURIComponent(match[1] ?? '');
      } catch {
        return json(res, { status: 404, body: { error: 'NOT_FOUND' } });
      }
      return json(res, match[2] ? await api.rrweb(id) : await api.detail(id));
    }
    send(res, 404, 'application/json', '{"error":"NOT_FOUND"}\n');
  }

  const server = createServer((req, res) => {
    handle(req, res).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      if (!res.headersSent)
        send(res, 500, 'application/json', `${JSON.stringify({ error: message })}\n`);
      else res.end();
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port ?? 4317, HOST, () => resolve());
  });
  const address = server.address() as AddressInfo;
  return {
    url: `http://${HOST}:${address.port}`,
    address: address.address,
    close: () =>
      new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeAllConnections();
      }),
  };
}

function json(res: ServerResponse, answer: { status: number; body: unknown }): void {
  send(res, answer.status, 'application/json; charset=utf-8', stableStringify(answer.body));
}

function send(res: ServerResponse, status: number, type: string, body: string | Buffer): void {
  res.writeHead(status, {
    'content-type': type,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end(body);
}
