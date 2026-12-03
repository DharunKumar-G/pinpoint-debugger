import {
  type CaseStore,
  type Clock,
  type FailureSignature,
  type HttpStep,
  makeSignature,
  SCHEMA_VERSION,
  systemClock,
  type Trace,
} from '@pinpoint/core';
import type { ErrorRequestHandler, Request, RequestHandler, Response } from 'express';
import { SessionLog } from './session-log';
import { templatize } from './templatize';

export type RecorderOptions = {
  store: CaseStore;
  projectRoot: string;
  appName: string;
  testMode: boolean;
  clock?: Clock;
  /** Which request paths to record; by default those starting with /api/. */
  shouldRecord?: (path: string) => boolean;
};

export type Recorder = {
  before: RequestHandler;
  after: ErrorRequestHandler;
  lastFailure(): FailureSignature | undefined;
};

const SESSION_HEADER = 'x-pinpoint-session';
const REPLAY_HEADER = 'x-pinpoint-replay';
const METHODS = new Set<string>(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Express middleware that records each session's API requests and saves a case when one fails.
 * Mount `before` after `express.json()` and ahead of the routes, and `after` ahead of the app's own
 * error handler.
 */
export function pinpointRecorder(opts: RecorderOptions): Recorder {
  const clock = opts.clock ?? systemClock;
  const shouldRecord = opts.shouldRecord ?? ((path: string) => path.startsWith('/api/'));
  const sessions = new SessionLog();
  const failures = new WeakMap<Request, FailureSignature>();
  let lastFailure: FailureSignature | undefined;

  async function saveCase(sessionId: string, req: Request, failure: FailureSignature) {
    const { steps, deps } = templatize(sessions.finished(sessionId));
    const trace: Trace = {
      schemaVersion: SCHEMA_VERSION,
      sessionId,
      app: { name: opts.appName, baseUrl: `${req.protocol}://${req.get('host') ?? 'localhost'}` },
      steps,
      deps,
      failure,
    };
    await opts.store.create(trace, failure);
  }

  const before: RequestHandler = (req, res, next) => {
    if (opts.testMode && req.method === 'GET' && req.path === '/__pinpoint/last-failure') {
      if (lastFailure === undefined) res.status(204).end();
      else res.json(lastFailure);
      return;
    }
    if (opts.testMode && req.method === 'POST' && req.path === '/__pinpoint/reset') {
      lastFailure = undefined;
      sessions.clear();
      next(); // the app resets its own state too
      return;
    }
    if (req.get(REPLAY_HEADER) === '1' || !isHttpMethod(req.method) || !shouldRecord(req.path)) {
      next();
      return;
    }

    const sessionId = req.get(SESSION_HEADER) ?? 'default';
    const step = sessions.open(sessionId, clock.now(), {
      method: req.method,
      path: req.originalUrl,
      ...(hasBody(req) ? { body: snapshot(req.body) } : {}),
    });

    let responseBody: unknown;
    const json = res.json.bind(res);
    res.json = (body?: unknown) => {
      responseBody = snapshot(body);
      return json(body);
    };

    const end = res.end.bind(res) as (...args: unknown[]) => Response;
    res.end = ((...args: unknown[]) => {
      if (step.response !== undefined) return end(...args);
      step.response = {
        status: res.statusCode,
        ...(responseBody === undefined ? {} : { body: responseBody }),
      };
      const failure = failures.get(req);
      if (failure === undefined) return end(...args);
      // Save the case before the client sees the failure, so it exists once they do.
      saveCase(sessionId, req, failure).then(
        () => end(...args),
        (error: unknown) => {
          console.error(`pinpoint: could not save the case for session ${sessionId}:`, error);
          end(...args);
        },
      );
      return res;
    }) as unknown as Response['end'];

    next();
  };

  const after: ErrorRequestHandler = (err, req, _res, next) => {
    if (!isClientError(err)) {
      const failure = makeSignature(
        {
          kind: 'exception',
          type: err instanceof Error ? err.name : typeof err,
          message: err instanceof Error ? err.message : String(err),
          stack: err instanceof Error ? err.stack : undefined,
          route: `${req.method} ${req.baseUrl}${req.route?.path ?? req.path}`,
          status: 500,
        },
        opts.projectRoot,
      );
      failures.set(req, failure);
      lastFailure = failure;
    }
    next(err);
  };

  return { before, after, lastFailure: () => lastFailure };
}

function isHttpMethod(method: string): method is HttpStep['method'] {
  return METHODS.has(method);
}

function hasBody(req: Request): boolean {
  if (req.body === undefined) return false;
  return req.get('transfer-encoding') !== undefined || Number(req.get('content-length') ?? 0) > 0;
}

/** A JSON copy, so later changes to the live object don't rewrite the recording. */
function snapshot(value: unknown): unknown {
  const text = JSON.stringify(value);
  return text === undefined ? undefined : JSON.parse(text);
}

/** Errors that carry a 4xx status (http-errors, body-parser, the app's own) are answers, not crashes. */
function isClientError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const { status, statusCode } = err as { status?: unknown; statusCode?: unknown };
  const code = status ?? statusCode;
  return typeof code === 'number' && code >= 400 && code < 500;
}
