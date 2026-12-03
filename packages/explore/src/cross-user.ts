// The Explorer's cross-user check (broken object-level authorization, OWASP API1): resources a
// recorded session creates as one user are read back as another. A 2xx with the same body is a
// violation. The resources and their ids come from the session's own bindings.
import { type HttpStep, PinpointError, stableStringify, type Trace } from '@pinpoint/core';
import { runSteps, type Target } from '@pinpoint/replay';
import type { OpenApiSpec } from './infer-spec';

export type UserSpec = {
  name: string;
  /** Fixed headers for this user (e.g. an API key). */
  headers?: Record<string, string>;
  /** Or sign in after the app is reset: POST `path` with `body`; `token` points into the answer. */
  login?: {
    path: string;
    body: unknown;
    /** JSON Pointer to the token in the login response, e.g. "/token". */
    token: string;
    /** Default "authorization". */
    header?: string;
    /** Default "Bearer ". */
    prefix?: string;
  };
};

export type AccessViolation = {
  /** "GET /api/orders/{orderId}". */
  route: string;
  /** The concrete path that was read. */
  path: string;
  /** The user whose session created the resource. */
  owner: string;
  /** The user who could read it. */
  other: string;
  status: number;
};

const REPLAY = { 'x-pinpoint-replay': '1' };

/**
 * Resets the app, signs the users in, replays `trace` as the first user, then for every GET route
 * of `spec` whose path parameters the session bound, reads it as each other user.
 */
export async function crossUserCheck(
  spec: OpenApiSpec,
  target: Target,
  users: readonly UserSpec[],
  opts: { trace: Trace; timeoutMs?: number },
): Promise<AccessViolation[]> {
  if (users.length < 2) {
    throw new PinpointError('E_USERS', 'the cross-user check needs at least two users');
  }
  const timeoutMs = opts.timeoutMs ?? 5_000;
  await target.reset();
  const headers = new Map<string, Record<string, string>>();
  for (const user of users) headers.set(user.name, await signIn(target, user, timeoutMs));
  const [owner, ...others] = users as [UserSpec, ...UserSpec[]];
  const ownerHeaders = headers.get(owner.name) ?? {};

  const steps = opts.trace.steps.filter((step): step is HttpStep => step.kind === 'http');
  const outcome = await runSteps(steps, target, {
    timeoutMs,
    headers: ownerHeaders,
    keepResponses: true,
  });
  const bound = new Map<string, unknown>();
  for (const step of steps) {
    const body = outcome.responses?.[step.id]?.body;
    for (const [name, pointer] of Object.entries(step.binds ?? {})) {
      const value = atPointer(body, pointer);
      if (value !== undefined) bound.set(name, value);
    }
  }

  const violations: AccessViolation[] = [];
  for (const route of Object.keys(spec.paths).sort()) {
    if (spec.paths[route]?.get === undefined) continue;
    const params = [...route.matchAll(/\{([A-Za-z0-9_]+)\}/g)].map((m) => m[1] ?? '');
    if (params.length === 0 || params.some((name) => !bound.has(name))) continue;
    const path = route.replace(/\{([A-Za-z0-9_]+)\}/g, (_, name: string) =>
      encodeURIComponent(String(bound.get(name))),
    );
    const mine = await read(target, path, ownerHeaders, timeoutMs);
    if (mine.status < 200 || mine.status >= 300) continue;
    for (const other of others) {
      const theirs = await read(target, path, headers.get(other.name) ?? {}, timeoutMs);
      if (theirs.status >= 200 && theirs.status < 300 && theirs.body === mine.body) {
        violations.push({
          route: `GET ${route}`,
          path,
          owner: owner.name,
          other: other.name,
          status: theirs.status,
        });
      }
    }
  }
  return violations;
}

async function signIn(
  target: Target,
  user: UserSpec,
  timeoutMs: number,
): Promise<Record<string, string>> {
  const fixed = { ...user.headers };
  if (user.login === undefined) return fixed;
  const res = await fetch(`${target.baseUrl}${user.login.path}`, {
    method: 'POST',
    headers: { ...REPLAY, 'content-type': 'application/json' },
    body: JSON.stringify(user.login.body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const token = res.ok ? atPointer(await res.json(), user.login.token) : undefined;
  if (typeof token !== 'string' || token === '') {
    throw new PinpointError(
      'E_LOGIN',
      `could not sign in ${user.name}: ${user.login.path} answered ${res.status}`,
    );
  }
  return {
    ...fixed,
    [user.login.header ?? 'authorization']: `${user.login.prefix ?? 'Bearer '}${token}`,
  };
}

async function read(
  target: Target,
  path: string,
  headers: Record<string, string>,
  timeoutMs: number,
): Promise<{ status: number; body: string }> {
  const res = await fetch(`${target.baseUrl}${path}`, {
    headers: { ...headers, ...REPLAY },
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  let body = text;
  try {
    body = stableStringify(JSON.parse(text));
  } catch {
    // not JSON: compare the text
  }
  return { status: res.status, body };
}

function atPointer(document: unknown, pointer: string): unknown {
  if (pointer === '') return document;
  let current = document;
  for (const raw of pointer.slice(1).split('/')) {
    const key = raw.replaceAll('~1', '/').replaceAll('~0', '~');
    if (current === null || typeof current !== 'object' || !Object.hasOwn(current, key))
      return undefined;
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}
