import { fileURLToPath } from 'node:url';
import {
  type CaseStore,
  type Clock,
  type CrashSite,
  crashSites,
  type FailureSignature,
  type HttpStep,
  makeSignature,
  SCHEMA_VERSION,
  type Step,
  systemClock,
  type Trace,
  UiStepSchema,
} from '@pinpoint/core';
import type { ErrorRequestHandler, Request, RequestHandler, Response } from 'express';
import { z } from 'zod';
import { coverageSession } from './coverage';
import { rrwebAssets, secretValues, withoutSecrets } from './rrweb';
import { isUiStep, SessionLog } from './session-log';
import { type RecordedHttp, templatize } from './templatize';

/** The browser recorder script, served at /__pinpoint/recorder.js in test mode. */
const RECORDER_SCRIPT = fileURLToPath(new URL('../browser/recorder.js', import.meta.url));
/** What the browser recorder posts to /__pinpoint/ui-events. */
const UiEventSchema = UiStepSchema.pick({ action: true, target: true, value: true });
/** What the browser recorder posts to /__pinpoint/rrweb-events: a batch of rrweb events. */
const RrwebBatchSchema = z.object({
  events: z.array(z.object({ type: z.number() }).passthrough()),
});
/** Events kept per session; a session past this stops recording visually (steps go on). */
const MAX_RRWEB_EVENTS = 20_000;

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
 * Express middleware that records each session's API requests (and, in test mode, the UI steps the
 * browser recorder posts) and saves a case when one fails. Mount `before` after `express.json()`
 * and ahead of the routes, and `after` ahead of the app's own error handler.
 */
export function pinpointRecorder(opts: RecorderOptions): Recorder {
  const clock = opts.clock ?? systemClock;
  const shouldRecord = opts.shouldRecord ?? ((path: string) => path.startsWith('/api/'));
  const sessions = new SessionLog();
  const failures = new WeakMap<Request, FailureSignature>();
  /** Session id -> rrweb events posted by the browser recorder (test mode only). */
  const rrwebEvents = new Map<string, unknown[]>();
  let lastFailure: FailureSignature | undefined;
  // Signature hash -> crash sites of the latest failure with it. Kept across resets: a replay
  // resets the app first, and the sites are asked for after shrinking, not during a run.
  const crashes = new Map<string, CrashSite[]>();
  // Test mode only: per-run line coverage for localization (starts now; see coverage.ts).
  const coverage = opts.testMode ? coverageSession(opts.projectRoot) : undefined;

  async function saveCase(sessionId: string, req: Request, failure: FailureSignature) {
    const logged = sessions.finished(sessionId);
    const http = logged.filter((step): step is RecordedHttp => !isUiStep(step));
    const templated = templatize(http);
    const httpById = new Map(templated.steps.map((step) => [step.id, step]));
    // UI steps keep their place; HTTP steps are swapped for their templated form.
    const steps: Step[] = logged.map((step) =>
      isUiStep(step) ? step : (httpById.get(step.id) as HttpStep),
    );
    const deps = templated.deps;
    const trace: Trace = {
      schemaVersion: SCHEMA_VERSION,
      sessionId,
      app: { name: opts.appName, baseUrl: `${req.protocol}://${req.get('host') ?? 'localhost'}` },
      steps,
      deps,
      failure,
    };
    const handle = await opts.store.create(trace, failure);
    const events = rrwebEvents.get(sessionId);
    if (events !== undefined && events.length > 0) {
      await handle.write('rrweb.json', { events: withoutSecrets(events, secretValues(steps)) });
    }
  }

  const before: RequestHandler = (req, res, next) => {
    if (opts.testMode && req.method === 'GET' && req.path === '/__pinpoint/last-failure') {
      if (lastFailure === undefined) res.status(204).end();
      else res.json(lastFailure);
      return;
    }
    if (opts.testMode && req.method === 'GET' && req.path === '/__pinpoint/last-crash-site') {
      const hash = typeof req.query.hash === 'string' ? req.query.hash : lastFailure?.hash;
      res.json((hash === undefined ? undefined : crashes.get(hash)) ?? []);
      return;
    }
    if (opts.testMode && req.method === 'POST' && req.path === '/__pinpoint/reset') {
      lastFailure = undefined;
      sessions.clear();
      rrwebEvents.clear();
      next(); // the app resets its own state too
      return;
    }
    if (
      coverage !== undefined &&
      req.method === 'POST' &&
      req.path === '/__pinpoint/coverage/start'
    ) {
      coverage.reset().then(() => res.status(204).end(), next);
      return;
    }
    if (
      coverage !== undefined &&
      req.method === 'POST' &&
      req.path === '/__pinpoint/coverage/take'
    ) {
      coverage.take().then((hits) => res.json(hits), next);
      return;
    }
    if (opts.testMode && req.method === 'GET' && req.path === '/__pinpoint/recorder.js') {
      res.type('text/javascript').sendFile(RECORDER_SCRIPT, (error) => {
        if (error) next(error);
      });
      return;
    }
    if (opts.testMode && req.method === 'GET' && req.path === '/__pinpoint/rrweb.js') {
      // pnpm keeps packages under node_modules/.pnpm, a dot folder sendFile refuses by default.
      res.type('text/javascript').sendFile(rrwebAssets().script, { dotfiles: 'allow' }, (error) => {
        if (error) next(error);
      });
      return;
    }
    if (opts.testMode && req.method === 'POST' && req.path === '/__pinpoint/rrweb-events') {
      if (req.get(REPLAY_HEADER) !== '1') {
        const batch = RrwebBatchSchema.safeParse(req.body);
        if (!batch.success) {
          res.status(400).json({ error: 'BAD_RRWEB_EVENTS' });
          return;
        }
        const sessionId = req.get(SESSION_HEADER) ?? 'default';
        const events = rrwebEvents.get(sessionId) ?? [];
        events.push(...batch.data.events.slice(0, MAX_RRWEB_EVENTS - events.length));
        rrwebEvents.set(sessionId, events);
      }
      res.status(204).end();
      return;
    }
    if (opts.testMode && req.method === 'POST' && req.path === '/__pinpoint/ui-events') {
      // Replays drive the page again; their UI events are not part of any recording.
      if (req.get(REPLAY_HEADER) !== '1') {
        const event = UiEventSchema.safeParse(req.body);
        if (!event.success) {
          res.status(400).json({ error: 'BAD_UI_EVENT' });
          return;
        }
        sessions.addUi(req.get(SESSION_HEADER) ?? 'default', clock.now(), event.data);
      }
      res.status(204).end();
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
      if (err instanceof Error && err.stack !== undefined) {
        crashes.set(failure.hash, crashSites(err.stack, opts.projectRoot));
      }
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
