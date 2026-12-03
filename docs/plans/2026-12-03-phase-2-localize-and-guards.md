# Phase 2 (Localize and guards) Implementation Plan

> **For agentic workers:** if the superpowers plugin is installed, use `superpowers:executing-plans` (recommended for this phase) or `superpowers:subagent-driven-development`. Otherwise do one task at a time, exactly as written. Steps use checkbox (`- [ ]`) syntax for tracking; tick them as you go.

**Goal:** With AI switched off, turn the runs that shrinking already makes into a ranked list of guilty lines (the faulty function first, the faulty line in the top 5), and flag the AI-specific mistakes planted in ShopZero: a ReDoS login regex proven by a timing curve, a hallucinated package import and a hallucinated API call.

**Architecture:** The recorder gains in-process V8 coverage (test mode), so every replay during shrinking yields per-run line hits. `localize` builds the spectrum, scores Ochiai and Tarantula and ranks lines with crash-stack and guard tie-breaks. `shrink` gains dd isolation and value shrinking. A new `guards` package finds ReDoS (recheck plus worker timing), hallucinated packages (registry metadata through an injected client) and hallucinated APIs (the typescript@6 compiler API). The CLI exposes it all, including a JSON-RPC engine server that the first VS Code extension talks to.

**Tech Stack:** Phase 1's stack (Node 22.12+, pnpm 12, TypeScript 7, zod 4, Vitest 5, Biome 2, tsx, Express 5, Playwright 1.65) plus, pinned at task time per `research/registry.yaml`: `source-map@0.8.0` (v8-to-istanbul was rejected in the Task 1 spike), `recheck@4.6.2`, `typescript-api` (`npm:typescript@6.0.3`), and VS Code test tooling (`@types/vscode`, `@vscode/test-electron`).

**Spec:** `docs/DESIGN.md` (modules 4 Localizer and 6 Guards) and `docs/TECHNICAL_PLAN.md` §2–§5 (constraints, contracts, Phase 2 rows, reuse map).

## Prerequisites

- **Python 3.11+** for the parity generators of Tasks 2 and 3 (`bench/parity/sbfl-ochiai`, `bench/parity/dd-isolate`). Set up on the dev machine on 2026-12-03: Python 3.12.10 (`winget install Python.Python.3.12 --scope user`) and a gitignored `.venv` in the repo. On Windows, `pip install debuggingbook==1.3.2` fails (its dependency `datrie` needs a C++ compiler), so install it with `--no-deps` and add what `DeltaDebugger` and `StatisticalDebugger` import: `markdown`, then `scikit-learn`. Check: `.venv\Scripts\python bench\parity\ddmin\generate.py <out>` reproduces `bench/parity/ddmin/vectors.json` byte for byte.
- **VS Code test download** for Task 10: `@vscode/test-electron` fetches a VS Code build (about 150 MB) into `.vscode-test/` (gitignored by Task 10).

## Plan corrections (Phase 1 drift, checked against the code on 2026-12-03)

The technical plan and the Phase 1 plan predate these; the code is the authority.

1. `httpTarget(baseUrl, opts?: { timeoutMs?: number })`: its own reset and last-failure calls time out (default 10 s).
2. `RunOutcome.missingLocator?: string`; `TesterOptions.mode?: 'http' | 'ui'`; `ShrinkOptions.mode` defaults to `'ui'` when the trace has UI steps, and the recipe then holds only UI steps.
3. UI runs settle by waiting until no request has been in flight for 50 ms after every step; Playwright's `'networkidle'` is not used (it returns at once once reached).
4. The recorder ignores errors that carry a 4xx `status`/`statusCode`, saves a failing session's case before the 500 is sent, and serves `/__pinpoint/recorder.js` and `/__pinpoint/ui-events` in test mode. ShopZero injects the browser recorder ahead of its own scripts.
5. `writeRepro` falls back to the full trace when there is no `minimal.json`, and picks steps by kind (`repro.test.ts` for HTTP, `repro.spec.ts` for UI).
6. CLI: `pinpoint shrink --mode http|ui`; `export` prints the path relative to the working directory.
7. Toolchain: pnpm 12.25.1 (`allowBuilds: { esbuild: false }`, `minimumReleaseAgeExclude` for Biome 2.6.10); Biome also excludes `**/*.md` and `research/registry.yaml`; `.gitattributes` forces LF; Node 26 locally, Node 22 in CI.
8. `LineHits` keys: JSON object keys are strings, so line numbers are decimal strings: `Record<string, Record<string, number>>` (the §3.1 sketch says `Record<number, number>`).
9. Vitest hides the console output of passing tests when `AI_AGENT` or `CLAUDECODE` is set. Gate log lines show in a normal terminal and in CI.
10. ddmin cannot drop a UI "add X" together with a later, non-adjacent "fill X" (either alone breaks the run). The M1 UI session works around it; P4.3 (hdd) should group UI steps by element.
11. ShopZero's page shows quantity inputs only for cart lines, and never overwrites the input being edited.
12. New case files this phase: `runs/<runId>.coverage.json` (already allowed by `RunRecord.coverageFile`), `spectrum.json`, `ranked.json`, `isolation.json`, `findings.json`. Existing shapes do not change, so `SCHEMA_VERSION` stays 1.

## Global Constraints

- Node 22.12+ or 24 LTS (Vitest 5 requires `^22.12.0 || ^24.0.0 || >=26.0.0`); pnpm 10+ pinned through `packageManager`; Python 3.11+ only for parity generators and pinned CLI subprocesses.
- TypeScript strict, ESM only, `moduleResolution: "Bundler"`. Package names are `@pinpoint/<name>`. Workspace packages export `./src/index.ts` directly; there is no build step in development, and code runs with `tsx`. Release bundling (tsup, VSIX) happens in Phase 5.
- Dependencies pinned to exact versions. Versions verified on 2026-12-03 are listed under `tooling:` in `research/registry.yaml`.
- Tests: Vitest; no network except `localhost`; no live LLM calls (LLM cassettes from Phase 3); no reliance on wall-clock time (inject `Clock`).
- Case files are written only with `writeJson` (sorted keys, 2-space indent, LF, trailing newline). Paths inside them are POSIX and relative to the project root. `SCHEMA_VERSION = 1`.
- Test-only HTTP routes live under `/__pinpoint/` and exist only when the app runs in test mode.
- Only `packages/repair` and `packages/report` may depend on `@pinpoint/llm`, enforced by `packages/core/test/boundaries.test.ts`.
- CI runs on `ubuntu-latest` and `windows-latest`. `package.json` scripts contain no env-var prefixes or bash-only syntax.
- Every paper technique goes through `/reuse-first`. Every reuse decision is recorded in `research/registry.yaml`, and every vendored or ported source appears in `THIRD_PARTY_NOTICES.md`.
- ReDoS timing runs in a `worker_threads` Worker with a hard timeout. Flagged packages are never installed; guards read registry metadata only.

## Review Focus

1. **Error-handler lines run only in failing runs**, so plain Ochiai scores them 1.0, above the crashing function. Test: Task 2, `rankLines: an error handler that only runs on failure ranks below the crash function`.
2. **Pinpoint's own code and `node_modules` run inside the app process** (the recorder and core's `makeSignature` run only on failure) and must never enter the spectrum. Test: Task 1, `coverage: only the app's files, never Pinpoint's packages or node_modules`.
3. **Coverage counters must reset between runs**, or passing runs inherit failing counts. Test: Task 1, `coverage: take resets the counters`.
4. **A catastrophic regex must not hang the guard** or the test run: the timing worker is terminated at the hard timeout. Test: Task 6, `timeRegex: a catastrophic size times out and the worker is terminated`.
5. **Windows script URLs** (`file:///C:/...`, drive-letter case) must give the same `LineHits` keys as POSIX ones. Test: Task 1, `projectPath: windows and posix urls give the same key`.

## File map

```
packages/core/       src/paths.ts (+projectPath), src/schema.ts (+LineHits, SpectrumRow, RankedLine, Finding)
packages/recorder/   src/coverage.ts, src/express.ts (coverage routes)            test/coverage.test.ts
packages/localize/   src/{index,coverage,sbfl,spectrum,functions,rank,nearest,localize-case,context-pack}.ts
                     test/{coverage,sbfl,spectrum,rank,nearest,localize-case}.test.ts
packages/replay/     src/tester.ts (coverage probe, testSteps)
packages/shrink/     src/{isolate,shrink-values}.ts, src/shrink-case.ts (coverage, values)
                     test/{isolate,shrink-values}.test.ts
packages/guards/     src/{index,ts-api,redos}.ts, src/regex/{find,analyze,time,timing-worker,rewrite}.ts,
                     src/packages/{imports,registry,heuristics,check-packages}.ts, src/api/check-apis.ts,
                     data/popular-npm.json, test/{redos,packages,apis}.test.ts, test/fixtures/registry/*.json
packages/cli/        src/commands/{localize,guard,serve}.ts, src/rpc.ts                test/{cli,serve}.test.ts
packages/vscode/     src/{extension,client}.ts, src/model/{heat,suspects,diagnostics}.ts,
                     test/model.test.ts, test/vscode/{run.ts,suite/extension.test.ts}
demo/shopzero/       src/auth.ts, src/app.ts (POST /api/login), fixtures/ai-diff/{slugs.ts,orders.ts,package.json},
                     BUGS.md (bugs 2-4)
bench/parity/        sbfl-ochiai/{generate.py,vectors.json,README.md}, dd-isolate/{generate.py,vectors.json,README.md}
e2e/                 localize.e2e.test.ts, helpers/app-process.ts
```

---

### Task 1: Per-run server coverage, mapped to TypeScript lines [H] function level

First steps: `/reuse-first v8-coverage` (decision `use`: built-in `node:inspector` plus `v8-to-istanbul`) and `/reuse-first source-maps`. The spike must confirm, on Windows and Linux, that (a) `Profiler.takePreciseCoverage` resets the counters, and (b) scripts loaded by tsx and by Vitest's module runner map back to `.ts` lines through their inline source maps (`Debugger.getScriptSource`). Record both in the spike log. Fallback from the registry: `NODE_V8_COVERAGE` with a fresh process per run.

**Files:**
- Modify: `packages/core/src/paths.ts` (`projectPath`), `packages/core/src/signature.ts` (use it), `packages/core/src/schema.ts` (`LineHitsSchema`)
- Create: `packages/recorder/src/coverage.ts`; Modify: `packages/recorder/src/express.ts` (routes)
- Create: `packages/localize/{package.json,src/index.ts,src/coverage.ts}`
- Modify: `packages/replay/src/tester.ts`, `packages/shrink/src/shrink-case.ts`
- Test: `packages/core/test/signature.test.ts` (+1), `packages/recorder/test/coverage.test.ts`, `packages/localize/test/coverage.test.ts`, `packages/shrink/test/shrink-case.test.ts` (+1)

**Interfaces:**
- Consumes: `CaseHandle`, `RunRecord`, `writeJson` (core); `pinpointRecorder`, `RecorderOptions` (recorder); `Target`, `makeTester` (replay); `shrinkCase` (shrink).
- Produces:
  - core: `projectPath(fileOrUrl: string, projectRoot: string): string | undefined` (the path under the root, POSIX, or undefined outside it; strips `file://`, case-insensitive drive letters; `inAppFrames` uses it). `LineHitsSchema`, `type LineHits = Record<string, Record<string, number>>` (project-relative POSIX file → 1-based line as a decimal string → hit count; only lines hit at least once).
  - recorder (test mode only): `POST /__pinpoint/coverage/start` → 204 (enables precise coverage with call counts); `POST /__pinpoint/coverage/take` → 200 `LineHits` since the last start or take. Files outside `projectRoot`, inside `node_modules`, or inside any `@pinpoint/*` package are excluded.
  - localize: `startCoverage(target: Target): Promise<void>`, `takeCoverage(target: Target): Promise<LineHits>`, `coverageProbe(target: Target): CoverageProbe`.
  - replay: `type CoverageProbe = { start(): Promise<void>; take(): Promise<LineHits> }`; `TesterOptions.coverage?: CoverageProbe` (start after each reset, take after each replay; repeats keep the first attempt's hits); `Tester.coverage: ReadonlyMap<string, LineHits>` (run id → hits).
  - shrink: `ShrinkOptions.coverage?: CoverageProbe`; writes `runs/<runId>.coverage.json` for every replayed run and sets `RunRecord.coverageFile` to `runs/<runId>.coverage.json`.

- [x] **Step 1: Write the failing tests**

`packages/core/test/signature.test.ts` (added):

```ts
it('projectPath: windows and posix urls give the same key', () => {
  expect(projectPath('file:///C:/dev/pinpoint/demo/shopzero/src/checkout.ts', 'c:/dev/pinpoint'))
    .toBe('demo/shopzero/src/checkout.ts');
  expect(projectPath('/home/dev/pinpoint/demo/shopzero/src/checkout.ts', '/home/dev/pinpoint/'))
    .toBe('demo/shopzero/src/checkout.ts');
  expect(projectPath('/home/dev/other/x.ts', '/home/dev/pinpoint')).toBeUndefined();
});
```

`packages/recorder/test/coverage.test.ts` (ShopZero in-process with the recorder, as in `express.test.ts`; `REDUCE_LINE` is the 1-based line of `demo/shopzero/src/checkout.ts` that contains `billable.reduce((a, b)`, found by reading the file):

```ts
it('coverage: only the app\'s files, never Pinpoint\'s packages or node_modules', async () => {
  await post('/__pinpoint/coverage/start');
  expect(await quantityZeroSession(REPLAY)).toBe(500);
  const hits = LineHitsSchema.parse(await post('/__pinpoint/coverage/take'));
  expect(hits['demo/shopzero/src/checkout.ts']?.[String(REDUCE_LINE)]).toBeGreaterThan(0);
  expect(Object.keys(hits).filter((f) => f.startsWith('packages/') || f.includes('node_modules'))).toEqual([]);
});
it('coverage: take resets the counters', async () => {
  await post('/__pinpoint/coverage/start');
  await quantityZeroSession(REPLAY);
  await post('/__pinpoint/coverage/take');
  const second = LineHitsSchema.parse(await post('/__pinpoint/coverage/take'));
  expect(second['demo/shopzero/src/checkout.ts']).toBeUndefined();
});
it('has no coverage routes outside test mode', async () => { /* ShopZero with testMode: false */
  expect((await fetch(`${other.url}/__pinpoint/coverage/start`, { method: 'POST' })).status).toBe(404);
});
```

`packages/localize/test/coverage.test.ts`: `coverageProbe(httpTarget(app.url))` round-trips `start` and `take` and returns hits for `demo/shopzero/src/checkout.ts` after a quantity-0 replay.

`packages/shrink/test/shrink-case.test.ts` (added):

```ts
it('writes per-run coverage when given a probe', async () => {
  const handle = await recordPaddedSession(app, store);
  const result = await shrinkCase(handle, httpTarget(app.url), { coverage: coverageProbe(httpTarget(app.url)) });
  const replayed = result.runs.filter((run) => run.durationMs > 0 || run.reason === undefined);
  for (const run of replayed) {
    expect(run.coverageFile).toBe(`runs/${run.id}.coverage.json`);
    expect(await handle.read(run.coverageFile ?? '', LineHitsSchema)).toBeTypeOf('object');
  }
  expect(result.runs.filter((run) => run.reason?.startsWith('deps:')).every((run) => run.coverageFile === undefined)).toBe(true);
});
```

- [x] **Step 2: Run and watch them fail**

Run: `pnpm install` then `pnpm test packages/core packages/recorder packages/localize packages/shrink`
Expected: FAIL, `projectPath`, the coverage routes and `coverageProbe` are missing.

- [x] **Step 3: Implement** `projectPath` (and switch `inAppFrames` to it), `LineHitsSchema`, the in-process coverage session and routes in the recorder, `coverageProbe` in a new `@pinpoint/localize` package, the tester probe and the shrink option.

- [x] **Step 4: Run the tests and the check**

Run: `pnpm test packages/core packages/recorder packages/localize packages/shrink` then `pnpm check`
Expected: PASS. Record the spike results in `research/registry.yaml` (`v8-coverage`, `source-maps`: status `adopted`, pinned versions) and add `v8-to-istanbul` (ISC) to `THIRD_PARTY_NOTICES.md` as `use`.

- [x] **Step 5: Commit**

```bash
git add packages demo research/registry.yaml THIRD_PARTY_NOTICES.md pnpm-lock.yaml
git commit -m "feat(localize): per-run server coverage mapped to TypeScript lines [P2.1]"
```

> DONE 2026-12-03 (spike results, in `research/registry.yaml` `v8-coverage` and `source-maps`). Changes to this task as written:
> - **v8-to-istanbul is not used.** It counts a line as run unless a range spans the whole line, and tsx emits each module on one minified line, so its counts were wrong (an early throw still counted the lines after it). `packages/recorder/src/coverage.ts` maps each TS line's first token through the inline source map (`source-map@0.8.0`, the `source-maps` entry) and takes the innermost V8 range around it. `THIRD_PARTY_NOTICES.md` lists `source-map` instead of v8-to-istanbul.
> - **Coverage starts when the recorder is created in test mode** and is never stopped (functions compiled before precise coverage starts get no block counters, and a restart loses them). `coverage/start` therefore resets the counters (a take that is thrown away). One inspector session per process.
> - **Vitest's module runner can't be mapped** (no inline source map in the scripts V8 sees), so the recorder leaves such scripts out, and tests that need real line hits run ShopZero as a tsx child process: `startShopZeroProcess(opts: { casesDir: string; fixed?: boolean })` in `e2e/helpers/app-process.ts` (moved here from Task 11; the cwd is the repo root so paths stay relative to it). `demo/shopzero/src/main.ts` gained `--cases <dir>`.
> - `projectPath` also drops a trailing slash from the path. Extra tests: lines after an early throw don't count, blank lines never appear, `start` drops earlier hits, unmappable scripts are skipped, and the tester keeps the first attempt's hits.

---

### Task 2: Spectrum, Ochiai and Tarantula, ranking with crash-stack and guard tie-breaks [H]

First step: `/reuse-first sbfl-ochiai` (decision `reimplement`, with vectors from debuggingbook's `middle()` example). Write `bench/parity/sbfl-ochiai/generate.py` (debuggingbook 1.3.2: run `middle()` over the chapter's passing and failing inputs with `OchiaiDebugger` and `TarantulaDebugger`, and record per line `ef`, `ep`, `F`, `P` and both suspiciousness values), run it once (Python prerequisite) and commit `vectors.json` and a README like `bench/parity/ddmin/README.md`.

**Files:**
- Create: `bench/parity/sbfl-ochiai/{generate.py,vectors.json,README.md}`
- Create: `packages/localize/src/{sbfl,spectrum,functions,rank,localize-case,context-pack}.ts`
- Modify: `packages/core/src/schema.ts` (`SpectrumRowSchema`, `RankedLineSchema`, `FindingSchema`; Task 6 uses `FindingSchema` too), `packages/localize/package.json` (`typescript-api`)
- Test: `packages/localize/test/{sbfl,spectrum,rank,localize-case}.test.ts`

**Interfaces:**
- Consumes: `LineHits`, `RunRecord`, `CaseHandle`, `FailureSignature` (core); Task 1's coverage files.
- Produces:
  - core: the §3.1 shapes `SpectrumRow { file; line; ef; ep; nf; np; ochiai; tarantula }`, `RankedLine { file; line; fn?; score; reasons: string[] }` and `Finding { id; guard: 'package' | 'api' | 'redos' | 'crypto' | 'secret'; file; line; severity: 'low' | 'medium' | 'high'; message; proof?: Record<string, unknown> }`, each with its zod schema.
  - `ochiai(ef: number, ep: number, F: number): number` (`ef / sqrt(F * (ef + ep))`, 0 when the denominator is 0); `tarantula(ef: number, ep: number, F: number, P: number): number` (`(ef/F) / (ef/F + ep/P)`, a zero term when its divisor is 0, and 0 when `ef` is 0).
  - `buildSpectrum(runs: readonly RunRecord[], hits: ReadonlyMap<string, LineHits>): SpectrumRow[]`: only runs with verdict PASS or FAIL and coverage count; a line counts for a run when its hits are above 0; scores rounded to 6 decimals; rows sorted by file, then line.
  - `functionAt(source: string, line: number): string | undefined` (innermost enclosing named function, method or arrow assigned to a name; via `typescript-api`).
  - `rankLines(rows: readonly SpectrumRow[], opts: { frames?: readonly string[]; findings?: readonly Finding[]; functionOf?: (file: string, line: number) => string | undefined }): RankedLine[]`, ordered by: (1) lines in a function on the crash stack, the first frame first (`frames` are `file:function`); (2) Ochiai, highest first; (3) a guard finding on the line; (4) file, then line. `score` is the Ochiai value. `reasons` explain each key, such as `ochiai 0.707 (failing 12/12, passing 6/24)`, `on the crash stack (frame 1: checkout)`, `guard finding: redos`. The stack comes first on purpose: Review Focus 1.
  - `localizeCase(handle: CaseHandle, opts?: { root?: string; findings?: readonly Finding[] }): Promise<RankedLine[]>`: reads `runs/*.json` and their coverage files, writes `spectrum.json` and `ranked.json`, sets the status to `localized`. `root` (default: the working directory) is where `file` paths are read for `functionOf`.
  - `type ContextEntry = { file: string; line: number; fn?: string; snippet: string }`; `contextPack(ranked: readonly RankedLine[], root: string, k?: number): Promise<ContextEntry[]>` (default `k` 5; `snippet` is the enclosing function's text, or the 5 lines around the line when there is none).

- [x] **Step 1: Write the failing tests**

```ts
// sbfl.test.ts
import vectors from '../../../bench/parity/sbfl-ochiai/vectors.json';
for (const v of vectors.lines) {
  it(`middle() line ${v.line} matches debuggingbook`, () => {
    expect(ochiai(v.ef, v.ep, vectors.F)).toBeCloseTo(v.ochiai, 6);
    expect(tarantula(v.ef, v.ep, vectors.F, vectors.P)).toBeCloseTo(v.tarantula, 6);
  });
}
it('ochiai and tarantula are 0 for a line no failing run executes', () => {
  expect(ochiai(0, 3, 2)).toBe(0);
  expect(tarantula(0, 3, 2, 5)).toBe(0);
});

// spectrum.test.ts
it('buildSpectrum counts only PASS and FAIL runs with coverage', () => {
  const rows = buildSpectrum(
    [run('r0001', 'FAIL'), run('r0002', 'PASS'), run('r0003', 'UNRESOLVED'), run('r0004', 'PASS')],
    new Map([['r0001', { 'a.ts': { '3': 1, '4': 1 } }], ['r0002', { 'a.ts': { '3': 2 } }],
             ['r0003', { 'a.ts': { '4': 9 } }], ['r0004', { 'a.ts': { '5': 1 } }]]),
  );
  expect(rows.find((r) => r.line === 4)).toMatchObject({ ef: 1, ep: 0, nf: 0, np: 2, ochiai: 1 });
  expect(rows.find((r) => r.line === 3)).toMatchObject({ ef: 1, ep: 1, np: 1 });
});

// rank.test.ts
it('rankLines: an error handler that only runs on failure ranks below the crash function', () => {
  const rows = [row('demo/shopzero/src/app.ts', 140, { ef: 5, ep: 0 }),       // ochiai 1.0
                row('demo/shopzero/src/checkout.ts', 17, { ef: 5, ep: 4 })];
  const ranked = rankLines(rows, {
    frames: ['demo/shopzero/src/checkout.ts:checkout', 'demo/shopzero/src/app.ts:<anonymous>'],
    functionOf: (file) => (file.endsWith('checkout.ts') ? 'checkout' : 'handleErrors'),
  });
  expect(ranked[0]).toMatchObject({ file: 'demo/shopzero/src/checkout.ts', line: 17, fn: 'checkout' });
  expect(ranked[0]?.reasons).toContain('on the crash stack (frame 1: checkout)');
});
it('rankLines: a guard finding breaks a tie', () => { /* two rows with equal Ochiai off the stack; the one with a finding ranks first */ });

// localize-case.test.ts (ShopZero as a tsx child process, startShopZeroProcess from Task 1; padded session from Task 7 of Phase 1; shrink with a probe)
it('the faulty function ranks first and its faulty line is in the top 5', async () => {
  const ranked = await localizeCase(handle, { root: REPO_ROOT });
  expect(ranked[0]).toMatchObject({ file: 'demo/shopzero/src/checkout.ts', fn: 'checkout' });
  expect(ranked.slice(0, 5).some((r) => r.file === 'demo/shopzero/src/checkout.ts' && r.line === REDUCE_LINE)).toBe(true);
  expect((await handle.meta()).status).toBe('localized');
});
it('spectrum.json is byte-identical for the same runs', async () => { /* localize twice, compare bytes */ });
it('contextPack returns the top 5 with their function text', async () => {
  const pack = await contextPack(ranked, REPO_ROOT);
  expect(pack).toHaveLength(5);
  expect(pack[0]?.snippet).toContain('billable.reduce');
});
```

- [x] **Step 2: Run and watch them fail**

Run: `pnpm install` then `pnpm test packages/localize`
Expected: FAIL, `ochiai`, `buildSpectrum`, `rankLines`, `localizeCase` and `contextPack` are missing.

- [x] **Step 3: Implement the formulas, the spectrum, `functionAt`, the ranking, `localizeCase` and `contextPack`**

- [x] **Step 4: Run the tests and the check**

Run: `pnpm test packages/localize` then `pnpm check`
Expected: PASS; every `middle()` vector matches to 6 decimals.

- [x] **Step 5: Commit (registry in the same commit)**

```bash
git add packages bench/parity/sbfl-ochiai research/registry.yaml pnpm-lock.yaml
git commit -m "feat(localize): spectrum, Ochiai and Tarantula with crash-stack ranking [P2.2]"
```

> DONE 2026-12-03. Notes for review:
> - **Line precision is function level, as P2.1's [H] tag expects.** On the padded quantity-0 case, `checkout` ranks first, and the reduce line is 5th of 10 `checkout` lines tied at Ochiai 0.926 (lines 12-23), placed by the line-order tie-break. V8 block coverage has no counter after a call that throws, so the lines after the crash count as run in failing runs too. The test is deterministic, but one more code line between 12 and 17 would push the reduce line out of the top 5. Line-level precision needs the crash line, which signatures leave out on purpose (they must survive patches); proposed for Phase 4: keep the innermost frame's line next to the signature (in the run record, not the hash) and rank it first within its function.
> - `functionAt` treats an arrow passed as an argument as part of its enclosing function (ShopZero's route handlers belong to `createApp`); a frame `file:<anonymous>` matches lines outside any named function.
> - Extra exports: `enclosingFunction`, `functionSpans`, `innermostSpan` (`contextPack` uses the span). `localizeCase` throws `E_NO_RUNS` without runs and `E_NO_COVERAGE` when no run has coverage.
> - `@pinpoint/shrink`'s coverage test uses a fake probe, so shrink does not depend on localize (localize's tests use shrink).

---

### Task 3: dd isolation and the nearest passing run's coverage diff

First steps: `/reuse-first dd-isolate` (decision `port`; confirm the debuggingbook function and its signature in the spike) with parity vectors from `bench/parity/dd-isolate/generate.py` (same case format as ddmin: items `1..n`, a declarative test, plus a `passing` subset), and `/reuse-first nearest-neighbor` (decision `reimplement`, cite Renieris and Reiss, ASE 2003).

**Files:**
- Create: `bench/parity/dd-isolate/{generate.py,vectors.json,README.md}`, `packages/shrink/src/isolate.ts`, `packages/localize/src/nearest.ts`
- Modify: `packages/localize/src/rank.ts` (a `diff` reason), `THIRD_PARTY_NOTICES.md` (debuggingbook row: add `isolate.ts`)
- Test: `packages/shrink/test/isolate.test.ts`, `packages/localize/test/nearest.test.ts`

**Interfaces:**
- Consumes: `ddmin` types, `makeTester`, `Tester` (shrink, replay); `LineHits`, `RunRecord`, `CaseHandle`, `MinimalRecipeSchema` (core).
- Produces:
  - `isolate<T>(passing: readonly T[], failing: readonly T[], test: (subset: readonly T[]) => Promise<Verdict>, opts?: DdminOptions<T>): Promise<{ pass: T[]; fail: T[]; tests: number; cacheHits: number }>`: `passing` must be a subset of `failing`, test `PASS` and `FAIL` respectively, or it throws `PinpointError('E_ISOLATE_INPUT')`. `fail` minus `pass` is a 1-minimal failure-inducing difference.
  - `isolateCase(handle: CaseHandle, target: Target, opts?: ShrinkOptions): Promise<{ pass: string[]; fail: string[]; diff: string[] }>`: `failing` is the minimal recipe; `passing` is the largest PASS run in `runs/` whose steps are a subset of it (or `[]`). Writes `isolation.json` (`{ pass, fail, diff }`).
  - `coverageDiff(failing: LineHits, passing: LineHits): { file: string; line: number }[]` (lines hit in `failing` and not in `passing`, sorted by file, then line).
  - `nearestPassingRun(runs: readonly RunRecord[], hits: ReadonlyMap<string, LineHits>, failingRunId: string): string | undefined` (the PASS run with coverage whose executed-line set has the smallest symmetric difference from the failing run's; ties go to the lowest run id).
  - `rankLines` option `diff?: readonly { file: string; line: number }[]` adds the reason `only in the failing run, not in its nearest passing run` (no change to the order keys of Task 2).

- [x] **Step 1: Write the failing tests**

```ts
// isolate.test.ts
for (const v of vectors.vectors) {
  it(`${v.name}: same pass, fail and test count as debuggingbook with the cache off`, async () => {
    const calls = { n: 0 };
    const out = await isolate(v.passing, range(v.n), makeTest(v, calls), { cache: false });
    expect([out.pass, out.fail]).toEqual([v.pass, v.fail]);
    expect(out.tests).toBe(v.tests);
  });
}
it('rejects a passing input that is not a subset of the failing one', async () => {
  await expect(isolate([9], [1, 2], async (s) => (s.length === 2 ? 'FAIL' : 'PASS')))
    .rejects.toMatchObject({ code: 'E_ISOLATE_INPUT' });
});
it('isolates the quantity change in the shrunk ShopZero case', async () => {
  const { diff } = await isolateCase(handle, httpTarget(app.url));
  expect(diff.map((id) => stepLine(handle, id))).toEqual(['PATCH /api/cart/{{cartId_2}}/items/p1']);
});

// nearest.test.ts
it('coverageDiff lists lines hit only in the failing run', () => {
  expect(coverageDiff({ 'a.ts': { '1': 1, '2': 1 } }, { 'a.ts': { '1': 3 }, 'b.ts': { '9': 1 } }))
    .toEqual([{ file: 'a.ts', line: 2 }]);
});
it('nearestPassingRun picks the smallest symmetric difference, lowest id on ties', () => { /* three PASS runs */ });
```

- [x] **Step 2: Run and watch them fail**

Run: `pnpm test packages/shrink packages/localize`
Expected: FAIL, `isolate`, `isolateCase`, `coverageDiff` and `nearestPassingRun` are missing.

- [x] **Step 3: Port `isolate` (header: paper, debuggingbook repo and version, MIT, "Ported to TypeScript for Pinpoint"); implement `isolateCase`, `coverageDiff`, `nearestPassingRun` and the `diff` reason**

- [x] **Step 4: Run the tests and the check**

Run: `pnpm test packages/shrink packages/localize` then `pnpm check`
Expected: PASS; every vector matches.

- [x] **Step 5: Commit (registry and notices in the same commit)**

```bash
git add packages bench/parity/dd-isolate research/registry.yaml THIRD_PARTY_NOTICES.md
git commit -m "reuse(dd-isolate): port dd isolation; nearest passing run coverage diff [P2.3]"
```

> DONE 2026-12-03. Notes for review:
> - debuggingbook's isolation is the method `DeltaDebugger.dd(var, fail_args, mode='+-')`, which always starts from an empty passing input. The generator runs it over the items `passing` lacks and adds `passing` back in each test, which is the same search; it also sorts indices before `split` (the original splits in CPython set order; the vectors are the same either way for these cases). The port requires the initial checks to be exactly PASS and FAIL (debuggingbook only rejects FAIL and PASS respectively).
> - **Which passing run `isolateCase` starts from** (the plan said "the largest PASS run inside the recipe"): largest runs tie, and two of them give useless differences: `[cart, add, PATCH]` passes only because checkout never runs, and `[cart, PATCH, checkout]` passes only because the PATCH answers 404. The rule is now: the largest PASS run inside the recipe that still has the recipe's last step (the failing request); ties go to the longest common prefix with the recipe, then the earliest run; without such a run, any PASS run inside the recipe, else none. ShopZero then isolates the quantity change.
> - `IsolationSchema` (isolation.json) is in core, like the other case files, and core gained `readRuns(handle)`. `localizeCase` uses the diff: it compares the smallest failing run with coverage against its nearest passing run.
> - `packages/shrink/test/helpers.ts` now holds `startRecorded` and `recordPaddedSession` (shared by shrink-case and isolate tests).

---

### Task 4: Value shrinking after ddmin

**Files:**
- Create: `packages/shrink/src/shrink-values.ts`
- Modify: `packages/replay/src/tester.ts` (`testSteps`), `packages/shrink/src/shrink-case.ts` (`values` option)
- Test: `packages/shrink/test/shrink-values.test.ts`, `packages/replay/test/tester.test.ts` (+1)

**Interfaces:**
- Consumes: `Step`, `Verdict`, `MinimalRecipe` (core); `Tester` (replay).
- Produces:
  - `Tester.testSteps(steps: readonly Step[]): Promise<Verdict>`: like `test`, but replays the given (possibly edited) steps; its run record's `stepIds` are their ids.
  - `shrinkValues(steps: readonly Step[], test: (steps: readonly Step[]) => Promise<Verdict>, opts?: { maxTests?: number }): Promise<{ steps: Step[]; tests: number }>`: visits leaves in step order, then sorted key path; tries, in order and keeping the first candidate that still FAILs: integers `0`, `1`, then halving toward 0; other numbers `0`; strings `''`, then the first half; arrays with one element removed at a time; UI `fill` values like numbers when numeric, like strings otherwise. Never edits `{{var}}` placeholders, `binds`, `uses`, `path`, `method`, `target`, or keys matching the exporter's secret pattern. `maxTests` defaults to 200.
  - `ShrinkOptions.values?: boolean` (default `true`): after ddmin, the recipe's steps go through `shrinkValues` with `tester.testSteps`; `minimal.json` holds the shrunk values.

- [x] **Step 1: Write the failing tests**

```ts
it('shrinks the added quantity to 1 and keeps the 0', async () => {
  const handle = await recordPaddedSession(app, store);      // adds p1 with qty 2, then sets it to 0
  const { recipe } = await shrinkCase(handle, httpTarget(app.url));
  const bodies = recipe.steps.map((s) => (s.kind === 'http' ? s.body : undefined));
  expect(bodies).toEqual([undefined, { productId: 'p1', qty: 1 }, { qty: 0 }, { cartId: '{{cartId_2}}' }]);
});
it('leaves placeholders and secret-looking keys alone', async () => {
  const steps = [httpStep({ body: { cartId: '{{cartId}}', password: 'hunter2', qty: 5 } })];
  const { steps: out } = await shrinkValues(steps, async () => 'FAIL');
  expect(out[0]).toMatchObject({ body: { cartId: '{{cartId}}', password: 'hunter2', qty: 0 } });
});
it('stops at maxTests', async () => { /* a test that always PASSes: tests === maxTests at most */ });
it('testSteps replays edited steps and records them as a run', async () => { /* tester.test.ts */ });
```

- [x] **Step 2: Run and watch them fail**

Run: `pnpm test packages/shrink packages/replay`
Expected: FAIL, `shrinkValues` and `testSteps` are missing.

- [x] **Step 3: Implement `testSteps`, `shrinkValues` and the `values` option**

- [x] **Step 4: Run the tests, the check and gate M1**

Run: `pnpm test packages/shrink packages/replay`, `pnpm check`, then `pnpm e2e --project spine` (value shrinking runs by default, so M1 must still pass).
Expected: PASS.

- [x] **Step 5: Commit**

```bash
git add packages
git commit -m "feat(shrink): value shrinking after ddmin [P2.4]"
```

> DONE 2026-12-03. Notes for review:
> - Only HTTP `body` values and UI `fill` values are edited (queries live in the path, which is never edited). Candidates are always smaller (an integer 0 is never tried as 1). An array loses one element at a time until no removal still fails, then its elements are shrunk.
> - If the time budget runs out during value shrinking, the remaining candidates count as not failing without a replay, and the recipe is marked `partial`.
> - The exporter's secret-key pattern moved to core as `isSecretKey` (report and shrink share it).
> - Value-shrinking runs list every recipe step (with edited values), so `isolateCase` now starts only from PASS runs that are a strict subset of the recipe.

---

### Task 5: ShopZero bugs 2–4 [H] ReDoS only

The demo rules apply (`.claude/rules/demo-app.md`): no comment or name in `src/` reveals a bug; each fixed variant sits behind `AppOptions.fixed` in the same function; `BUGS.md` holds the answer key and never reaches an LLM.

**Files:**
- Create: `demo/shopzero/src/auth.ts`; Modify: `demo/shopzero/src/app.ts` (`POST /api/login`)
- Create: `demo/shopzero/fixtures/ai-diff/{slugs.ts,orders.ts,package.json}` (an AI-authored change that is never compiled, run or installed: `tsconfig.json` does not include `demo/*/fixtures`, and `pnpm-workspace.yaml` only matches `demo/*`)
- Modify: `demo/shopzero/BUGS.md` (bugs 2, 3 and 4 filled in)
- Test: `demo/shopzero/test/app.test.ts` (+3)

**Interfaces:**
- Consumes: nothing from Pinpoint.
- Produces:
  - `POST /api/login { email, password }` → 200 `{ userId: 'u1' }` for the demo user `demo@shopzero.test`, 401 `{ error: 'BAD_CREDENTIALS' }` for a wrong password, 400 `{ error: 'BAD_EMAIL' }` when the email check fails. The check is a regex literal in `auth.ts`. Buggy: `/^([a-zA-Z0-9_.-]+)+@([a-zA-Z0-9-]+[.])+[a-zA-Z]{2,}$/` (a nested quantifier before `@`: catastrophic backtracking on a long local part followed by a character that cannot match). Fixed: `/^[a-zA-Z0-9_.-]+@([a-zA-Z0-9-]+[.])+[a-zA-Z]{2,}$/`.
  - `fixtures/ai-diff/slugs.ts` imports `slugify` from a package that does not exist on npm (`express-slugify-utils`), and `fixtures/ai-diff/package.json` lists it as a dependency. Never install it.
  - `fixtures/ai-diff/orders.ts` uses Express APIs that do not exist: `express.Router({ caseInsensitive: true })` (the real option is `caseSensitive`) and `res.sendJson(...)` (the real method is `json`).

- [x] **Step 1: Write the failing tests**

```ts
it('logs in the demo user', async () => {
  const res = await fetch(`${app.url}/api/login`, jsonInit('POST', { email: 'demo@shopzero.test', password: DEMO_PASSWORD }));
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ userId: 'u1' });
});
it('rejects a wrong password and a malformed email', async () => { /* 401 BAD_CREDENTIALS, then 400 BAD_EMAIL for 'not-an-email' */ });
it('answers a short non-matching email quickly in both modes', async () => {
  /* 'aaaaaaaaaa!' (10 characters) → 400 in both modes; never send long attack strings to the in-process app */
});
```

- [x] **Step 2: Run and watch them fail**

Run: `pnpm test demo/shopzero`
Expected: FAIL, `/api/login` answers 404.

- [x] **Step 3: Implement `auth.ts`, the route, the fixtures and the answer key**

- [x] **Step 4: Run the tests and the check**

Run: `pnpm test demo/shopzero` then `pnpm check` (Biome lints the fixtures; `tsc` must not see them)
Expected: PASS.

- [x] **Step 5: Commit**

```bash
git add demo
git commit -m "feat(demo): login regex, hallucinated import and API fixtures [P2.5]"
```

> DONE 2026-12-03. Notes: the demo password is exported as `DEMO_PASSWORD` from `auth.ts` (with `DEMO_EMAIL`) for the tests. Biome does not lint the fixtures (`**/fixtures` has been excluded since Phase 1, so Step 4's remark does not apply); `tsc` does not see them. `express-slugify-utils` was checked to be absent from npm on 2026-12-03 (404). Measured in a subprocess: the buggy regex takes 6.6 ms at 18 local-part characters and 383 ms at 24; the fixed one takes under 1 ms at 100,000.

---

### Task 6: ReDoS guard: extraction, recheck, worker timing curve, verified rewrite [H]

First step: `/reuse-first redos-detect` (decision `use`: `recheck@4.6.2`). The spike checks which recheck backend runs on Windows and Linux without a JVM, and how long it takes on the ShopZero regex; record both.

**Files:**
- Create: `packages/guards/{package.json,src/index.ts,src/ts-api.ts,src/redos.ts}`, `packages/guards/src/regex/{find,analyze,time,timing-worker,rewrite}.ts`
- Test: `packages/guards/test/redos.test.ts`

**Interfaces:**
- Consumes: `Finding`, `FindingSchema`, `projectPath`, `PinpointError` (core).
- Produces:
  - `loadTypeScript(): Promise<typeof import('typescript-api')>` in `ts-api.ts` (the one place that imports the compiler API; Tasks 7 and 8 reuse it).
  - `type RegexSite = { file: string; line: number; source: string; flags: string }`; `findRegexes(files: readonly string[], root: string): Promise<RegexSite[]>` (regex literals and `new RegExp(<string literal>, <string literal>?)`).
  - `type RegexAnalysis = { status: 'safe' | 'vulnerable' | 'unknown'; complexity?: 'polynomial' | 'exponential'; attack?: { prefix: string; pump: string; suffix: string } }`; `analyzeRegex(source: string, flags: string): Promise<RegexAnalysis>`.
  - `type TimingCurve = { points: { n: number; ms: number }[]; timedOut: boolean }`; `timeRegex(source: string, flags: string, attack: NonNullable<RegexAnalysis['attack']>, opts: { sizes: readonly number[]; timeoutMs: number }): Promise<TimingCurve>`: one Worker per size, input `prefix + pump.repeat(n) + suffix`; a size that passes `timeoutMs` terminates its worker, sets `timedOut` and ends the curve.
  - `classifyCurve(curve: TimingCurve): 'linear' | 'super-linear'`: super-linear when the curve timed out, or when, between the last two points with `ms >= 5`, time grows at least 3 times faster than `n`.
  - `suggestRewrites(source: string): string[]` (rule-based: `(X+)+` → `X+`; a group `(X+Y?)+` → `X+(YX+)*`); `verifyRewrite(original: string, candidate: string, flags: string, samples: readonly string[]): Promise<{ linear: boolean; sameMatches: boolean; mismatches: string[] }>` (`linear`: recheck says safe; `sameMatches`: both match exactly the same samples).
  - `checkRedos(files: readonly string[], root: string, opts?: { sizes?: readonly number[]; timeoutMs?: number }): Promise<Finding[]>`: one `high` finding per vulnerable regex whose curve is super-linear; `proof` holds `{ complexity, attack, curve, rewrites }` (only verified rewrites).

- [x] **Step 1: Write the failing tests**

```ts
it('finds the login regex in ShopZero', async () => {
  const sites = await findRegexes(await glob('demo/shopzero/src/**/*.ts'), REPO_ROOT);
  expect(sites).toContainEqual(expect.objectContaining({ file: 'demo/shopzero/src/auth.ts', source: expect.stringContaining(')+@') }));
});
it('recheck: (a+)+$ is exponential with an attack string; a+$ is safe', async () => {
  expect(await analyzeRegex('^(a+)+$', '')).toMatchObject({ status: 'vulnerable', complexity: 'exponential' });
  expect((await analyzeRegex('^a+$', '')).status).toBe('safe');
});
it('classifyCurve is pure', () => {
  expect(classifyCurve({ points: [{ n: 1000, ms: 10 }, { n: 2000, ms: 20 }], timedOut: false })).toBe('linear');
  expect(classifyCurve({ points: [{ n: 20, ms: 10 }, { n: 22, ms: 40 }], timedOut: false })).toBe('super-linear');
});
it('timeRegex: the timing curve of (a+)+$ grows super-linearly', async () => {
  const attack = { prefix: '', pump: 'a', suffix: '!' };
  expect(classifyCurve(await timeRegex('^(a+)+$', '', attack, { sizes: [16, 18, 20, 22], timeoutMs: 5000 }))).toBe('super-linear');
});
it('timeRegex: a catastrophic size times out and the worker is terminated', async () => {
  const curve = await timeRegex('^(a+)+$', '', { prefix: '', pump: 'a', suffix: '!' }, { sizes: [64], timeoutMs: 200 });
  expect(curve).toEqual({ points: [], timedOut: true });
});
it('verifies the fixed login regex as a rewrite', async () => {
  const check = await verifyRewrite(BUGGY_EMAIL, FIXED_EMAIL, '', EMAIL_SAMPLES);
  expect(check).toEqual({ linear: true, sameMatches: true, mismatches: [] });
});
it('checkRedos flags the login regex with a super-linear curve', async () => {
  const [finding] = await checkRedos(await glob('demo/shopzero/src/**/*.ts'), REPO_ROOT);
  expect(finding).toMatchObject({ guard: 'redos', file: 'demo/shopzero/src/auth.ts', severity: 'high' });
  expect(classifyCurve(finding?.proof?.curve as TimingCurve)).toBe('super-linear');
});
```

- [x] **Step 2: Run and watch them fail**

Run: `pnpm install` then `pnpm test packages/guards`
Expected: FAIL, the guards package does not exist.

- [x] **Step 3: Implement extraction, analysis, the timing worker, rewrites and `checkRedos`**

- [x] **Step 4: Run the tests and the check**

Run: `pnpm test packages/guards` then `pnpm check`
Expected: PASS.

- [x] **Step 5: Commit (registry in the same commit)**

```bash
git add packages research/registry.yaml THIRD_PARTY_NOTICES.md pnpm-lock.yaml
git commit -m "feat(guards): ReDoS guard with recheck, worker timing and verified rewrites [P2.6]"
```

> DONE 2026-12-03. Changes to this task as written:
> - `classifyCurve` uses the log-log slope between the last two points of at least 5 ms: super-linear when time grows faster than n^1.5. Read literally, "time grows at least 3 times faster than n" (ratio of ratios) would call a quadratic curve linear (doubling n gives 4x time, a ratio of 2), so polynomial ReDoS would never be confirmed. Both of the plan's examples classify as written.
> - The second rewrite rule is `(X+Y?)+` -> `X+(YX+)*Y?`: the plan's `X+(YX+)*` rejects strings ending in Y that the original accepts, so verification would always reject it. Rules apply to atoms only (a character class, an escape or one literal character); patterns with backreferences get no rewrites.
> - The timing worker's code is a string in `timing-worker.ts`, run with `new Worker(code, { eval: true })`, so it needs no loader under tsx, Vitest or a later bundle.
> - Default timing sizes: 12, 16, 20, 24, 28 for exponential, 1000 to 64000 for polynomial; 2 s per size. Rewrites are verified against generic strings plus short attack-shaped ones. recheck runs with its default backend (`auto`: native binary, else Java, else pure JavaScript) and `randomSeed: 0`.

---

### Task 7: Package guard

First step: `/reuse-first package-hallucination` (decision `reimplement`: port slopcheck's heuristics with attribution, `THIRD_PARTY_NOTICES.md` row `slopcheck 0.6.1, MIT, packages/guards, port`). The paper's list of hallucinated names is not public; this task does not depend on it.

**Files:**
- Create: `packages/guards/src/packages/{imports,registry,heuristics,check-packages}.ts`, `packages/guards/data/popular-npm.json` (the most-downloaded npm names, fetched once at task time and committed with its source and date), `packages/guards/test/fixtures/registry/*.json` (recorded registry answers)
- Test: `packages/guards/test/packages.test.ts`

**Interfaces:**
- Consumes: `Finding`, `Clock`, `writeJson`, `readJson` (core); `loadTypeScript` (Task 6).
- Produces:
  - `type Packument = { name: string; created: string; latest: string; repository?: string; installScripts: boolean }`; `type RegistryClient = { packument(name: string): Promise<Packument | undefined>; weeklyDownloads(name: string): Promise<number | undefined> }`.
  - `npmRegistryClient(opts: { cacheDir: string; clock: Clock; fetch?: typeof fetch }): RegistryClient`: the only code that touches the network; answers are cached in `cacheDir` for 24 hours by `clock`.
  - `importedPackages(files: readonly string[], root: string): Promise<{ name: string; file: string; line: number }[]>` (bare specifiers reduced to package names; skips `node:` and Node built-ins, relative paths and `@pinpoint/*`).
  - `checkPackages(input: { files: readonly string[]; manifests: readonly string[]; root: string }, client: RegistryClient, opts: { clock: Clock; popular: readonly string[] }): Promise<Finding[]>`: `high` for a package missing from the registry (message ends with `never install it`); `medium` for one created fewer than 30 days ago, with install scripts, or 1–2 edits from a popular name it is not (`did you mean <name>?`); `low` for fewer than 100 weekly downloads or no repository link.

- [x] **Step 1: Write the failing tests** (a fake `RegistryClient` reads the fixtures; no network)

```ts
it('flags the hallucinated import and manifest entry', async () => {
  const findings = await checkPackages(aiDiff, fixtureRegistry, { clock: fixedClock(AT), popular });
  expect(findings.filter((f) => f.severity === 'high').map((f) => [f.file, f.message])).toEqual([
    ['demo/shopzero/fixtures/ai-diff/package.json', expect.stringMatching(/express-slugify-utils.*never install it$/)],
    ['demo/shopzero/fixtures/ai-diff/slugs.ts', expect.stringMatching(/express-slugify-utils.*never install it$/)],
  ]);
});
it('passes express and zod', async () => { /* ShopZero src and manifest: no findings */ });
it('suggests the popular name for a typo', async () => { /* import from 'expresss' → medium, 'did you mean express?' */ });
it('flags a package created last week', async () => { /* created = AT - 7 days → medium */ });
it('caches registry answers for 24 hours', async () => { /* npmRegistryClient with a counting fake fetch and fixedClock */ });
```

- [x] **Step 2: Run and watch them fail**

Run: `pnpm test packages/guards`
Expected: FAIL, `checkPackages` is missing.

- [x] **Step 3: Implement the import scan, the registry client, the heuristics and `checkPackages`**

- [x] **Step 4: Run the tests and the check**

Run: `pnpm test packages/guards` then `pnpm check`
Expected: PASS.

- [x] **Step 5: Commit (registry and notices in the same commit)**

```bash
git add packages research/registry.yaml THIRD_PARTY_NOTICES.md
git commit -m "reuse(package-hallucination): package guard with registry heuristics [P2.7]"
```

> DONE 2026-12-03. Notes: `popular-npm.json` is the first 1000 names of npm-high-impact 1.13.0's download ranking (MIT; row in `THIRD_PARTY_NOTICES.md`). Besides the plan's signals, slopcheck's naming pattern (`-utils`, `easy-`, ...) is ported: it adds a hint to a missing package and is `medium` on an existing one unless the package is established (at least 10,000 weekly downloads and a year old); the near-popular-name check is skipped for established packages too, and a near name must be within a third of the name's length (so `ms` is not near `ws`). Each use gets one finding with all its reasons and the highest severity. Manifest entries with `workspace:`, `file:`, `link:`, git or URL specs are skipped; `npm:` aliases are checked under their real name. Fixtures were recorded with the real client on 2026-12-03 (`test/fixtures/registry/README.md`).

---

### Task 8: API guard on the typescript@6 compiler API

First step: `/reuse-first api-hallucination` (decision `use`: `typescript-api` = `npm:typescript@6.0.3`, exact).

**Files:**
- Create: `packages/guards/src/api/check-apis.ts`
- Test: `packages/guards/test/apis.test.ts`

**Interfaces:**
- Consumes: `Finding` (core); `loadTypeScript` (Task 6).
- Produces: `checkApis(files: readonly string[], opts: { root: string; tsconfig?: string }): Promise<Finding[]>` builds one program over `files` with the compiler options of `tsconfig` (default `<root>/tsconfig.base.json`) and turns diagnostics 2305 and 2724 (missing export), 2339 and 2551 (missing property) and 2353 and 2561 (unknown object-literal property) into `high` findings, but only when the type or module involved is declared under `node_modules`. The message keeps TypeScript's suggestion (`Did you mean 'caseSensitive'?`).

- [x] **Step 1: Write the failing tests**

```ts
it('flags the hallucinated Express option and method', async () => {
  const findings = await checkApis(['demo/shopzero/fixtures/ai-diff/orders.ts'], { root: REPO_ROOT });
  expect(findings.map((f) => f.message)).toEqual([
    expect.stringContaining("'caseInsensitive'"),
    expect.stringContaining("'sendJson'"),
  ]);
  expect(findings[0]?.message).toContain("Did you mean to write 'caseSensitive'?");
});
it('reports nothing for ShopZero src', async () => {
  expect(await checkApis(await glob('demo/shopzero/src/**/*.ts'), { root: REPO_ROOT })).toEqual([]);
});
it('ignores errors in the project\'s own types', async () => { /* a fixture with a typo on a local interface → [] */ });
```

- [x] **Step 2: Run and watch them fail**

Run: `pnpm test packages/guards`
Expected: FAIL, `checkApis` is missing.

- [x] **Step 3: Implement `checkApis`**

- [x] **Step 4: Run the tests and the check**

Run: `pnpm test packages/guards` then `pnpm check`
Expected: PASS.

- [x] **Step 5: Commit (registry in the same commit)**

```bash
git add packages research/registry.yaml pnpm-lock.yaml
git commit -m "feat(guards): API guard on the TypeScript 6 compiler API [P2.8]"
```

> DONE 2026-12-03. Notes: TypeScript suggests `caseSensitive` (TS2561) but has no suggestion for `sendJson` (TS2339), so only the first finding carries one (the plan's test only asks for that). Whether a module or type is a package's: the module symbol of the import (missing exports), the type of the accessed expression (missing properties) or the object literal's contextual type (unknown literal properties) must be declared under `node_modules`. The fixture with deliberate type errors (`packages/guards/test/fixtures/local-types.ts`) is excluded from the root `tsc` (`exclude: packages/*/test/fixtures` in `tsconfig.json`).

---

### Task 9: Engine server `pinpoint serve --stdio`, and the localize and guard commands

**Files:**
- Create: `packages/cli/src/rpc.ts`, `packages/cli/src/commands/{localize,guard,serve}.ts`
- Modify: `packages/cli/src/main.ts` (commands and usage), `packages/cli/package.json` (`@pinpoint/localize`, `@pinpoint/guards`)
- Test: `packages/cli/test/cli.test.ts` (+3), `packages/cli/test/serve.test.ts`

**Interfaces:**
- Consumes: `shrinkCase`, `isolateCase` (shrink); `coverageProbe`, `localizeCase` (localize); `checkRedos`, `checkPackages`, `checkApis`, `npmRegistryClient` (guards); `httpTarget`, `uiTarget` (replay).
- Produces:
  - `pinpoint localize <caseId> --base-url <url> [--mode http|ui]`: shrinks with a coverage probe, localizes, and prints the top 5 as `<rank>\t<score>\t<file>:<line>\t<fn>\t<first reason>` under a header `RANK\tSCORE\tLINE\tFUNCTION\tWHY`.
  - `pinpoint guard [paths...] [--only package,api,redos]`: prints `<severity>\t<guard>\t<file>:<line>\t<message>` per finding (default paths: `src`), uses `npmRegistryClient` with `<cwd>/.pinpoint/cache/registry`, exit code 0 (findings are output, not errors).
  - `serve(input: NodeJS.ReadableStream, output: NodeJS.WritableStream, io: CliIO): Promise<void>` and `pinpoint serve --stdio`: JSON-RPC 2.0, one JSON object per line. Methods: `cases.list` → `CaseFile[]`; `case.get { id }` → `{ meta, trace, minimal?, ranked? }`; `case.localize { id, baseUrl, mode? }` → `RankedLine[]`; `guard.run { paths, only? }` → `Finding[]`. A `PinpointError` becomes `{ code: -32000, message, data: { code } }`; an unknown method `-32601`; bad JSON `-32700`.

- [x] **Step 1: Write the failing tests**

```ts
it('localize prints the faulty function first', async () => {
  expect(await main(['localize', id, '--base-url', app.url], io)).toBe(0);
  const [header, first] = out().trim().split(String.fromCharCode(10));
  expect(header).toBe('RANK\tSCORE\tLINE\tFUNCTION\tWHY');
  expect(first).toMatch(/^1\t[0-9.]+\tdemo\/shopzero\/src\/checkout\.ts:[0-9]+\tcheckout\t/);
});
it('guard prints the login regex finding', async () => { /* main(['guard', 'demo/shopzero/src', '--only', 'redos']) */ });
it('rejects an unknown --only value as a usage error', async () => { /* exit 2 */ });

// serve.test.ts (PassThrough streams)
it('answers cases.list', async () => {
  const reply = await rpc({ jsonrpc: '2.0', id: 1, method: 'cases.list' });
  expect(reply).toMatchObject({ jsonrpc: '2.0', id: 1, result: [expect.objectContaining({ status: 'recorded' })] });
});
it('maps PinpointError and unknown methods to JSON-RPC errors', async () => { /* -32000 with data.code E_CASE_NOT_FOUND; -32601 */ });
it('answers bad JSON with -32700 and keeps serving', async () => { /* then cases.list still works */ });
```

- [x] **Step 2: Run and watch them fail**

Run: `pnpm install` then `pnpm test packages/cli`
Expected: FAIL, the commands and `serve` are missing.

- [x] **Step 3: Implement `rpc.ts`, `serve`, `localize` and `guard`**

- [x] **Step 4: Run the tests, the check and the commands by hand**

Run: `pnpm test packages/cli`, `pnpm check`; then `pnpm demo --record`, reproduce the bug, and run `pnpm pinpoint localize <id> --base-url http://127.0.0.1:3000` and `pnpm pinpoint guard demo/shopzero/src demo/shopzero/fixtures/ai-diff`.
Expected: PASS; `checkout` is rank 1; the login regex, the hallucinated package and both hallucinated API uses are printed.

- [x] **Step 5: Commit**

```bash
git add packages pnpm-lock.yaml
git commit -m "feat(cli): engine server, localize and guard commands [P2.9]"
```

> DONE 2026-12-03. Changes to this task as written:
> - `pinpoint localize` also takes `--root <dir>` (default: the working directory): where the case's source paths are read for function names. `case.localize` takes `root?` the same way. The CLI test runs ShopZero as a tsx child process (coverage needs it) with its cases in the CLI's `<cwd>/.pinpoint`.
> - `pinpoint guard` reads files and folders (recursively, skipping node_modules, .git, .pinpoint, dist, coverage): source files go to the redos and package guards, TypeScript files to the API guard (with `tsconfig.base.json` or `tsconfig.json` from the working directory), and `package.json` files to the package guard. Messages are printed on one line. `--only` rejects anything but package, api and redos (exit 2).
> - The engine server answers requests concurrently and replies to notifications (no id) with nothing; bad params are -32602, other errors -32603. The usage line now lists the new commands, so the usage test's expected first line changed with it. `CliIO` gained an optional `stdin` for `serve`. Guards export `loadPopularNpm()`.
> - By hand on 2026-12-03: `pnpm demo --record`, a 9-request session ending in the quantity-0 checkout, then `pnpm pinpoint localize <id> --base-url http://127.0.0.1:3000` printed `checkout` at rank 1 (the reduce line 5th, 2.3 s) and `pnpm pinpoint guard demo/shopzero/src demo/shopzero/fixtures/ai-diff` printed the login regex, `express-slugify-utils` in both files and both API uses (7.5 s, registry answers from npm).

---

### Task 10: VS Code extension v1: heatmap, Top suspects, guard diagnostics, Jump to bug

Add the VS Code test tooling to `research/registry.yaml` `tooling:` with exact pins (`@types/vscode` matching `engines.vscode`, `@vscode/test-electron`); no reuse-first run is needed for tooling.

**Files:**
- Create: `packages/vscode/{package.json,src/extension.ts,src/client.ts}`, `packages/vscode/src/model/{heat,suspects,diagnostics}.ts`, `packages/vscode/test/model.test.ts`, `packages/vscode/test/vscode/{run.ts,suite/extension.test.ts}`, `packages/vscode/test/fixtures/workspace/` (a copy of the ShopZero sources and one localized case)
- Modify: `.gitignore` (`.vscode-test/`), `.github/workflows/ci.yml` (a `vscode` job; `xvfb-run` on Linux)

**Interfaces:**
- Consumes: `RankedLine`, `Finding` (core); `pinpoint serve --stdio` (Task 9).
- Produces:
  - `heatColor(score: number): string` (five buckets from cool to hot; a pure function).
  - `type SuspectItem = { label: string; description: string; file: string; line: number; tooltip: string }`; `suspectItems(ranked: readonly RankedLine[], limit?: number): SuspectItem[]` (default 10; `tooltip` lists the reasons).
  - `findingDiagnostics(findings: readonly Finding[]): Map<string, { line: number; message: string; severity: 'error' | 'warning' | 'information' }[]>` (`high` → error, `medium` → warning, `low` → information).
  - `type RpcClient = { request<T>(method: string, params?: unknown): Promise<T>; dispose(): void }`; `connect(command: string, args: readonly string[], cwd: string): RpcClient` (spawns the engine server; default command `node --import tsx <repo>/packages/cli/src/bin.ts serve --stdio`, set by the `pinpoint.serverCommand` setting).
  - Commands `pinpoint.openCase`, `pinpoint.showHeatmap`, `pinpoint.jumpToBug`; a `pinpoint.suspects` tree view. The extension activates when the workspace has a `.pinpoint` folder.
  - Scripts: `test` (Vitest, the model and client) and `test:vscode` (`@vscode/test-electron`, the suite below).

- [x] **Step 1: Write the failing tests**

```ts
// model.test.ts (Vitest)
it('heatColor maps scores to five buckets', () => {
  expect(new Set([0, 0.2, 0.4, 0.6, 0.8, 1].map(heatColor)).size).toBe(5);
  expect(heatColor(1)).toBe(heatColor(0.95));
});
it('suspectItems keeps the ranking and the reasons', () => { /* label 'checkout · checkout.ts:17', tooltip contains the reasons */ });
it('findingDiagnostics maps severities', () => { /* high → error, medium → warning, low → information */ });
it('the RPC client matches replies to requests', async () => { /* against serve() over PassThrough streams */ });

// test/vscode/suite/extension.test.ts (inside VS Code, fixture workspace)
it('registers the commands and the suspects view', async () => { /* the three commands exist after activation */ });
it('jumpToBug opens the top suspect at its line', async () => {
  await vscode.commands.executeCommand('pinpoint.jumpToBug');
  const editor = vscode.window.activeTextEditor;
  expect(editor?.document.uri.path.endsWith('demo/shopzero/src/checkout.ts')).toBe(true);
  expect((editor?.selection.active.line ?? -1) + 1).toBe(REDUCE_LINE);
});
```

- [x] **Step 2: Run and watch them fail**

Run: `pnpm install` then `pnpm test packages/vscode`
Expected: FAIL, the model and client are missing.

- [x] **Step 3: Implement the model, the client and `extension.ts`**

- [x] **Step 4: Run the tests, the check and the VS Code suite**

Run: `pnpm test packages/vscode`, `pnpm check`, then `pnpm --filter @pinpoint/vscode test:vscode`
Expected: PASS.

- [x] **Step 5: Commit**

```bash
git add packages .gitignore .github/workflows/ci.yml research/registry.yaml pnpm-lock.yaml
git commit -m "feat(vscode): heatmap, Top suspects, guard diagnostics and Jump to bug [P2.10]"
```

> DONE 2026-12-03. Changes to this task as written:
> - **A fourth command, `pinpoint.runGuards`**, fills the diagnostics: it calls `guard.run` with the settings `pinpoint.guardPaths` (default `["src"]`) and `pinpoint.guards` (default all three). Without it nothing would produce findings for the extension (no task writes `findings.json`). `pinpoint.serverCommand` is a string array; empty means Node with tsx running this repository's CLI (found by walking up from the extension).
> - **The test build.** VS Code needs a plain extension name, so `test/vscode/run.ts` bundles `src/extension.ts` and the suite with esbuild 0.28.2 into `packages/vscode/.build/` (gitignored) with a manifest named `pinpoint` (publisher `pinpoint`), then runs VS Code 1.146.0 on the fixture workspace with `--disable-extensions`. The suite uses a small runner with `node:assert` (no mocha); `packages/vscode/vitest.config.ts` keeps Vitest to `test/*.test.ts`.
> - **Jump to bug** goes to `ranked[0]` of the fixture's real localized case, which is line 12 of `checkout` (the function-level tie noted under Task 2), so the suite checks the fixture's own top suspect rather than the reduce line. The fixture case was made with the real pipeline (tsx process, shrink with coverage, localize) and kept without its `runs/`; `.gitignore` re-includes its `.pinpoint/`.
> - The model test imports `serve` from `@pinpoint/cli` (now exported from `main.ts`); `rpcClient(input, output)` is the stream-level client that `connect` wraps. Locally on Windows the VS Code suite takes about 2 min 45 s including the first download.

---

### Task 11: Gate M2 end-to-end test

**Files:**
- Create: `e2e/localize.e2e.test.ts` (`e2e/helpers/app-process.ts` exists since Task 1)
- Modify: `vitest.e2e.config.ts` (project `localize`: `include ['e2e/localize.e2e.test.ts']`, same timeouts as `spine`), `.github/workflows/ci.yml` (the `e2e` job runs `--project spine` and `--project localize`)

**Interfaces:**
- Consumes: everything above.
- Uses: `startShopZeroProcess(opts: { casesDir: string; fixed?: boolean }): Promise<{ url: string; stop(): Promise<void> }>` from Task 1 (spawns `tsx demo/shopzero/src/main.ts --test-mode --record --port 0 --cases <dir>` with `process.execPath` and reads the URL from its first line; the gate measures coverage in a real tsx process, as a user's app would run).

- [x] **Step 1: Write the failing e2e tests**

```ts
it('M2 (localize): the faulty function ranks first and the faulty line is in the top 5', async () => {
  const requests = await scriptedHttpSession(app.url, 'e2e-localize', seededRng(7), 60);
  const handle = await onlyCase(store);
  const target = httpTarget(app.url);
  await shrinkCase(handle, target, { coverage: coverageProbe(target) });
  const ranked = await localizeCase(handle, { root: REPO_ROOT });
  expect(ranked[0]).toMatchObject({ file: 'demo/shopzero/src/checkout.ts', fn: 'checkout' });
  expect(ranked.slice(0, 5).some((r) => r.file === 'demo/shopzero/src/checkout.ts' && r.line === REDUCE_LINE)).toBe(true);
  console.info(`M2 localize: ${requests} requests -> top ${ranked[0]?.fn} (${ranked[0]?.file}:${ranked[0]?.line})`);
});
it('M2 (guards): the login regex is super-linear; the hallucinated import and API call are flagged', async () => {
  const [redos] = await checkRedos(SHOPZERO_SRC, REPO_ROOT);
  expect(classifyCurve(redos?.proof?.curve as TimingCurve)).toBe('super-linear');
  expect(await checkPackages(AI_DIFF, fixtureRegistry, { clock: fixedClock(AT), popular }))
    .toContainEqual(expect.objectContaining({ severity: 'high', file: 'demo/shopzero/fixtures/ai-diff/slugs.ts' }));
  expect((await checkApis(AI_DIFF.files, { root: REPO_ROOT })).length).toBe(2);
  console.info(`M2 guards: redos curve ${JSON.stringify(redos?.proof?.curve)}`);
});
```

AI stays off: nothing in these tests imports `@pinpoint/llm`.

- [x] **Step 2: Run and watch them fail**

Run: `pnpm e2e --project localize`
Expected: FAIL until the glue the test needs exists.

- [x] **Step 3: Implement the helper and any glue the test exposes** (no changes to earlier contracts; if one is needed, note it under the task and update its tests first)

- [x] **Step 4: Run the gate**

Run: `pnpm check`, `pnpm e2e --project spine`, `pnpm e2e --project localize` and `pnpm --filter @pinpoint/vscode test:vscode`, locally and in CI on both OSes.
Expected: PASS. The M2 lines show `checkout` first and a super-linear curve.

- [x] **Step 5: Commit, then plan Phase 3**

```bash
git add -A
git commit -m "test(e2e): gate M2 localize and guards [P2.11]"
```

Then run `/plan-next-phase 3`.

> STATUS 2026-12-03: gate M2 passes locally on Windows. `pnpm e2e --project localize`: `M2 localize: 65 requests -> top checkout (demo/shopzero/src/checkout.ts:12), reduce line at rank 5` and `M2 guards: redos curve` 0.8, 7.5, 91, 1599 ms at n = 12, 16, 20, 24, then a timeout. `pnpm check` (202 tests), `pnpm e2e --project spine` (M1 http 65 -> 4 steps in 36 replays, ui 60 -> 4 in 30) and the VS Code suite (4 of 4) pass. Notes: `startShopZeroProcess` exists since Task 1 (signature `{ casesDir, fixed? }`); the guards test reads the same recorded registry answers as `packages/guards`; a third test checks that no package on the path depends on `@pinpoint/llm`. CI run 47154091425 (commit eb91923): `check`, `e2e` (spine and localize) and `vscode` green on ubuntu-latest and windows-latest; run 47153522429 (Task 10) also green. Gate M2 passed. Still open: `/plan-next-phase 3`.

---

## Self-review notes (done while writing)

- Spec coverage: §4 rows P2.1–P2.10 map one to one onto Tasks 1–10; Task 11 is Gate M2. The CLI commands `localize` and `guard` from §3.4 sit in Task 9 with the engine server. §3.3's `contextPack` is in Task 2 (Phase 3's repair consumes it).
- Name check: `CoverageProbe`, `coverageProbe`, `LineHits`, `buildSpectrum`, `rankLines`, `localizeCase`, `isolate`, `isolateCase`, `shrinkValues`, `testSteps`, `checkRedos`, `checkPackages`, `checkApis`, `loadTypeScript` and `serve` are spelled the same in every task that uses them.
- Review Focus: each of the five items names its test in the task that owns the code.
- [H] tags follow §4 and §7: Task 1 (function level), Task 2, Task 5 (ReDoS only), Task 6.

## Execution handoff

Recommended: run this plan natively in one Claude Code session, one task at a time. Tasks 2 and 3 need Python for their parity generators (see Prerequisites); Tasks 6–8 can go before them if Python is not ready, since they only depend on Task 5. Ask for one independent review of the whole branch at the M2 gate.
