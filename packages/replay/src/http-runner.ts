import {
  type Clock,
  type FailureSignature,
  type HttpStep,
  makeSignature,
  systemClock,
} from '@pinpoint/core';
import type { Target } from './target';

export type RunOptions = {
  timeoutMs: number;
  clock?: Clock;
  /** Extra request headers for every step (e.g. another user's authorization). */
  headers?: Record<string, string>;
  /** Keep each step's response status and JSON body in `RunOutcome.responses`. */
  keepResponses?: boolean;
};

export type RunOutcome = {
  completed: boolean;
  unboundVar?: string;
  timedOut?: boolean;
  /** UI runs: the target of a step whose element never appeared ("testid=qty-p1"). */
  missingLocator?: string;
  failure?: FailureSignature;
  statuses: Record<string, number>;
  /** With `keepResponses`: step id -> status and JSON body (undefined when not JSON). */
  responses?: Record<string, { status: number; body: unknown }>;
  durationMs: number;
};

const REPLAY_HEADERS = { 'x-pinpoint-replay': '1' };
const PLACEHOLDER = /\{\{([A-Za-z0-9_]+)\}\}/g;
const WHOLE_PLACEHOLDER = /^\{\{([A-Za-z0-9_]+)\}\}$/;

/**
 * Replays `steps` in order against `target`, binding `{{var}}` values from earlier responses.
 * Stops before a step whose variable is unbound, and after a request that takes over `timeoutMs`
 * (without asking a possibly hung app anything else). Reads the target's last failure at the end.
 */
export async function runSteps(
  steps: readonly HttpStep[],
  target: Target,
  opts: RunOptions,
): Promise<RunOutcome> {
  const clock = opts.clock ?? systemClock;
  const started = clock.now();
  const elapsed = () => clock.now() - started;
  const vars = new Map<string, unknown>();
  const statuses: Record<string, number> = {};
  const responses: Record<string, { status: number; body: unknown }> | undefined =
    opts.keepResponses ? {} : undefined;
  const baseHeaders = { ...opts.headers, ...REPLAY_HEADERS };
  const kept = () => (responses === undefined ? {} : { responses });

  for (const step of steps) {
    const unboundVar = variablesOf(step).find((name) => !vars.has(name));
    if (unboundVar !== undefined) {
      return { completed: false, unboundVar, statuses, ...kept(), durationMs: elapsed() };
    }

    let status: number;
    let text: string;
    try {
      const res = await fetch(`${target.baseUrl}${fillPath(step.path, vars)}`, {
        method: step.method,
        headers:
          step.body === undefined
            ? baseHeaders
            : { ...baseHeaders, 'content-type': 'application/json' },
        ...(step.body === undefined ? {} : { body: JSON.stringify(fillValue(step.body, vars)) }),
        signal: AbortSignal.timeout(opts.timeoutMs),
      });
      status = res.status;
      text = await res.text();
    } catch (error) {
      if (isTimeout(error)) {
        return { completed: false, timedOut: true, statuses, ...kept(), durationMs: elapsed() };
      }
      throw error;
    }

    statuses[step.id] = status;
    const body = parseJson(text);
    if (responses !== undefined) responses[step.id] = { status, body };
    for (const [name, pointer] of Object.entries(step.binds ?? {})) {
      const value = resolvePointer(body, pointer);
      if (value !== undefined) vars.set(name, value);
    }
  }

  const failure = (await target.lastFailure()) ?? serverError(steps, statuses);
  return {
    completed: true,
    statuses,
    ...kept(),
    durationMs: elapsed(),
    ...(failure === undefined ? {} : { failure }),
  };
}

/**
 * A 5xx answer the app recorded no exception for (say, from middleware that runs before the
 * recorder) is still a failure: kind http5xx on the first such step's templated route.
 */
function serverError(
  steps: readonly HttpStep[],
  statuses: Record<string, number>,
): FailureSignature | undefined {
  const step = steps.find((s) => (statuses[s.id] ?? 0) >= 500);
  if (step === undefined) return undefined;
  const status = statuses[step.id] ?? 500;
  const path = step.path.split('?')[0]?.replace(PLACEHOLDER, '{$1}') ?? step.path;
  return makeSignature(
    { kind: 'http5xx', message: `HTTP ${status}`, route: `${step.method} ${path}`, status },
    '',
  );
}

/** Variables a step needs: its `uses`, plus any placeholder written into its path or body. */
function variablesOf(step: HttpStep): string[] {
  const names = new Set(step.uses ?? []);
  const scan = (value: unknown): void => {
    if (typeof value === 'string') {
      for (const match of value.matchAll(PLACEHOLDER)) names.add(match[1] ?? '');
    } else if (Array.isArray(value)) {
      value.forEach(scan);
    } else if (value !== null && typeof value === 'object') {
      Object.values(value).forEach(scan);
    }
  };
  scan(step.path);
  scan(step.body);
  return [...names].sort();
}

function fillPath(path: string, vars: Map<string, unknown>): string {
  return path.replace(PLACEHOLDER, (_, name: string) => encodeURIComponent(String(vars.get(name))));
}

/** A string that is exactly "{{var}}" becomes the bound value itself, so numbers stay numbers. */
function fillValue(value: unknown, vars: Map<string, unknown>): unknown {
  if (typeof value === 'string') {
    const whole = WHOLE_PLACEHOLDER.exec(value);
    if (whole !== null) return vars.get(whole[1] ?? '');
    return value.replace(PLACEHOLDER, (_, name: string) => String(vars.get(name)));
  }
  if (Array.isArray(value)) return value.map((item) => fillValue(item, vars));
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fillValue(v, vars)]));
  }
  return value;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined; // not JSON: nothing can be bound from it
  }
}

/** RFC 6901 JSON Pointer ("/cartId", "/items/0/id"); undefined when the path is missing. */
function resolvePointer(document: unknown, pointer: string): unknown {
  if (pointer === '') return document;
  let current = document;
  for (const raw of pointer.slice(1).split('/')) {
    const key = raw.replaceAll('~1', '/').replaceAll('~0', '~');
    if (current === null || typeof current !== 'object' || !Object.hasOwn(current, key)) {
      return undefined;
    }
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}

function isTimeout(error: unknown): boolean {
  const name = (error as { name?: unknown } | null)?.name;
  return name === 'TimeoutError' || name === 'AbortError';
}
