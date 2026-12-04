// The zoo apps' own regression tests: HTTP sequences in <app>/tests.json, run against the app
// started in this process. Gate 5 runs it as `node --import tsx bench/src/http-tests.ts <appDir>`.
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { z } from 'zod';

const StepSchema = z.object({
  method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']),
  /** May contain {{name}}, bound by an earlier step. */
  path: z.string(),
  body: z.unknown().optional(),
  headers: z.record(z.string(), z.string()).optional(),
  status: z.number().int(),
  /** name -> top-level key of this step's JSON answer */
  binds: z.record(z.string(), z.string()).optional(),
  /** A subset the JSON answer must contain. */
  expect: z.unknown().optional(),
});
export const HttpTestsSchema = z.array(
  z.object({ name: z.string(), steps: z.array(StepSchema).min(1) }),
);
export type HttpTest = z.infer<typeof HttpTestsSchema>[number];
export type HttpTestResult = { name: string; ok: boolean; error?: string };

type StartApp = (opts: {
  testMode: boolean;
  fixed?: boolean;
}) => Promise<{ url: string; close(): Promise<void> }>;

/** `<appDir>/tests.json`, or the file given. */
export async function readHttpTests(appDir: string, file?: string): Promise<HttpTest[]> {
  const path = file ?? join(appDir, 'tests.json');
  return HttpTestsSchema.parse(JSON.parse(await readFile(path, 'utf8')));
}

/** Runs each test from a reset app, in order. */
export async function runHttpTests(
  baseUrl: string,
  tests: readonly HttpTest[],
): Promise<HttpTestResult[]> {
  const results: HttpTestResult[] = [];
  for (const test of tests) {
    await fetch(`${baseUrl}/__pinpoint/reset`, { method: 'POST' });
    const vars = new Map<string, unknown>();
    const fill = (text: string) =>
      text.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(vars.get(name)));
    let error: string | undefined;
    for (const [i, step] of test.steps.entries()) {
      const body = step.body === undefined ? undefined : fill(JSON.stringify(step.body));
      const res = await fetch(`${baseUrl}${fill(step.path)}`, {
        method: step.method,
        headers: {
          'content-type': 'application/json',
          ...Object.fromEntries(Object.entries(step.headers ?? {}).map(([k, v]) => [k, fill(v)])),
        },
        ...(body === undefined ? {} : { body }),
      });
      const text = await res.text();
      const json = parse(text);
      if (res.status !== step.status) {
        error = `step ${i + 1} ${step.method} ${step.path}: ${res.status}, expected ${step.status}`;
      } else if (step.expect !== undefined && !contains(json, step.expect)) {
        error = `step ${i + 1} ${step.method} ${step.path}: answer ${text.slice(0, 200)} does not contain ${JSON.stringify(step.expect)}`;
      }
      if (error !== undefined) break;
      for (const [name, key] of Object.entries(step.binds ?? {})) {
        vars.set(name, (json as Record<string, unknown> | undefined)?.[key]);
      }
    }
    results.push(
      error === undefined ? { name: test.name, ok: true } : { name: test.name, ok: false, error },
    );
  }
  return results;
}

/** Whether `actual` has every key and array item of `expected` (deeply). */
export function contains(actual: unknown, expected: unknown): boolean {
  if (Array.isArray(expected)) {
    return (
      Array.isArray(actual) &&
      actual.length === expected.length &&
      expected.every((item, i) => contains(actual[i], item))
    );
  }
  if (expected !== null && typeof expected === 'object') {
    if (actual === null || typeof actual !== 'object') return false;
    return Object.entries(expected).every(([key, value]) =>
      contains((actual as Record<string, unknown>)[key], value),
    );
  }
  return Object.is(actual, expected);
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { fixed: { type: 'boolean', default: false }, tests: { type: 'string' } },
  });
  const [dir] = positionals;
  if (dir === undefined) {
    console.error('usage: http-tests.ts <appDir> [--fixed] [--tests <file>]');
    return 2;
  }
  const appDir = resolve(dir);
  const mod = (await import(pathToFileURL(join(appDir, 'src', 'app.ts')).href)) as Record<
    string,
    unknown
  >;
  // Zoo apps export startApp; ShopZero exports startShopZero.
  const start = (mod.startApp ?? mod.startShopZero) as StartApp | undefined;
  if (start === undefined) {
    console.error(`${appDir}/src/app.ts exports no startApp`);
    return 2;
  }
  const app = await start({ testMode: true, fixed: values.fixed });
  try {
    const tests = await readHttpTests(
      appDir,
      values.tests === undefined ? undefined : resolve(values.tests),
    );
    const results = await runHttpTests(app.url, tests);
    for (const r of results)
      console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${r.name}${r.error ? `: ${r.error}` : ''}`);
    return results.every((r) => r.ok) ? 0 : 1;
  } finally {
    await app.close();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.exitCode = await main(process.argv.slice(2));
}
