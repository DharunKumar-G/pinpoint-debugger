// Producer-consumer inference over recorded HTTP traffic: which response produced an id that a later
// request consumes. The idea comes from RESTler (V. Atlidakis, P. Godefroid, M. Polishchuk,
// "RESTler: Stateful REST API Fuzzing", ICSE 2019, https://github.com/microsoft/restler-fuzzer),
// which infers these dependencies from an OpenAPI spec. Pinpoint has only recorded traffic, so this is
// our own reimplementation (research/registry.yaml: producer-consumer, decision reimplement).
// No RESTler code is used.
import type { HttpStep } from '@pinpoint/core';

export type RecordedHttp = {
  id: string;
  t: number;
  method: HttpStep['method'];
  path: string;
  body?: unknown;
  response: { status: number; body?: unknown };
};

/** Keys whose values are ids: `id`, or camelCase ending in `Id` (cartId, orderId, …). */
const ID_KEY = /^(id|[a-z][A-Za-z0-9]*Id)$/;
const BINDING_METHODS = new Set<string>(['POST', 'PUT']);

type Binding = { name: string; stepIndex: number; stepId: string };
type Bindings = Map<string, Binding>; // keyed by valueKey()

/**
 * Turns recorded requests into replayable steps. Ids first seen in a POST/PUT 2xx response become
 * variables (`binds`), and later requests refer to them as `{{var}}` (`uses`, `deps`).
 */
export function templatize(recorded: readonly RecordedHttp[]): {
  steps: HttpStep[];
  deps: Record<string, string[]>;
} {
  const bindings: Bindings = new Map();
  const names = new Set<string>();
  const steps: HttpStep[] = [];
  const deps: Record<string, string[]> = {};

  recorded.forEach((step, stepIndex) => {
    const used = new Map<string, Binding>();
    const path = templatizePath(step.path, bindings, used);
    const body =
      step.body === undefined ? undefined : templatizeValue(step.body, undefined, bindings, used);
    const binds = bindResponse(step, stepIndex, bindings, names);
    const uses = [...used.keys()].sort();

    steps.push({
      id: step.id,
      kind: 'http',
      t: step.t,
      method: step.method,
      path,
      ...(body === undefined ? {} : { body }),
      response: step.response,
      ...(binds === undefined ? {} : { binds }),
      ...(uses.length === 0 ? {} : { uses }),
    });
    if (uses.length > 0) deps[step.id] = producers(used);
  });
  return { steps, deps };
}

function valueKey(value: unknown): string | undefined {
  if (typeof value === 'string' && value !== '') return `s:${value}`;
  if (typeof value === 'number' && Number.isFinite(value)) return `n:${value}`;
  return undefined;
}

/** Binds each new id at a top-level id-like key of a POST/PUT 2xx response body. */
function bindResponse(
  step: RecordedHttp,
  stepIndex: number,
  bindings: Bindings,
  names: Set<string>,
): Record<string, string> | undefined {
  const { status, body } = step.response;
  if (!BINDING_METHODS.has(step.method) || status < 200 || status > 299 || !isPlainObject(body)) {
    return undefined;
  }
  const binds: Record<string, string> = {};
  for (const key of Object.keys(body).sort()) {
    const value = valueKey(body[key]);
    if (!ID_KEY.test(key) || value === undefined || bindings.has(value)) continue;
    const name = freeName(key, names);
    names.add(name);
    bindings.set(value, { name, stepIndex, stepId: step.id });
    binds[name] = `/${key}`;
  }
  return Object.keys(binds).length > 0 ? binds : undefined;
}

function freeName(key: string, names: Set<string>): string {
  if (!names.has(key)) return key;
  let n = 2;
  while (names.has(`${key}_${n}`)) n += 1;
  return `${key}_${n}`;
}

/** Path segments equal to a bound string become {{var}}. The query string is left as recorded. */
function templatizePath(path: string, bindings: Bindings, used: Map<string, Binding>): string {
  const queryAt = path.indexOf('?');
  const pathname = queryAt === -1 ? path : path.slice(0, queryAt);
  const query = queryAt === -1 ? '' : path.slice(queryAt);
  const segments = pathname.split('/').map((segment) => {
    const binding = bindings.get(`s:${segment}`);
    if (binding === undefined) return segment;
    used.set(binding.name, binding);
    return `{{${binding.name}}}`;
  });
  return segments.join('/') + query;
}

/** Body leaves equal to a bound string become "{{var}}"; bound numbers only at id-like keys. */
function templatizeValue(
  value: unknown,
  key: string | undefined,
  bindings: Bindings,
  used: Map<string, Binding>,
): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => templatizeValue(item, undefined, bindings, used));
  }
  if (isPlainObject(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, templatizeValue(v, k, bindings, used)]),
    );
  }
  const substitutable =
    typeof value === 'string' ||
    (typeof value === 'number' && key !== undefined && ID_KEY.test(key));
  const binding = substitutable ? bindings.get(valueKey(value) ?? '') : undefined;
  if (binding === undefined) return value;
  used.set(binding.name, binding);
  return `{{${binding.name}}}`;
}

/** The steps that bound the used variables, each once, in step order. */
function producers(used: Map<string, Binding>): string[] {
  const ordered = [...used.values()].sort((a, b) => a.stepIndex - b.stepIndex);
  return [...new Set(ordered.map((binding) => binding.stepId))];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
