# Phase 1 (Spine) Implementation Plan

> **For agentic workers:** if the superpowers plugin is installed, use `superpowers:executing-plans` (recommended for this phase) or `superpowers:subagent-driven-development`. Otherwise do one task at a time, exactly as written. Steps use checkbox (`- [ ]`) syntax for tracking; tick them as you go.

**Goal:** Turn a recorded failing session against ShopZero into a minimal recipe of at most 5 steps and an exported regression test, deterministically and with AI switched off.

**Architecture:** A pnpm TypeScript monorepo. `core` owns the case-file schema and shared utilities. `recorder` captures HTTP and UI steps inside the app under test. `replay` re-executes any subset of steps against a freshly reset app and returns a verdict. `shrink` runs ddmin (ported from The Debugging Book) over steps, skipping subsets that break dependencies. `report` exports regression tests, and `cli` wires everything together.

**Tech Stack:** Node 22.12+, pnpm workspaces, TypeScript 7 (`tsc`), zod 4, Vitest 5, Biome 2, tsx, Express 5, Playwright 1.65 (Task 10). Exact versions are under `tooling:` in `research/registry.yaml`.

**Spec:** `docs/DESIGN.md` (design) and `docs/TECHNICAL_PLAN.md` §2–§4 (constraints, contracts, Phase 1 rows).

## Global Constraints

- Node 22.12+ or 24 LTS; pnpm 10+, pinned with `packageManager`; Python 3.11+ only for `bench/parity` generators.
- TypeScript strict, ESM only, `moduleResolution: "Bundler"`; packages named `@pinpoint/<name>` export `./src/index.ts` directly; run code with `tsx`; no build step.
- Every dependency pinned to an exact version.
- Vitest for all tests. No network except `127.0.0.1`; no wall-clock reliance (inject `Clock`); no live LLM calls.
- Case files written only with `writeJson` (sorted keys, 2-space indent, LF, trailing newline); stored paths POSIX and relative to the project root; `SCHEMA_VERSION = 1`.
- Test-only routes live under `/__pinpoint/` (plus ShopZero's `/api/slow` and `/api/flaky`) and exist only in test mode.
- Only `@pinpoint/repair` and `@pinpoint/report` may depend on `@pinpoint/llm`, enforced by `packages/core/test/boundaries.test.ts`.
- CI on `ubuntu-latest` and `windows-latest`. `package.json` scripts contain no env-var prefixes or bash-only syntax. Servers listen on `127.0.0.1` (not `localhost`, which can resolve to `::1` on Windows).
- Paper techniques go through `/reuse-first <id>`; decisions are recorded in `research/registry.yaml` and sources in `THIRD_PARTY_NOTICES.md`.

## Review Focus

1. **Windows paths and CRLF line endings in stack traces** must yield the same signature as POSIX ones. Test: Task 2, `signature: windows and posix stacks give the same frames and hash`.
2. **A failure that reproduces only sometimes** must not be reported as FAIL or PASS. Test: Task 5, `tester: a flaky endpoint is UNRESOLVED and flagged flaky`.
3. **IDs that shift when earlier steps are removed** (the second cart becomes `c1`) must still bind correctly. Tests: Task 4, `templatize: two carts get two variables`, and Task 5, `runSteps: the second cart binds even when the first is removed`.
4. **Secrets in exported tests**: a recorded password must never appear in generated code. Test: Task 8, `exportHttpTest: secret fields become env lookups`.
5. **A hung or slow server** must not stall shrinking. Test: Task 5, `runSteps: a slow step times out and is UNRESOLVED`.

## File map

```
package.json, pnpm-workspace.yaml, tsconfig.base.json, tsconfig.json, biome.json, vitest.config.ts,
vitest.e2e.config.ts (Task 11), .github/workflows/ci.yml, THIRD_PARTY_NOTICES.md
packages/core/      src/{index,schema,json,paths,signature,deps,errors,case-store}.ts
                    test/{schema,boundaries,signature,case-store}.test.ts, test/fixtures/trace.valid.json
packages/recorder/  src/{index,express,templatize,session-log}.ts, browser/recorder.js (Task 10)
                    test/{templatize,express}.test.ts
packages/replay/    src/{index,target,http-runner,ui-runner,oracle,tester}.ts
                    test/{http-runner,oracle,tester,ui-runner}.test.ts
packages/shrink/    src/{index,ddmin,dependency,shrink-case}.ts
                    test/{ddmin,dependency,shrink-case}.test.ts
packages/report/    src/{index,export-http-test,export-playwright-test,write-repro}.ts
                    test/{export-http-test,export-playwright-test}.test.ts, test/__snapshots__/
packages/cli/       src/{main,bin}.ts, src/commands/{cases,show,shrink,export}.ts, test/cli.test.ts
demo/shopzero/      src/{app,main,store,catalog,checkout,shipping,errors}.ts, public/{index.html,app.js},
                    BUGS.md, test/app.test.ts
e2e/                spine.e2e.test.ts, helpers/{session,spawn}.ts
bench/parity/ddmin/ generate.py, vectors.json, README.md   (already present)
```

---

### Task 1: Workspace scaffold and case-file schema

**Files:**
- Create: `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `tsconfig.json`, `biome.json`, `vitest.config.ts`, `.github/workflows/ci.yml`, `THIRD_PARTY_NOTICES.md`
- Modify: `.gitignore` (keep the kit's entries)
- Create: `packages/core/package.json`, `packages/core/src/index.ts`, `packages/core/src/schema.ts`
- Test: `packages/core/test/schema.test.ts`, `packages/core/test/boundaries.test.ts`, `packages/core/test/fixtures/trace.valid.json`

**Interfaces:**
- Consumes: nothing.
- Produces: `SCHEMA_VERSION`; zod schemas `HttpStepSchema`, `UiStepSchema`, `StepSchema` (discriminated on `kind`), `FailureSignatureSchema`, `TraceSchema`, `VerdictSchema`, `RunRecordSchema`, `MinimalRecipeSchema`, `CaseStatusSchema`, `CaseFileSchema`; types `HttpStep`, `UiStep`, `Step`, `FailureSignature`, `Trace`, `Verdict`, `RunRecord`, `MinimalRecipe`, `CaseStatus`, `CaseFile` (fields exactly as `docs/TECHNICAL_PLAN.md` §3.1); `parseTrace(input: unknown): Trace`.

Pinned configuration:
- Root `package.json`: `"private": true`, `"type": "module"`, `"engines": { "node": ">=22.12.0" }`, `"packageManager": "pnpm@<the version you installed>"`, scripts `"check": "biome check . && tsc -p tsconfig.json --noEmit && vitest run"` and `"test": "vitest run"`. Dev dependencies, exact: `typescript@7.0.2`, `vitest@5.1.2`, `@biomejs/biome@2.6.10`, `tsx@4.23.15`, `@types/node` (your Node major).
- `pnpm-workspace.yaml`: `packages: ["packages/*", "demo/*"]`.
- `tsconfig.base.json`: `target ES2023`, `module ESNext`, `moduleResolution Bundler`, `lib ["ES2023", "DOM"]`, `types ["node"]`, `strict`, `noUncheckedIndexedAccess`, `noImplicitOverride`, `isolatedModules`, `verbatimModuleSyntax`, `resolveJsonModule`, `skipLibCheck`. If `tsc` 7 rejects an option, pin `typescript@6.0.3` instead and note it in the registry's `tooling`.
- `tsconfig.json`: extends the base, `noEmit: true`, includes `packages/*/src`, `packages/*/test`, `demo/*/src`, `demo/*/test`, `e2e`.
- `biome.json`: run `pnpm exec biome init`, then set 2-space indentation, `lineWidth` 100, single quotes, recommended rules; exclude `**/fixtures/**`, `**/__snapshots__/**`, `bench/parity/**/vectors.json`, `third_party/**`, `.pinpoint/**`.
- `vitest.config.ts`: `test.projects: ['packages/*', 'demo/*']` (one project per workspace folder).
- `packages/core/package.json`: `"name": "@pinpoint/core"`, `"type": "module"`, `"exports": { ".": "./src/index.ts" }`, dependency `zod@4.6.7`.
- CI: matrix `ubuntu-latest` and `windows-latest`, Node 22, `pnpm install --frozen-lockfile`, `pnpm check`.
- `THIRD_PARTY_NOTICES.md`: a heading and a table with columns Source, License, Used in, How (use/vendor/port).

- [x] **Step 1: Write the fixture and the failing tests**

`packages/core/test/fixtures/trace.valid.json`:

```json
{
  "app": { "baseUrl": "http://127.0.0.1:3000", "name": "shopzero" },
  "deps": { "s0002": ["s0001"], "s0003": ["s0001"], "s0004": ["s0001"] },
  "schemaVersion": 1,
  "sessionId": "sess-1",
  "steps": [
    { "binds": { "cartId": "/cartId" }, "id": "s0001", "kind": "http", "method": "POST", "path": "/api/cart",
      "response": { "body": { "cartId": "c1" }, "status": 201 }, "t": 0 },
    { "body": { "productId": "p1", "qty": 2 }, "id": "s0002", "kind": "http", "method": "POST",
      "path": "/api/cart/{{cartId}}/items", "response": { "status": 200 }, "t": 40, "uses": ["cartId"] },
    { "body": { "qty": 0 }, "id": "s0003", "kind": "http", "method": "PATCH",
      "path": "/api/cart/{{cartId}}/items/p1", "response": { "status": 200 }, "t": 90, "uses": ["cartId"] },
    { "body": { "cartId": "{{cartId}}" }, "id": "s0004", "kind": "http", "method": "POST",
      "path": "/api/checkout", "response": { "status": 500 }, "t": 130, "uses": ["cartId"] }
  ]
}
```

`packages/core/test/schema.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { SCHEMA_VERSION, parseTrace } from '../src/index';
import valid from './fixtures/trace.valid.json';

describe('schema', () => {
  it('parses a valid trace', () => {
    const trace = parseTrace(valid);
    expect(trace.schemaVersion).toBe(1);
    expect(trace.steps.map((s) => s.id)).toEqual(['s0001', 's0002', 's0003', 's0004']);
    expect(trace.deps).toEqual({ s0002: ['s0001'], s0003: ['s0001'], s0004: ['s0001'] });
  });
  it('rejects an unknown step kind', () => {
    expect(() => parseTrace({ ...valid, steps: [{ id: 's0001', kind: 'telepathy', t: 0 }] })).toThrow();
  });
  it('rejects another schema version', () => {
    expect(() => parseTrace({ ...valid, schemaVersion: 2 })).toThrow();
  });
  it('pins the schema version', () => {
    expect(SCHEMA_VERSION).toBe(1);
  });
});
```

`packages/core/test/boundaries.test.ts`: read every `packages/*/package.json` and `demo/*/package.json`; test `only repair, report and llm may depend on model code` asserts that the list of packages, other than `@pinpoint/repair`, `@pinpoint/report` and `@pinpoint/llm`, whose `dependencies` or `devDependencies` include any of `@pinpoint/llm`, `openai`, `@anthropic-ai/sdk`, `@azure/openai`, `ollama` equals `[]`.

- [x] **Step 2: Run the tests and watch them fail**

Run: `pnpm install` then `pnpm test packages/core`
Expected: FAIL, `schema.test.ts` cannot resolve `../src/index`.

- [x] **Step 3: Implement the schemas and `parseTrace(input: unknown): Trace` in `packages/core/src/schema.ts`; re-export from `src/index.ts`**

`StepSchema` is `z.discriminatedUnion('kind', [HttpStepSchema, UiStepSchema])`; `schemaVersion` is `z.literal(1)`.

- [x] **Step 4: Run the tests and the full check**

Run: `pnpm test packages/core` and then `pnpm check`
Expected: PASS for both (Biome clean, `tsc` clean, 5 tests passing).

- [x] **Step 5: Commit**

```bash
git add -A
git commit -m "chore(core): workspace scaffold and case-file schema v1 [P1.1]"
```

---

### Task 2: Core utilities: JSON, paths, signatures, Clock/Rng, case store

**Files:**
- Create: `packages/core/src/{json,paths,signature,deps,errors,case-store}.ts`
- Modify: `packages/core/src/index.ts` (re-exports)
- Test: `packages/core/test/signature.test.ts`, `packages/core/test/case-store.test.ts`

**Interfaces:**
- Consumes: Task 1 schemas and types.
- Produces:
  - `stableStringify(data: unknown): string` (sorted keys, 2 spaces, `\n` line endings and a trailing `\n`), `writeJson(file: string, data: unknown): Promise<void>`, `readJson<T>(file: string, schema: z.ZodType<T>): Promise<T>` (throws `PinpointError` with code `E_SCHEMA` on invalid data)
  - `toPosix(p: string): string`
  - `normalizeMessage(message: string): string`
  - `inAppFrames(stack: string, projectRoot: string, max?: number): string[]` (default `max` 3)
  - `type SignatureInput = { kind: FailureSignature['kind']; type?: string; message: string; stack?: string; route?: string; status?: number }`, `makeSignature(input: SignatureInput, projectRoot: string): FailureSignature`, `sameFailure(a: FailureSignature, b: FailureSignature): boolean`
  - `interface Clock { now(): number }`, `systemClock: Clock`, `fixedClock(start: number, stepMs?: number): Clock` (each `now()` returns the previous value plus `stepMs`, default 0)
  - `interface Rng { next(): number }` (in [0, 1)), `seededRng(seed: number): Rng` (mulberry32)
  - `class PinpointError extends Error { readonly code: string }`
  - `openCaseStore(root: string, deps?: { clock?: Clock; rng?: Rng }): CaseStore`; `interface CaseStore { create(trace: Trace, signature?: FailureSignature): Promise<CaseHandle>; get(id: string): Promise<CaseHandle>; list(): Promise<CaseFile[]> }`; `interface CaseHandle { readonly id: string; readonly dir: string; meta(): Promise<CaseFile>; read<T>(name: string, schema: z.ZodType<T>): Promise<T>; write(name: string, data: unknown): Promise<void>; setStatus(status: CaseStatus): Promise<void> }`. `get` of an unknown id throws `PinpointError` code `E_CASE_NOT_FOUND`.

Rules that the tests pin:
- `normalizeMessage`: CRLF to LF, trim, then replace UUIDs with `<uuid>`, hex runs of 8+ characters with `<hex>`, integers with `<n>`, then collapse runs of spaces.
- `inAppFrames`: parse V8 `at fn (path:line:col)` and `at path:line:col` lines, strip `file://`, drop frames outside `projectRoot`, inside `node_modules`, or starting with `node:`; return `posix/relative/path.ts:function`, with `<anonymous>` when there is no function name. Line numbers are dropped on purpose.
- `hash`: the first 16 hex characters of the sha256 of `JSON.stringify([kind, type ?? null, message, frames, route ?? null, status ?? null])`, using the normalised message.
- Case ids: `c-YYYYMMDD-HHMMSS-<6 hex>` from the clock (UTC) and the rng. `create` writes `case.json` (status `recorded`, `createdAt` from the clock) and `trace.json` under `<root>/cases/<id>/`.

- [x] **Step 1: Write the failing tests**

`packages/core/test/signature.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { inAppFrames, makeSignature, normalizeMessage, sameFailure } from '../src/index';

const POSIX_ROOT = '/home/dev/pinpoint';
const WIN_ROOT = 'C:\\dev\\pinpoint';
const posixStack = [
  'TypeError: Reduce of empty array with no initial value',
  '    at Array.reduce (<anonymous>)',
  '    at checkout (/home/dev/pinpoint/demo/shopzero/src/checkout.ts:21:31)',
  '    at /home/dev/pinpoint/demo/shopzero/src/app.ts:52:20',
  '    at Layer.handle (/home/dev/pinpoint/node_modules/router/lib/layer.js:152:17)',
  '    at process.processTicksAndRejections (node:internal/process/task_queues:105:5)',
].join('\n');
const winStack = [
  'TypeError: Reduce of empty array with no initial value',
  '    at Array.reduce (<anonymous>)',
  '    at checkout (C:\\dev\\pinpoint\\demo\\shopzero\\src\\checkout.ts:21:31)',
  '    at C:\\dev\\pinpoint\\demo\\shopzero\\src\\app.ts:52:20',
  '    at Layer.handle (C:\\dev\\pinpoint\\node_modules\\router\\lib\\layer.js:152:17)',
].join('\r\n');

describe('signature', () => {
  it('normalises numbers, uuids and line endings', () => {
    expect(normalizeMessage('Order 1234 failed for 3f2a9c1e-5b7d-4e8a-9c21-7d4e5f6a8b90\r\n'))
      .toBe('Order <n> failed for <uuid>');
  });
  it('keeps only in-app frames as file:function', () => {
    expect(inAppFrames(posixStack, POSIX_ROOT)).toEqual([
      'demo/shopzero/src/checkout.ts:checkout',
      'demo/shopzero/src/app.ts:<anonymous>',
    ]);
  });
  it('reads file:// frames', () => {
    const stack = 'Error: x\n    at checkout (file:///home/dev/pinpoint/demo/shopzero/src/checkout.ts:21:31)';
    expect(inAppFrames(stack, POSIX_ROOT)).toEqual(['demo/shopzero/src/checkout.ts:checkout']);
  });
  it('windows and posix stacks give the same frames and hash', () => {
    const base = { kind: 'exception' as const, type: 'TypeError', route: 'POST /api/checkout', status: 500 };
    const a = makeSignature({ ...base, message: 'Reduce of empty array with no initial value', stack: posixStack }, POSIX_ROOT);
    const b = makeSignature({ ...base, message: 'Reduce of empty array with no initial value\r\n', stack: winStack }, WIN_ROOT);
    expect(b.frames).toEqual(a.frames);
    expect(b.hash).toBe(a.hash);
    expect(a.hash).toMatch(/^[0-9a-f]{16}$/);
    expect(sameFailure(a, b)).toBe(true);
  });
  it('different messages give different hashes', () => {
    const a = makeSignature({ kind: 'exception', type: 'TypeError', message: 'a is undefined', stack: posixStack }, POSIX_ROOT);
    const b = makeSignature({ kind: 'exception', type: 'TypeError', message: 'b is undefined', stack: posixStack }, POSIX_ROOT);
    expect(sameFailure(a, b)).toBe(false);
  });
});
```

`packages/core/test/case-store.test.ts` (use a fresh temporary directory per test):
- `stableStringify sorts keys and ends with a newline`: `stableStringify({ b: 1, a: { d: 2, c: 3 } })` equals `'{\n  "a": {\n    "c": 3,\n    "d": 2\n  },\n  "b": 1\n}\n'`.
- `create writes case.json and trace.json`: with `fixedClock(Date.UTC(2026, 11, 3, 15, 30, 12))` and `seededRng(42)`, the handle id matches `/^c-20261203-153012-[0-9a-f]{6}$/`, both files exist, `(await handle.meta()).status === 'recorded'`, and `(await store.list()).length === 1`.
- `case creation is deterministic`: the same clock and seed in two fresh directories give equal ids and byte-identical `case.json`.
- `get rejects unknown ids`: `store.get('nope')` rejects with `{ code: 'E_CASE_NOT_FOUND' }`.
- `readJson validates`: reading `{"schemaVersion":2}` with `CaseFileSchema` rejects with `{ code: 'E_SCHEMA' }`.

- [x] **Step 2: Run them and watch them fail**

Run: `pnpm test packages/core`
Expected: FAIL, imports such as `makeSignature` and `openCaseStore` are missing.

- [x] **Step 3: Implement the files listed under Produces**

`seededRng` is mulberry32; the id suffix is `Math.floor(rng.next() * 0x1000000).toString(16).padStart(6, '0')`. Use `node:crypto` `createHash('sha256')`.

- [x] **Step 4: Run the tests and the check**

Run: `pnpm test packages/core` then `pnpm check`
Expected: PASS.

- [x] **Step 5: Commit**

```bash
git add packages/core
git commit -m "feat(core): json, signatures, clock/rng and case store [P1.2]"
```

---

### Task 3: ShopZero demo app with the quantity-0 bug

**Files:**
- Create: `demo/shopzero/package.json` (`@pinpoint/demo-shopzero`, private, `express@5.3.0`, dev `@types/express`), `demo/shopzero/src/{app,main,store,catalog,checkout,shipping,errors}.ts`, `demo/shopzero/public/{index.html,app.js}`, `demo/shopzero/BUGS.md`
- Modify: root `package.json` script `"demo": "tsx demo/shopzero/src/main.ts --test-mode"`
- Test: `demo/shopzero/test/app.test.ts`

**Interfaces:**
- Consumes: nothing from Pinpoint (the app must not import Pinpoint packages, except the optional recorder passed in).
- Produces:
  - `type AppOptions = { testMode: boolean; fixed?: boolean; recorder?: { before: RequestHandler; after: ErrorRequestHandler } }`
  - `createApp(opts: AppOptions): Express`
  - `startShopZero(opts: AppOptions & { port?: number }): Promise<RunningApp>`, with `RunningApp = { url: string; close(): Promise<void> }`. It listens on `127.0.0.1`, and `url` is `http://127.0.0.1:<port>`.
  - `class HttpError extends Error { status: number; code: string }` in `errors.ts`
  - `checkout(store: Store, cartId: string, opts: { fixed: boolean }): { orderId: string; total: number; shipping: number }` in `checkout.ts`
  - `main.ts` flags: `--test-mode`, `--fixed`, `--record` (the recorder is wired in Task 4), `--port <n>` (default 3000).

Behaviour the tests pin:
- Catalog: `p1` Mug, price 499, weight 350; `p2` Notebook, 299, 200; `p3` Lamp, 1999, 1200.
- `POST /api/cart` → 201 `{ cartId }`, with ids `c1`, `c2`, … from a counter. `POST /api/cart/:cartId/items` `{ productId, qty }` → 200 cart (adding a product already in the cart adds to its quantity). `PATCH /api/cart/:cartId/items/:productId` `{ qty }` → 200 cart; quantity 0 is accepted and the item stays in the cart; an item not in the cart → 404 `{ error: 'ITEM_NOT_FOUND' }`. `POST /api/checkout` `{ cartId }` → 200 `{ orderId, total, shipping }`, with order ids `o1`, … from a counter.
- In `checkout`, both modes first reject a cart with no items at all with `HttpError(400, 'EMPTY_CART')`. Items with `qty > 0` are billable; shipping uses the heaviest billable item, found with `billable.reduce((a, b) => (b.weight > a.weight ? b : a))`, and `shippingFor(weightGrams, itemCount)`. With `fixed: true`, an empty billable list also throws `HttpError(400, 'EMPTY_CART')` before the reduce. Without it, a cart whose items all have quantity 0 makes the reduce throw `TypeError: Reduce of empty array with no initial value`. (The guard on the obvious empty case is what makes the quantity-0 step essential to the minimal recipe.)
- Middleware order: `express.json()`, `recorder.before`, routes, `recorder.after`, then the app's error handler (`HttpError` → its status and `{ error: code }`; anything else → 500 `{ error: 'INTERNAL' }`). No try/catch in routes.
- Test mode only: `POST /__pinpoint/reset` (clears the store and both counters, 204); `GET /api/slow?ms=<n>` (waits, then 200); `GET /api/flaky` (a module-level call counter that reset does **not** clear; odd-numbered calls throw `Error('flaky')`). Outside test mode these routes return 404.
- `public/` page: product buttons `data-testid="add-p1"` (and so on), quantity inputs `data-testid="qty-p1"` that send the PATCH on `change`, `data-testid="checkout-button"`, and `data-testid="status"`. The page creates a cart on load.
- `BUGS.md` holds the answer key (file, function, cause, fix) for the quantity-0 bug, plus placeholders for the bugs added in Phases 2–4. No comment in `src/` reveals the bug.

- [x] **Step 1: Write the failing tests** (`demo/shopzero/test/app.test.ts`; start a fresh app on port 0 in `beforeEach`, close it in `afterEach`; small helpers `post(url, path, body?)` and `patch(...)` return the parsed JSON)

```ts
it('checks out a normal cart', async () => {
  const { cartId } = await post(app.url, '/api/cart');
  await post(app.url, `/api/cart/${cartId}/items`, { productId: 'p1', qty: 2 });
  const res = await fetch(`${app.url}/api/checkout`, jsonInit('POST', { cartId }));
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ orderId: 'o1', total: 998 });
});
it('crashes when every item has quantity 0', async () => {
  const { cartId } = await post(app.url, '/api/cart');
  await post(app.url, `/api/cart/${cartId}/items`, { productId: 'p1', qty: 2 });
  await patch(app.url, `/api/cart/${cartId}/items/p1`, { qty: 0 });
  const res = await fetch(`${app.url}/api/checkout`, jsonInit('POST', { cartId }));
  expect(res.status).toBe(500);
  expect(await res.json()).toEqual({ error: 'INTERNAL' });
});
it('returns EMPTY_CART when started with fixed: true', async () => { /* same steps, app started with fixed: true */
  expect(res.status).toBe(400);
  expect(await res.json()).toEqual({ error: 'EMPTY_CART' });
});
it('rejects a cart with no items in both modes', async () => {
  const { cartId } = await post(app.url, '/api/cart');
  const res = await fetch(`${app.url}/api/checkout`, jsonInit('POST', { cartId }));
  expect(res.status).toBe(400);
  expect(await res.json()).toEqual({ error: 'EMPTY_CART' });
});
it('rejects a quantity change for an item that is not in the cart', async () => {
  const { cartId } = await post(app.url, '/api/cart');
  const res = await fetch(`${app.url}/api/cart/${cartId}/items/p1`, jsonInit('PATCH', { qty: 0 }));
  expect(res.status).toBe(404);
});
it('reset restarts the id counters', async () => {
  expect((await post(app.url, '/api/cart')).cartId).toBe('c1');
  await fetch(`${app.url}/__pinpoint/reset`, { method: 'POST' });
  expect((await post(app.url, '/api/cart')).cartId).toBe('c1');
});
it('has no test routes outside test mode', async () => { /* app started with testMode: false */
  expect((await fetch(`${other.url}/__pinpoint/reset`, { method: 'POST' })).status).toBe(404);
});
```

- [x] **Step 2: Run and watch them fail**

Run: `pnpm install` then `pnpm test demo/shopzero`
Expected: FAIL, `../src/app` is missing.

- [x] **Step 3: Implement the app as specified above**

- [x] **Step 4: Run the tests, the check, and the app by hand**

Run: `pnpm test demo/shopzero`, then `pnpm check`, then `pnpm demo` and open http://127.0.0.1:3000.
Expected: PASS; the page lists three products, and setting the only item to 0 then checking out shows an error.

- [x] **Step 5: Commit**

```bash
git add demo package.json pnpm-lock.yaml
git commit -m "feat(demo): ShopZero with test-mode hooks [P1.3]"
```

---

### Task 4: HTTP recorder middleware and templatize

First step: `/reuse-first producer-consumer`. The registry decision is `reimplement`; cite RESTler in the `templatize.ts` header.

**Files:**
- Create: `packages/recorder/package.json` (`@pinpoint/recorder`, deps `@pinpoint/core`, `express@5.3.0` as a peer), `packages/recorder/src/{index,express,templatize,session-log}.ts`
- Modify: `demo/shopzero/src/main.ts` (`--record` creates `openCaseStore('<cwd>/.pinpoint')` and passes `pinpointRecorder(...)`)
- Test: `packages/recorder/test/templatize.test.ts`, `packages/recorder/test/express.test.ts`

**Interfaces:**
- Consumes: `openCaseStore`, `CaseStore`, `makeSignature`, `Clock`, `systemClock`, `Trace`, `HttpStep`, `FailureSignature` (Tasks 1–2); `startShopZero`, `AppOptions` (Task 3).
- Produces:
  - `type RecordedHttp = { id: string; t: number; method: HttpStep['method']; path: string; body?: unknown; response: { status: number; body?: unknown } }`
  - `templatize(recorded: readonly RecordedHttp[]): { steps: HttpStep[]; deps: Record<string, string[]> }`
  - `type RecorderOptions = { store: CaseStore; projectRoot: string; appName: string; testMode: boolean; clock?: Clock; shouldRecord?: (path: string) => boolean }` (the default records paths starting with `/api/`)
  - `pinpointRecorder(opts: RecorderOptions): { before: RequestHandler; after: ErrorRequestHandler; lastFailure(): FailureSignature | undefined }`

`templatize` rules (the tests pin them):
1. A value is **bound** at its first appearance as a top-level key matching `/^(id|[a-z][A-Za-z0-9]*Id)$/` in the 2xx response body of a `POST` or `PUT`. Strings always qualify; numbers qualify only at such keys. A value that is already bound is not rebound.
2. The variable name is the key; if that name is taken by another value, use `key_2`, `key_3`, and so on. The step gets `binds: { [var]: '/<key>' }`.
3. In later requests, a path segment equal to a bound string becomes `{{var}}`. A body leaf equal to a bound value becomes the string `"{{var}}"` (for numbers, only at id-pattern keys). The step gets a sorted `uses`.
4. `deps[stepId]` lists the binding steps of everything in `uses`, in step order. `GET` responses never bind (catalog ids are static).

`pinpointRecorder` behaviour:
- The session comes from the `x-pinpoint-session` header (default `default`). Each recorded request becomes one `RecordedHttp`; the response body is captured by wrapping `res.json`, and the step is completed on the response's `finish` event.
- `after(err, req, res, next)` builds `makeSignature({ kind: 'exception', type: err.name, message: err.message, stack: err.stack, route: `${req.method} ${req.baseUrl}${req.route?.path ?? req.path}`, status: 500 }, projectRoot)`, marks the request, stores it as `lastFailure`, and calls `next(err)`.
- When a marked request finishes: if the `x-pinpoint-replay: 1` header is absent, templatize the session's steps so far and `store.create(trace, signature)` with `trace.failure` set. With the header, no case is created.
- Test mode only: `GET /__pinpoint/last-failure` → 200 with the signature, or 204. `POST /__pinpoint/reset` clears `lastFailure` and all session logs, then calls `next()` so the app resets too.

- [x] **Step 1: Write the failing tests**

`packages/recorder/test/templatize.test.ts`:

```ts
const recorded: RecordedHttp[] = [
  { id: 's0001', t: 0, method: 'GET', path: '/api/products', response: { status: 200, body: [{ id: 'p1' }] } },
  { id: 's0002', t: 10, method: 'POST', path: '/api/cart', response: { status: 201, body: { cartId: 'c1' } } },
  { id: 's0003', t: 20, method: 'POST', path: '/api/cart/c1/items', body: { productId: 'p1', qty: 2 },
    response: { status: 200, body: { cartId: 'c1', items: [] } } },
  { id: 's0004', t: 30, method: 'POST', path: '/api/cart', response: { status: 201, body: { cartId: 'c2' } } },
  { id: 's0005', t: 40, method: 'PATCH', path: '/api/cart/c2/items/p1', body: { qty: 0 },
    response: { status: 200, body: { cartId: 'c2', items: [] } } },
  { id: 's0006', t: 50, method: 'POST', path: '/api/checkout', body: { cartId: 'c2' },
    response: { status: 500, body: { error: 'INTERNAL' } } },
];

it('two carts get two variables', () => {
  const { steps, deps } = templatize(recorded);
  expect(steps[1]?.binds).toEqual({ cartId: '/cartId' });
  expect(steps[2]?.path).toBe('/api/cart/{{cartId}}/items');
  expect(steps[3]?.binds).toEqual({ cartId_2: '/cartId' });
  expect(steps[4]?.path).toBe('/api/cart/{{cartId_2}}/items/p1');
  expect(steps[5]?.body).toEqual({ cartId: '{{cartId_2}}' });
  expect(deps).toEqual({ s0003: ['s0002'], s0005: ['s0004'], s0006: ['s0004'] });
});
it('does not bind from GET responses or rebind echoed ids', () => {
  const { steps } = templatize(recorded);
  expect(steps[0]?.binds).toBeUndefined();
  expect(steps[2]?.binds).toBeUndefined();
  expect(steps[2]?.body).toEqual({ productId: 'p1', qty: 2 });
});
```

`packages/recorder/test/express.test.ts` (ShopZero with the recorder, store in a temp dir, `projectRoot` = the repo root from `new URL('../../../', import.meta.url)`):
- `records a failing session as a case`: send the four quantity-0 requests with `x-pinpoint-session: sess-1`. Then `(await store.list()).length === 1`; the trace has 4 steps; `trace.failure.route === 'POST /api/checkout'`; `trace.failure.type === 'TypeError'`; `trace.failure.frames[0] === 'demo/shopzero/src/checkout.ts:checkout'`; `trace.steps[3].body` equals `{ cartId: '{{cartId}}' }`.
- `replays do not create cases`: the same requests with `x-pinpoint-replay: 1` create no case, and `GET /__pinpoint/last-failure` returns 200 with the same `hash`.
- `reset clears the last failure`: after `POST /__pinpoint/reset`, `GET /__pinpoint/last-failure` returns 204.
- `static files are not recorded`: `GET /` adds no step to the session.

- [x] **Step 2: Run and watch them fail**

Run: `pnpm install` then `pnpm test packages/recorder`
Expected: FAIL, `templatize` and `pinpointRecorder` are missing.

- [x] **Step 3: Implement `templatize`, the session log and `pinpointRecorder` per the rules above; wire `--record` in ShopZero's `main.ts`**

- [x] **Step 4: Run the tests and the check**

Run: `pnpm test packages/recorder` then `pnpm check`
Expected: PASS.

- [x] **Step 5: Commit and update the registry entry `producer-consumer` (status `reimplemented`)**

```bash
git add packages/recorder demo research/registry.yaml pnpm-lock.yaml
git commit -m "feat(recorder): express middleware and templatize [P1.4]"
```

---

### Task 5: HTTP replayer and oracle

**Files:**
- Create: `packages/replay/package.json` (`@pinpoint/replay`), `packages/replay/src/{index,target,http-runner,oracle,tester}.ts`
- Test: `packages/replay/test/{http-runner,oracle,tester}.test.ts`

**Interfaces:**
- Consumes: `Trace`, `HttpStep`, `Verdict`, `RunRecord`, `FailureSignature`, `sameFailure`, `Clock`, `systemClock`, `PinpointError` (core); `startShopZero` and `pinpointRecorder` in tests.
- Produces:
  - `interface Target { readonly baseUrl: string; reset(): Promise<void>; lastFailure(): Promise<FailureSignature | undefined> }`, `httpTarget(baseUrl: string): Target` (reset → `POST /__pinpoint/reset`; lastFailure → `GET /__pinpoint/last-failure`)
  - `type RunOptions = { timeoutMs: number; clock?: Clock }`
  - `type RunOutcome = { completed: boolean; unboundVar?: string; timedOut?: boolean; failure?: FailureSignature; statuses: Record<string, number>; durationMs: number }`
  - `runSteps(steps: readonly HttpStep[], target: Target, opts: RunOptions): Promise<RunOutcome>`: substitutes `{{var}}` from earlier `binds` (a whole-leaf placeholder restores the bound value's JSON type); stops before a step that uses an unbound variable (`completed: false, unboundVar`); aborts a request after `timeoutMs` (`completed: false, timedOut: true`); sends `x-pinpoint-replay: 1` on every request; reads `target.lastFailure()` at the end.
  - `judge(outcome: RunOutcome, expected: FailureSignature): Verdict`: timed out → `FAIL` if `expected.kind === 'timeout'`, else `UNRESOLVED`; unbound variable → `UNRESOLVED`; a failure with `sameFailure` → `FAIL`; a different failure → `UNRESOLVED`; otherwise `PASS`.
  - `type TesterOptions = { repeats?: number; timeoutMs?: number; clock?: Clock; skip?: (stepIds: readonly string[]) => string | undefined }` (defaults: repeats 1, timeoutMs 5000)
  - `interface Tester { test(stepIds: readonly string[]): Promise<Verdict>; readonly runs: RunRecord[]; readonly requested: number; readonly replays: number }`
  - `makeTester(trace: Trace, target: Target, opts?: TesterOptions): Tester`: keeps original step order; `skip` returning a reason gives `UNRESOLVED` without a replay (recorded with that `reason` and `durationMs: 0`); otherwise reset → run → judge, `repeats` times; all FAIL → `FAIL`, all PASS → `PASS`, a mix → `UNRESOLVED` with `flaky: true`. Run ids are `r0001`, `r0002`, … `requested` counts calls to `test`; `replays` counts runs actually executed (repeats included).

- [x] **Step 1: Write the failing tests** (ShopZero in test mode with the recorder, store in a temp dir; `trace` is `packages/core/test/fixtures/trace.valid.json` with `failure` taken from a first real failing run)

```ts
it('the full recipe fails', async () => {
  expect(await tester.test(['s0001', 's0002', 's0003', 's0004'])).toBe('FAIL');
});
it('without the quantity change it passes', async () => {
  expect(await tester.test(['s0001', 's0002', 's0004'])).toBe('PASS');
});
it('without the cart it is unresolved and sends nothing', async () => {
  const outcome = await runSteps(stepsOf(trace, ['s0002', 's0003', 's0004']), target, { timeoutMs: 2000 });
  expect(outcome).toMatchObject({ completed: false, unboundVar: 'cartId', statuses: {} });
  expect(await tester.test(['s0002', 's0003', 's0004'])).toBe('UNRESOLVED');
  expect(tester.runs.at(-1)?.reason).toBe('unbound:cartId');
});
it('runSteps: the second cart binds even when the first is removed', async () => {
  // twoCartTrace = templatize() of the Task 4 fixture plus one step, s0005, that adds p1 to the second
  // cart (renumbering PATCH and checkout to s0006 and s0007), with failure from a real run. Without
  // s0005, ShopZero answers the PATCH with 404 ITEM_NOT_FOUND and the checkout with 400, so nothing fails.
  expect(await twoCartTester.test(['s0004', 's0005', 's0006', 's0007'])).toBe('FAIL');
});
it('runSteps: a slow step times out and is UNRESOLVED', async () => {
  const slow: HttpStep = { id: 's0001', kind: 'http', t: 0, method: 'GET', path: '/api/slow?ms=2000' };
  const outcome = await runSteps([slow], target, { timeoutMs: 200 });
  expect(outcome.timedOut).toBe(true);
  expect(judge(outcome, signature)).toBe('UNRESOLVED');
  expect(judge(outcome, { ...signature, kind: 'timeout' })).toBe('FAIL');
});
it('tester: a flaky endpoint is UNRESOLVED and flagged flaky', async () => {
  // flakyTrace: one step GET /api/flaky; failure taken from one failing call
  const flaky = makeTester(flakyTrace, target, { repeats: 3 });
  expect(await flaky.test(['s0001'])).toBe('UNRESOLVED');
  expect(flaky.runs.at(-1)?.flaky).toBe(true);
  expect(flaky.replays).toBe(3);
});
it('skip avoids a replay', async () => {
  const t = makeTester(trace, target, { skip: (ids) => (ids.includes('s0001') ? undefined : 'deps:s0002<-s0001') });
  expect(await t.test(['s0002'])).toBe('UNRESOLVED');
  expect(t.replays).toBe(0);
  expect(t.requested).toBe(1);
});
```

`oracle.test.ts` covers `judge` as a pure function for each row of its rules (5 cases).

- [x] **Step 2: Run and watch them fail**

Run: `pnpm install` then `pnpm test packages/replay`
Expected: FAIL, modules are missing.

- [x] **Step 3: Implement `target.ts`, `http-runner.ts`, `oracle.ts` and `tester.ts` per the Produces block** (use `fetch` with an `AbortSignal.timeout(timeoutMs)` per request)

- [x] **Step 4: Run the tests and the check**

Run: `pnpm test packages/replay` then `pnpm check`
Expected: PASS.

- [x] **Step 5: Commit**

```bash
git add packages/replay pnpm-lock.yaml
git commit -m "feat(replay): http runner, oracle and tester [P1.5]"
```

---

### Task 6: ddmin, ported from The Debugging Book with parity vectors

First step: `/reuse-first ddmin`. The registry already holds the decision (`port`) and the vectors (`bench/parity/ddmin/vectors.json`, generated with debuggingbook 1.3.2). Set the entry's status to `spiking` while you work.

**Files:**
- Create: `packages/shrink/package.json` (`@pinpoint/shrink`), `packages/shrink/src/{index,ddmin}.ts`
- Modify: `research/registry.yaml` (entry `ddmin`: status `ported`, plus a spike-log line), `THIRD_PARTY_NOTICES.md` (debuggingbook, MIT, packages/shrink, port)
- Test: `packages/shrink/test/ddmin.test.ts`

**Interfaces:**
- Consumes: `Verdict`, `PinpointError`, `seededRng` (core).
- Produces: `ddmin<T>(items: readonly T[], test: (subset: readonly T[]) => Promise<Verdict>, opts?: { cache?: boolean; key?: (subset: readonly T[]) => string }): Promise<{ result: T[]; tests: number; cacheHits: number }>`. `cache` defaults to `true`; the default `key` is `JSON.stringify(subset)`. `tests` counts real calls to `test`, including the initial check of the full input. When the full input returns `PASS`, it throws `PinpointError` with code `E_PASSING_INPUT`.

Reference to port line by line (debuggingbook 1.3.2, `DeltaDebugger.ddmin`, MIT, © CISPA, Saarland University, authors and contributors):

```python
def ddmin(test, inp, *test_args):
    assert test(inp, *test_args) != PASS
    n = 2     # Initial granularity
    while len(inp) >= 2:
        start = 0
        subset_length = int(len(inp) / n)
        some_complement_is_failing = False
        while start < len(inp):
            complement = (inp[:int(start)] + inp[int(start + subset_length):])
            if test(complement, *test_args) == FAIL:
                inp = complement
                n = max(n - 1, 2)
                some_complement_is_failing = True
                break
            start += subset_length
        if not some_complement_is_failing:
            if n == len(inp):
                break
            n = min(n * 2, len(inp))
    return inp
```

The file header of `ddmin.ts` cites Zeller and Hildebrandt (TSE 2002), the debuggingbook repository and version, and the MIT license.

- [x] **Step 1: Write the failing tests** (`packages/shrink/test/ddmin.test.ts`)

```ts
import vectors from '../../../bench/parity/ddmin/vectors.json';

type Vec = (typeof vectors.vectors)[number];
const makeTest = (v: Vec, calls: { n: number }) => async (subset: readonly number[]): Promise<Verdict> => {
  calls.n += 1;
  const s = new Set(subset);
  if (!v.requires.every((r) => s.has(r))) return 'UNRESOLVED';
  return v.all.every((a) => s.has(a)) ? 'FAIL' : 'PASS';
};
const range = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

describe('ddmin parity with debuggingbook 1.3.2', () => {
  for (const v of vectors.vectors) {
    it(`${v.name}: same result and same test count with the cache off`, async () => {
      const calls = { n: 0 };
      const out = await ddmin(range(v.n), makeTest(v, calls), { cache: false });
      expect(out.result).toEqual(v.result);
      expect(out.tests).toBe(v.tests);
      expect(calls.n).toBe(v.tests);
    });
    it(`${v.name}: same result with the cache on, never more tests`, async () => {
      const out = await ddmin(range(v.n), makeTest(v, { n: 0 }));
      expect(out.result).toEqual(v.result);
      expect(out.tests).toBeLessThanOrEqual(v.tests);
    });
  }
});
it('rejects an input that already passes', async () => {
  await expect(ddmin([1, 2, 3], async () => 'PASS')).rejects.toMatchObject({ code: 'E_PASSING_INPUT' });
});
it('results are 1-minimal on 50 seeded random cases', async () => {
  // seededRng(7): n in 2..40, 1-3 causes, 0-1 required items; for every element of the result,
  // removing it must make the test return something other than 'FAIL'
});
```

- [x] **Step 2: Run and watch them fail**

Run: `pnpm test packages/shrink`
Expected: FAIL, `../src/ddmin` is missing.

- [x] **Step 3: Port `ddmin` into `packages/shrink/src/ddmin.ts`** (async test calls; the cache is a `Map<string, Verdict>` that is consulted only when `cache` is true)

- [x] **Step 4: Run the tests and the check**

Run: `pnpm test packages/shrink` then `pnpm check`
Expected: PASS. For example, `large-two-causes` makes exactly 56 calls with the cache off.

- [x] **Step 5: Commit (registry and notices in the same commit)**

```bash
git add packages/shrink research/registry.yaml THIRD_PARTY_NOTICES.md
git commit -m "reuse(ddmin): port debuggingbook ddmin with parity vectors [P1.6]"
```

---

### Task 7: shrinkCase with a dependency pre-check

**Files:**
- Create: `packages/shrink/src/{dependency,shrink-case}.ts`
- Test: `packages/shrink/test/dependency.test.ts`, `packages/shrink/test/shrink-case.test.ts`

**Interfaces:**
- Consumes: `ddmin` (Task 6); `makeTester`, `Target`, `Tester` (Task 5); `CaseHandle`, `TraceSchema`, `MinimalRecipe`, `RunRecord`, `writeJson`, `Clock`, `PinpointError` (core).
- Produces:
  - `violatesDeps(stepIds: readonly string[], deps: Record<string, string[]>): string | undefined`: returns the first violation as `deps:<consumer><-<producer>`, checking steps in the given order and producers in listed order.
  - `type ShrinkOptions = { repeats?: number; timeoutMs?: number; budgetMs?: number; clock?: Clock }`
  - `type ShrinkResult = { recipe: MinimalRecipe; runs: RunRecord[]; requested: number; replays: number }`
  - `shrinkCase(handle: CaseHandle, target: Target, opts?: ShrinkOptions): Promise<ShrinkResult>`: reads `trace.json`; first runs the full trace and throws `PinpointError('E_NOT_REPRODUCED')` unless it fails (status then becomes `reproduced`); runs `ddmin` over step ids with `skip: (ids) => violatesDeps(ids, trace.deps)`; tracks the smallest failing subset seen; when `budgetMs` passes (measured with the injected clock), stops and returns that subset with `partial: true`; writes `minimal.json` and `runs/<runId>.json`; sets the status to `shrunk`.

- [x] **Step 1: Write the failing tests**

`dependency.test.ts`:

```ts
const deps = { s0002: ['s0001'], s0003: ['s0001'], s0004: ['s0001'] };
it('flags a consumer without its producer', () => {
  expect(violatesDeps(['s0002', 's0004'], deps)).toBe('deps:s0002<-s0001');
});
it('accepts a closed set', () => {
  expect(violatesDeps(['s0001', 's0004'], deps)).toBeUndefined();
});
```

`shrink-case.test.ts` (ShopZero and the recorder; helper `recordPaddedSession(app, store)` sends, in order: 3× `GET /api/products`, a first cart with `p2` (qty 1), `p3` (qty 2) and a quantity change of `p2` to 3, then the bug cart: create it, add `p1` qty 2, change `p1` to 0, 2× `GET /api/products`, checkout of the bug cart. That is 13 steps.)

```ts
it('shrinks the padded session to the four bug steps', async () => {
  const handle = await recordPaddedSession(app, store);
  const result = await shrinkCase(handle, httpTarget(app.url));
  const lines = result.recipe.steps.map((s) => (s.kind === 'http' ? `${s.method} ${s.path}` : s.id));
  expect(lines).toEqual([
    'POST /api/cart',
    'POST /api/cart/{{cartId_2}}/items',
    'PATCH /api/cart/{{cartId_2}}/items/p1',
    'POST /api/checkout',
  ]);
  expect(result.recipe.from).toBe(13);
  expect(result.replays).toBeLessThan(result.requested);
  expect((await handle.meta()).status).toBe('shrunk');
});
it('is deterministic', async () => { /* shrink two recordings of the same session: byte-identical minimal.json */ });
it('returns a partial recipe when the budget runs out', async () => {
  const result = await shrinkCase(handle, httpTarget(app.url), { budgetMs: 1, clock: fixedClock(0, 10) });
  expect(result.recipe.partial).toBe(true);
});
it('refuses a case that no longer fails', async () => { /* shrink against an app started with fixed: true */
  await expect(shrinkCase(handle, httpTarget(fixedApp.url))).rejects.toMatchObject({ code: 'E_NOT_REPRODUCED' });
});
```

- [x] **Step 2: Run and watch them fail**

Run: `pnpm test packages/shrink`
Expected: FAIL, `violatesDeps` and `shrinkCase` are missing.

- [x] **Step 3: Implement `dependency.ts` and `shrink-case.ts` per the Produces block**

- [x] **Step 4: Run the tests and the check**

Run: `pnpm test packages/shrink` then `pnpm check`
Expected: PASS.

- [x] **Step 5: Commit**

```bash
git add packages/shrink
git commit -m "feat(shrink): shrinkCase with dependency pre-check and budget [P1.7]"
```

---

### Task 8: HTTP regression-test export

**Files:**
- Create: `packages/report/package.json` (`@pinpoint/report`), `packages/report/src/{index,export-http-test,write-repro}.ts`
- Test: `packages/report/test/export-http-test.test.ts`, `packages/report/test/__snapshots__/repro.qty0.test.ts.snap`

**Interfaces:**
- Consumes: `MinimalRecipe`, `FailureSignature`, `CaseHandle`, `MinimalRecipeSchema`, `TraceSchema` (core).
- Produces:
  - `exportHttpTest(recipe: MinimalRecipe, opts: { caseId: string; signature: FailureSignature }): string`. The generated file imports only `vitest`. Its first comment line is `// Generated by Pinpoint from case <caseId>. Re-export instead of editing.` and its second names the failure (`<type>: <message> at <frames[0]> (<route>)`). It reads `PINPOINT_BASE_URL` (default `http://127.0.0.1:3000`), posts to `/__pinpoint/reset` and ignores a 404, sends the steps in order while binding variables, and ends with `expect(statuses.filter((s) => s >= 500)).toEqual([])`. Body keys matching `/pass(word)?|secret|token|api[-_]?key/i` are emitted as `secret('PINPOINT_SECRET_<KEY_UPPER>')`, a helper that throws when the variable is unset.
  - `writeRepro(handle: CaseHandle, kind: 'http' | 'playwright'): Promise<string>`: writes `repro.test.ts` (or `repro.spec.ts` from Task 10) into the case folder and returns its path.

- [x] **Step 1: Write the failing tests**

```ts
it('matches the snapshot for the quantity-0 recipe', async () => {
  await expect(exportHttpTest(qty0Recipe, { caseId: 'c-test', signature }))
    .toMatchFileSnapshot('./__snapshots__/repro.qty0.test.ts.snap');
});
it('exportHttpTest: secret fields become env lookups', () => {
  const code = exportHttpTest(loginRecipe, { caseId: 'c-login', signature }); // body { email: 'a@b.c', password: 'hunter2' }
  expect(code).not.toContain('hunter2');
  expect(code).toContain("secret('PINPOINT_SECRET_PASSWORD')");
});
it('the exported test fails on the buggy app and passes on the fixed one', async () => {
  // case folder inside the repo (.pinpoint/test-tmp/<id>) so the import of 'vitest' resolves;
  // spawn process.execPath with <vitest package dir>/vitest.mjs run --root <caseDir>, env PINPOINT_BASE_URL
  expect(await runExported(caseDir, buggy.url)).not.toBe(0);
  expect(await runExported(caseDir, fixed.url)).toBe(0);
});
```

- [x] **Step 2: Run and watch them fail**

Run: `pnpm test packages/report`
Expected: FAIL, `exportHttpTest` is missing. (On the first green run, Vitest writes the snapshot; review it by eye before committing.)

- [x] **Step 3: Implement `export-http-test.ts` and `write-repro.ts`**

- [x] **Step 4: Run the tests and the check**

Run: `pnpm test packages/report` then `pnpm check`
Expected: PASS.

- [x] **Step 5: Commit**

```bash
git add packages/report
git commit -m "feat(report): export minimal recipes as vitest regression tests [P1.8]"
```

---

### Task 9: CLI: cases, show, shrink, export

**Files:**
- Create: `packages/cli/package.json` (`@pinpoint/cli`), `packages/cli/src/{main,bin}.ts`, `packages/cli/src/commands/{cases,show,shrink,export}.ts`
- Modify: root `package.json` script `"pinpoint": "tsx packages/cli/src/bin.ts"`
- Test: `packages/cli/test/cli.test.ts`

**Interfaces:**
- Consumes: `openCaseStore`, `systemClock` (core); `httpTarget` (replay); `shrinkCase` (shrink); `writeRepro` (report).
- Produces: `type CliIO = { stdout: { write(s: string): void }; stderr: { write(s: string): void }; cwd: string }`; `main(argv: readonly string[], io: CliIO): Promise<number>` (exit codes: 0 success, 1 runtime error printed as `<code>: <message>`, 2 usage error). Arguments are parsed with `node:util` `parseArgs`, with no dependency. The case store is `<cwd>/.pinpoint`. `bin.ts` sets `process.exitCode` from `main(process.argv.slice(2), …)`.

Output formats the tests pin:
- `cases`: a header line `ID\tSTATUS\tSTEPS\tSIGNATURE`, then one line per case, newest first: `<id>\t<status>\t<step count>\t<type>: <message>`.
- `show <id>`: `id`, `status`, `steps`, `signature`, `frames` lines as `key: value`.
- `shrink <id> --base-url <url> [--repeats N] [--budget-ms N]`: `shrunk <id>: <k> steps (from <n>) in <replays> replays`.
- `export <id> [--kind http]`: the written path.
- Anything else: stderr `usage: pinpoint <cases|show|shrink|export> ...`, exit code 2.

- [x] **Step 1: Write the failing tests** (temp working directory holding a case recorded as in Task 7; capture output with string buffers)

```ts
it('lists cases', async () => {
  expect(await main(['cases'], io)).toBe(0);
  const [header, row] = out().trim().split('\n');
  expect(header).toBe('ID\tSTATUS\tSTEPS\tSIGNATURE');
  expect(row).toMatch(/^c-\S+\trecorded\t13\tTypeError: Reduce of empty array with no initial value$/);
});
it('shrinks a case', async () => {
  expect(await main(['shrink', id, '--base-url', app.url], io)).toBe(0);
  expect(out()).toMatch(/^shrunk c-\S+: 4 steps \(from 13\) in \d+ replays$/m);
});
it('exports a regression test', async () => {
  expect(await main(['export', id], io)).toBe(0);
  expect(out().trim()).toMatch(/repro\.test\.ts$/);
});
it('rejects unknown commands with usage', async () => {
  expect(await main(['nope'], io)).toBe(2);
  expect(err()).toMatch(/^usage: pinpoint <cases\|show\|shrink\|export>/);
});
it('reports unknown cases', async () => {
  expect(await main(['show', 'missing'], io)).toBe(1);
  expect(err()).toContain('E_CASE_NOT_FOUND');
});
```

- [x] **Step 2: Run and watch them fail**

Run: `pnpm install` then `pnpm test packages/cli`
Expected: FAIL, `../src/main` is missing.

- [x] **Step 3: Implement `main.ts`, `bin.ts` and the four commands**

- [x] **Step 4: Run the tests, the check, and the CLI by hand**

Run: `pnpm test packages/cli`, `pnpm check`; then `pnpm demo --record` in one terminal, reproduce the bug in the browser, and in another terminal run `pnpm pinpoint cases` and `pnpm pinpoint shrink <id> --base-url http://127.0.0.1:3000`.
Expected: PASS, and the manual run prints `shrunk … 4 steps`.

- [x] **Step 5: Commit**

```bash
git add packages/cli package.json pnpm-lock.yaml
git commit -m "feat(cli): cases, show, shrink and export [P1.9]"
```

---

### Task 10: UI mode: browser recorder, Playwright replay and Playwright export

First step: `/reuse-first ui-replay`. The decision is `use` Playwright; record the pinned version.

**Files:**
- Create: `packages/recorder/browser/recorder.js` (plain ES module, no build), `packages/replay/src/ui-runner.ts`, `packages/report/src/export-playwright-test.ts`
- Modify: `packages/recorder/src/express.ts` (test mode: serve `GET /__pinpoint/recorder.js`, accept `POST /__pinpoint/ui-events`), `packages/replay/src/tester.ts` (`mode`), `packages/shrink/src/shrink-case.ts` (`mode`, UI target), `packages/report/src/write-repro.ts` (`'playwright'`), `demo/shopzero/src/app.ts` (in test mode with a recorder, serve `index.html` with `<script type="module" src="/__pinpoint/recorder.js"></script>` inserted before `</body>`), the root `package.json` (exact `playwright@1.65.2` and `@playwright/test@1.65.2`), and CI (`pnpm exec playwright install --with-deps chromium`)
- Test: `packages/replay/test/ui-runner.test.ts`, `packages/report/test/export-playwright-test.test.ts`

**Interfaces:**
- Consumes: Tasks 4–9.
- Produces:
  - Browser recorder: posts `{ action, target?, value? }` to `/__pinpoint/ui-events` for `click` on the closest `[data-testid]` element (`target: 'testid=<id>'`), `change` on inputs (`fill` with the value), and page load (`goto` with `location.pathname`). The session id comes from the `pinpointSession` query parameter or `localStorage`. It patches `window.fetch` so API calls carry `x-pinpoint-session`.
  - The recorder middleware appends each UI event as a `UiStep`, so the case trace interleaves UI and HTTP steps in time order.
  - `type UiTarget = Target & { newPage(): Promise<Page> }`, `uiTarget(baseUrl: string, browser: Browser): UiTarget` (a fresh browser context per run, with `page.clock.install({ time: new Date('2026-01-01T00:00:00Z') })`)
  - `runUiSteps(steps: readonly UiStep[], target: UiTarget, opts: RunOptions): Promise<RunOutcome>`: `goto` → `page.goto(baseUrl + value)`; `click` → `page.getByTestId(id).click({ timeout })`; `fill` → `fill(value)` then `dispatchEvent('change')`; a missing locator stops the run with `completed: false` and reason `locator:<target>`; it waits for `networkidle` before reading `lastFailure()`.
  - `makeTester(trace, target, { ...opts, mode: 'http' | 'ui' })`: in UI mode the items are the trace's UI steps only. `shrinkCase(handle, target, { ...opts, mode })` defaults to `'ui'` when the trace has UI steps.
  - `exportPlaywrightTest(recipe: MinimalRecipe, opts: { caseId: string; signature: FailureSignature }): string`: a `@playwright/test` file that resets, collects responses with status ≥ 500 through `page.on('response')`, replays the steps with `getByTestId`, waits for `networkidle`, and asserts that the collected list is `[]`.

- [x] **Step 1: Write the failing tests**

```ts
it('records UI steps into the case', async () => {
  await page.goto(`${app.url}/?pinpointSession=ui-1`);
  await page.getByTestId('add-p1').click();
  await page.getByTestId('qty-p1').fill('0');
  await page.getByTestId('qty-p1').dispatchEvent('change');
  await page.getByTestId('checkout-button').click();
  const trace = await onlyCaseTrace(store);
  expect(trace.steps.filter((s) => s.kind === 'ui').map((s) => `${s.action} ${s.target ?? s.value}`)).toEqual([
    'goto /', 'click testid=add-p1', 'fill testid=qty-p1', 'click testid=checkout-button',
  ]);
});
it('replays UI steps: full FAIL, without fill PASS, without add UNRESOLVED', async () => {
  expect(await uiTester.test(allUiIds)).toBe('FAIL');
  expect(await uiTester.test(withoutFill)).toBe('PASS');
  expect(await uiTester.test(withoutAdd)).toBe('UNRESOLVED');
  expect(uiTester.runs.at(-1)?.reason).toBe('locator:testid=qty-p1');
});
it('the exported Playwright test fails on buggy and passes on fixed', async () => {
  // spawn process.execPath with <@playwright/test dir>/cli.js test repro.spec.ts, cwd = case folder
});
```

- [x] **Step 2: Run and watch them fail**

Run: `pnpm install`, `pnpm exec playwright install chromium`, then `pnpm test packages/replay packages/report`
Expected: FAIL, `runUiSteps` and `exportPlaywrightTest` are missing.

- [x] **Step 3: Implement the recorder script, the middleware routes, the UI runner, the tester mode and the exporter**

- [x] **Step 4: Run the tests and the check**

Run: `pnpm test packages/replay packages/report` then `pnpm check`
Expected: PASS.

- [x] **Step 5: Commit**

```bash
git add -A
git commit -m "feat(replay): UI mode with browser recorder and Playwright export [P1.10]"
```

---

### Task 11: Gate M1 end-to-end test

**Files:**
- Create: `vitest.e2e.config.ts` (project `spine`: `include ['e2e/spine.e2e.test.ts']`, `testTimeout` 600000, `hookTimeout` 120000), `e2e/spine.e2e.test.ts`, `e2e/helpers/session.ts`, `e2e/helpers/spawn.ts`
- Modify: root `package.json` script `"e2e": "vitest run --config vitest.e2e.config.ts"`; CI gets an `e2e` job on both OSes
- Test: the e2e file itself

**Interfaces:**
- Consumes: everything above.
- Produces: `scriptedHttpSession(baseUrl: string, sessionId: string, rng: Rng, length: number): Promise<number>` (sends at least `length` random but valid requests: product listings, new carts, adds of quantity 1–3 to existing carts, quantity changes to 1–3 for items that exist; then, in one cart, adds `p1`, sets every item of that cart to 0 and checks it out; returns the number of requests); `scriptedUiSession(page: Page, rng: Rng, length: number): Promise<number>` (the same idea through the page: one `goto`, product clicks and quantity changes, then every item to 0 and a checkout click); `runNode(args: string[], opts: { cwd: string; env: Record<string, string> }): Promise<number>` (spawns `process.execPath`, returns the exit code).

- [x] **Step 1: Write the failing e2e tests**

```ts
it('M1 (HTTP): a 60-request session shrinks to a short, working regression test', async () => {
  const requests = await scriptedHttpSession(app.url, 'e2e-http', seededRng(7), 60);
  expect(requests).toBeGreaterThanOrEqual(60);
  const handle = await onlyCase(store);
  const result = await shrinkCase(handle, httpTarget(app.url));
  expect(result.recipe.steps.length).toBeLessThanOrEqual(5);
  expect(result.recipe.steps.some((s) => s.kind === 'http' && s.method === 'PATCH')).toBe(true);
  expect(result.recipe.steps.at(-1)).toMatchObject({ method: 'POST', path: '/api/checkout' });
  const file = await writeRepro(handle, 'http');
  expect(await runExported(file, buggy.url)).not.toBe(0);
  expect(await runExported(file, fixed.url)).toBe(0);
  console.info(`M1 http: ${requests} requests -> ${result.recipe.steps.length} steps in ${result.replays} replays`);
});
it('M1 (UI): a 60-action session shrinks to a short Playwright test', async () => {
  const actions = await scriptedUiSession(page, seededRng(11), 60);
  expect(actions).toBeGreaterThanOrEqual(60);
  const handle = await onlyCase(store);
  const result = await shrinkCase(handle, uiTarget(app.url, browser), { mode: 'ui' });
  const ui = result.recipe.steps.filter((s) => s.kind === 'ui');
  expect(ui.length).toBeLessThanOrEqual(5);
  expect(ui.some((s) => s.action === 'fill' && s.value === '0')).toBe(true);
  expect(ui.at(-1)?.target).toBe('testid=checkout-button');
  const file = await writeRepro(handle, 'playwright');
  expect(await runExported(file, buggy.url)).not.toBe(0);
  expect(await runExported(file, fixed.url)).toBe(0);
  console.info(`M1 ui: ${actions} actions -> ${ui.length} steps in ${result.replays} replays`);
});
```

Each test uses a fresh store and a fresh ShopZero (test mode, with the recorder); `buggy` and `fixed` are two more ShopZero instances without the recorder, the second started with `fixed: true`.

- [x] **Step 2: Run and watch it fail**

Run: `pnpm e2e --project spine`
Expected: FAIL until the helpers exist.

- [x] **Step 3: Implement the helpers and any glue the test exposes** (no changes to the earlier tasks' contracts; if one is needed, note it under the task and update its tests first)

- [x] **Step 4: Run the gate**

Run: `pnpm check` and `pnpm e2e --project spine`, locally and in CI on both OSes
Expected: PASS. Both log lines show at least 60 requests or actions shrinking to 5 steps or fewer.

- [x] **Step 5: Commit, then plan Phase 2**

```bash
git add -A
git commit -m "test(e2e): gate M1 spine [P1.11]"
```

Then run `/plan-next-phase 2`.

> STATUS 2026-12-03: gate M1 passed. Locally on Windows in 5 of 5 runs (`M1 http: 65 requests -> 4 steps in 32 replays`, `M1 ui: 60 actions -> 4 steps in 30 replays`), and in CI run 47119379169 (check and e2e green on ubuntu-latest and windows-latest). Phase 2 planned in `docs/plans/2026-12-03-phase-2-localize-and-guards.md`.

---

## Self-review notes (done while writing)

- Spec coverage: Phase 1 rows P1.1–P1.11 in the technical plan map one to one onto Tasks 1–11. Value shrinking and isolation are Phase 2 by design.
- Name check: `Target`, `RunOutcome`, `Tester`, `makeTester`, `shrinkCase`, `writeRepro`, `uiTarget` and `runUiSteps` are spelled identically everywhere above and in `docs/TECHNICAL_PLAN.md` §3.3.
- Review Focus: each of the five items has a named test in the task that owns the code.

## Execution handoff

Recommended: run this plan natively in one Claude Code session (`superpowers:executing-plans` if installed). The tasks are sequential and each consumes the previous one's interfaces, so a fresh subagent per task would mostly re-read context. Ask for one independent review of the whole branch at the M1 gate.
