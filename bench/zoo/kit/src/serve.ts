// What the zoo apps share: the error type, the error handler, listening on 127.0.0.1 and the
// command line (`--test-mode`, `--record`, `--fixed`, `--port`, `--cases`), as in ShopZero.
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { openCaseStore } from '@pinpoint/core';
import { pinpointRecorder } from '@pinpoint/recorder';
import type { ErrorRequestHandler, Express, RequestHandler } from 'express';

export type AppOptions = {
  testMode: boolean;
  fixed?: boolean;
  recorder?: { before: RequestHandler; after: ErrorRequestHandler };
};

export type RunningApp = { url: string; close(): Promise<void> };

/** An error the API reports to the client as `status` with `{ error: code }`. */
export class HttpError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string) {
    super(code);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
  }
}

export const handleErrors: ErrorRequestHandler = (err, _req, res, next) => {
  if (res.headersSent) {
    next(err);
    return;
  }
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.code });
    return;
  }
  const status = (err as { status?: unknown }).status;
  if (typeof status === 'number' && status >= 400 && status < 500) {
    res.status(status).json({ error: 'BAD_REQUEST' });
    return;
  }
  res.status(500).json({ error: 'INTERNAL' });
};

/** The JSON body as an object ({} for anything else). */
export function bodyOf(body: unknown): Record<string, unknown> {
  return typeof body === 'object' && body !== null && !Array.isArray(body)
    ? (body as Record<string, unknown>)
    : {};
}

/** A required, non-empty string field. */
export function textField(value: unknown, code = 'BAD_REQUEST'): string {
  if (typeof value !== 'string' || value.trim() === '') throw new HttpError(400, code);
  return value;
}

/** Listens on 127.0.0.1 (port 0 picks a free port). */
export async function listen(app: Express, port = 0): Promise<RunningApp> {
  const server = createServer(app);
  await new Promise<void>((done, fail) => {
    server.once('error', fail);
    server.listen(port, '127.0.0.1', () => {
      server.off('error', fail);
      done();
    });
  });
  const { port: actual } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${actual}`,
    close: () =>
      new Promise<void>((done, fail) => {
        server.close((error) => (error ? fail(error) : done()));
        server.closeAllConnections();
      }),
  };
}

const USAGE = 'usage: main.ts [--test-mode] [--fixed] [--record] [--cases <dir>] [--port <n>]';

/** Starts an app from the command line and prints "<title> on <url>". */
export async function runMain(
  name: string,
  title: string,
  create: (opts: AppOptions) => Express,
): Promise<void> {
  let flags: {
    'test-mode': boolean;
    fixed: boolean;
    record: boolean;
    port: string;
    cases?: string | undefined;
  };
  try {
    flags = parseArgs({
      options: {
        'test-mode': { type: 'boolean', default: false },
        fixed: { type: 'boolean', default: false },
        record: { type: 'boolean', default: false },
        port: { type: 'string', default: '3000' },
        cases: { type: 'string' },
      },
    }).values;
  } catch (error) {
    console.error(`${(error as Error).message}\n${USAGE}`);
    process.exit(2);
  }
  const port = Number(flags.port);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    console.error(`--port must be a whole number from 0 to 65535, not "${flags.port}"\n${USAGE}`);
    process.exit(2);
  }
  const root = process.cwd();
  const casesRoot = flags.cases === undefined ? join(root, '.pinpoint') : resolve(flags.cases);
  const recorder = flags.record
    ? pinpointRecorder({
        store: openCaseStore(casesRoot),
        projectRoot: root,
        appName: name,
        testMode: flags['test-mode'],
      })
    : undefined;
  const app = create({
    testMode: flags['test-mode'],
    fixed: flags.fixed,
    ...(recorder === undefined ? {} : { recorder }),
  });
  const running = await listen(app, port);
  const modes = [flags['test-mode'] && 'test mode', flags.fixed && 'fixed'].filter(Boolean);
  console.log(`${title} on ${running.url}${modes.length > 0 ? ` (${modes.join(', ')})` : ''}`);
}
