// An OpenAPI 3.1 document inferred from recorded traffic, for Schemathesis. Producer-consumer links
// come from the traces' bindings (RESTler's idea, from traffic rather than a spec): a value a
// response produces and a later request consumes becomes an OpenAPI link, so stateful runs chain
// "create cart" into "add item" and "check out".
import type { HttpStep, Trace } from '@pinpoint/core';

export type JsonSchema = {
  type?: string;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema;
};
export type OpenApiLink = {
  operationId: string;
  parameters?: Record<string, string>;
  requestBody?: Record<string, string>;
};
export type OpenApiOperation = {
  operationId: string;
  parameters?: { name: string; in: 'path'; required: true; schema: { type: 'string' } }[];
  requestBody?: { required: true; content: { 'application/json': { schema: JsonSchema } } };
  responses: Record<string, { description: string; links?: Record<string, OpenApiLink> }>;
};
export type OpenApiSpec = {
  openapi: '3.1.0';
  info: { title: string; version: string };
  paths: Record<string, Record<string, OpenApiOperation>>;
};

const PLACEHOLDER = /\{\{([A-Za-z0-9_]+)\}\}/g;
const WHOLE = /^\{\{([A-Za-z0-9_]+)\}\}$/;

type Observed = { step: HttpStep; path: string; operationId: string };

export function inferSpec(traces: readonly Trace[], title = 'inferred by Pinpoint'): OpenApiSpec {
  const observed: Observed[] = traces.flatMap((trace) =>
    trace.steps
      .filter((step): step is HttpStep => step.kind === 'http')
      .map((step) => {
        const path = (step.path.split('?')[0] ?? step.path).replace(PLACEHOLDER, '{$1}');
        return { step, path, operationId: operationIdOf(step.method, path) };
      }),
  );
  const paths: OpenApiSpec['paths'] = {};
  for (const { step, path, operationId } of observed) {
    paths[path] ??= {};
    const byMethod = paths[path];
    const method = step.method.toLowerCase();
    byMethod[method] ??= { operationId, responses: {} };
    const op = byMethod[method];
    const vars = [...path.matchAll(/\{([A-Za-z0-9_]+)\}/g)].map((m) => m[1] ?? '');
    if (vars.length > 0) {
      op.parameters = vars.map((name) => ({
        name,
        in: 'path',
        required: true,
        schema: { type: 'string' },
      }));
    }
    if (step.body !== undefined) {
      const schema = schemaOf(step.body);
      const before = op.requestBody?.content['application/json'].schema;
      op.requestBody = {
        required: true,
        content: { 'application/json': { schema: before ? merge(before, schema) : schema } },
      };
    }
    const status = String(step.response?.status ?? 200);
    op.responses[status] ??= { description: `observed ${status}` };
  }
  addLinks(observed, paths);
  return { openapi: '3.1.0', info: { title, version: '1' }, paths: sortKeys(paths) };
}

/** "post_api_cart_cartId_items" for POST /api/cart/{cartId}/items. */
export function operationIdOf(method: string, path: string): string {
  const parts = path
    .split('/')
    .filter(Boolean)
    .map((part) => part.replace(/[{}]/g, ''));
  return [method.toLowerCase(), ...parts].join('_').replace(/[^A-Za-z0-9_]/g, '_');
}

function addLinks(observed: readonly Observed[], paths: OpenApiSpec['paths']): void {
  for (const producer of observed) {
    const binds = producer.step.binds ?? {};
    for (const [variable, pointer] of Object.entries(binds).sort(([a], [b]) => (a < b ? -1 : 1))) {
      const expression = `$response.body#${pointer}`;
      const status = String(producer.step.response?.status ?? 200);
      const response =
        paths[producer.path]?.[producer.step.method.toLowerCase()]?.responses[status];
      if (response === undefined) continue;
      for (const consumer of observed) {
        if (consumer.operationId === producer.operationId) continue;
        const link: OpenApiLink = { operationId: consumer.operationId };
        if (consumer.path.includes(`{${variable}}`)) link.parameters = { [variable]: expression };
        const body = consumer.step.body;
        if (body !== null && typeof body === 'object' && !Array.isArray(body)) {
          for (const [key, value] of Object.entries(body)) {
            if (typeof value === 'string' && WHOLE.exec(value)?.[1] === variable) {
              link.requestBody = { ...link.requestBody, [key]: expression };
            }
          }
        }
        if (link.parameters === undefined && link.requestBody === undefined) continue;
        response.links = { ...response.links, [`${consumer.operationId}-${variable}`]: link };
      }
    }
  }
}

function schemaOf(value: unknown): JsonSchema {
  if (typeof value === 'number') return { type: Number.isInteger(value) ? 'integer' : 'number' };
  if (typeof value === 'string') return { type: 'string' };
  if (typeof value === 'boolean') return { type: 'boolean' };
  if (value === null) return { type: 'null' };
  if (Array.isArray(value))
    return { type: 'array', ...(value.length > 0 ? { items: schemaOf(value[0]) } : {}) };
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
    a < b ? -1 : 1,
  );
  return {
    type: 'object',
    properties: Object.fromEntries(entries.map(([key, inner]) => [key, schemaOf(inner)])),
    required: entries.map(([key]) => key),
  };
}

/** Object schemas: union of properties, intersection of required keys. Otherwise the first wins. */
function merge(a: JsonSchema, b: JsonSchema): JsonSchema {
  if (a.type !== 'object' || b.type !== 'object') return a;
  const keys = [
    ...new Set([...Object.keys(a.properties ?? {}), ...Object.keys(b.properties ?? {})]),
  ].sort();
  return {
    type: 'object',
    properties: Object.fromEntries(
      keys.map((key) => {
        const x = a.properties?.[key];
        const y = b.properties?.[key];
        return [key, x && y ? merge(x, y) : (x ?? y ?? {})];
      }),
    ),
    required: (a.required ?? []).filter((key) => (b.required ?? []).includes(key)),
  };
}

function sortKeys<T>(record: Record<string, T>): Record<string, T> {
  return Object.fromEntries(Object.entries(record).sort(([a], [b]) => (a < b ? -1 : 1)));
}
