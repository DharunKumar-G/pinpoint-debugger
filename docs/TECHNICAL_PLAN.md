# Pinpoint: technical plan (master)

Version 1, 2026-12-03. This file fixes the build order, the contracts between packages and the gate for each phase.
The reasons behind the design are in `docs/DESIGN.md`. Detailed, test-first task lists are in `docs/plans/`.

## 0. How Claude Code uses this file

- Work one phase at a time, and one task at a time from that phase's detailed plan.
- Phase 1's detailed plan exists: `docs/plans/2026-12-03-phase-1-spine.md`. For any later phase, run `/plan-next-phase <N>` once the previous gate passes; it expands §4 into a test-first plan against the code that actually exists.
- A task that implements a technique from a paper starts with `/reuse-first <registry-id>`. The ids are in the task tables below.
- Assumptions: 3 developers (tracks A, B, C), Windows and Linux machines, 20 weeks. `[H]` marks the 24-hour hackathon cut in §7.

## 1. System at a glance

```mermaid
flowchart LR
  subgraph Surfaces
    CLI --- VSC[VS Code] --- MCP --- DASH[Dashboard]
  end
  Surfaces -->|JSON-RPC / direct import| Engine
  subgraph Engine
    REC[recorder] --> REP[replay] --> SHR[shrink] --> LOC[localize] --> FIX["repair (only LLM user)"]
    EXP[explore] --> CASE[(case file)]
    GRD[guards] --> CASE
    REC & REP & SHR & LOC & FIX <--> CASE
  end
```

A case is one bug: a folder under `.pinpoint/cases/<id>/`. Every module reads it and adds evidence. The CLI calls packages directly; the VS Code extension and the dashboard talk to `pinpoint serve --stdio` (JSON-RPC, Phase 2); the MCP server wraps the same functions (Phase 3).

## 2. Global constraints (copied into every phase plan)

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

## 3. Contracts

### 3.1 Case file, schema version 1

Implemented with zod in `packages/core/src/schema.ts`; the TypeScript types are `z.infer` of these schemas.

```ts
export const SCHEMA_VERSION = 1;
export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface HttpStep {
  id: string;                        // "s0001": unique in a trace, in recorded order
  kind: 'http';
  t: number;                         // ms since session start
  method: HttpMethod;
  path: string;                      // may contain {{var}}: "/api/cart/{{cartId}}/items"
  body?: unknown;                    // JSON; string leaves may be "{{var}}"
  response?: { status: number; body?: unknown };
  binds?: Record<string, string>;    // var -> JSON Pointer into the response body: { cartId: "/cartId" }
  uses?: string[];                   // vars referenced by path or body, sorted
}

export interface UiStep {
  id: string;
  kind: 'ui';
  t: number;
  action: 'goto' | 'click' | 'fill' | 'press';
  target?: string;                   // "testid=checkout-button" or 'role=button[name="Checkout"]'
  value?: string;                    // path for goto, text for fill, key for press
}

export type Step = HttpStep | UiStep;

export interface FailureSignature {
  kind: 'exception' | 'http5xx' | 'timeout' | 'console-error';
  type?: string;                     // "TypeError"
  message: string;                   // normalised: numbers -> <n>, uuids -> <uuid>, long hex -> <hex>, LF
  frames: string[];                  // up to 3 in-app frames: "demo/shopzero/src/checkout.ts:checkout"
  route?: string;                    // "POST /api/checkout"
  status?: number;
  hash: string;                      // first 16 hex chars of sha256 over [kind, type, message, frames, route, status]
}

export interface Trace {
  schemaVersion: 1;
  sessionId: string;
  app: { name: string; baseUrl: string };
  steps: Step[];
  deps: Record<string, string[]>;    // stepId -> ids of the steps that produce what it uses
  failure?: FailureSignature;
}

export type Verdict = 'PASS' | 'FAIL' | 'UNRESOLVED';

export interface RunRecord {
  id: string;                        // "r0001"
  stepIds: string[];
  verdict: Verdict;
  signature?: FailureSignature;
  durationMs: number;
  flaky?: boolean;
  reason?: string;                   // for UNRESOLVED: "unbound:cartId", "timeout", "locator:testid=qty-p2", "deps:s0004<-s0001"
  coverageFile?: string;             // Phase 2: "runs/r0001.coverage.json"
}

export interface MinimalRecipe {
  stepIds: string[];
  steps: Step[];
  from: number;                      // number of steps in the original trace
  partial?: boolean;                 // true when the time budget ran out
}

export type CaseStatus = 'recorded' | 'reproduced' | 'shrunk' | 'localized' | 'fixed';

export interface CaseFile {
  schemaVersion: 1;
  id: string;                        // "c-20261203-153012-a1b2c3"
  createdAt: string;                 // ISO 8601
  sessionId: string;
  status: CaseStatus;
  signature?: FailureSignature;
}
```

Shapes introduced later. Each phase plan finalises them and adds them to `schema.ts`:

```ts
export type LineHits = Record<string, Record<number, number>>;   // posix file -> line -> hit count     (P2)
export interface SpectrumRow { file: string; line: number; ef: number; ep: number; nf: number; np: number; ochiai: number; tarantula: number } // P2
export interface RankedLine { file: string; line: number; fn?: string; score: number; reasons: string[] }  // P2
export interface Finding {                                                                                 // P2
  id: string; guard: 'package' | 'api' | 'redos' | 'crypto' | 'secret';
  file: string; line: number; severity: 'low' | 'medium' | 'high'; message: string; proof?: Record<string, unknown>;
}
export interface Patch { id: string; diff: string; origin: 'single' | 'best-of-n' | 'rsa'; round?: number; parents?: string[] } // P3
export interface GateResult { gate: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8; name: string; pass: boolean; detail?: string }             // P3
export interface GateReport { patchId: string; results: GateResult[]; allGreen: boolean }                                       // P3
```

### 3.2 Case folder

```
.pinpoint/                        gitignored
  cases/<caseId>/
    case.json                    CaseFile
    trace.json                   Trace
    runs/<runId>.json            RunRecord (+ <runId>.coverage.json from Phase 2)
    minimal.json                 MinimalRecipe
    spectrum.json                SpectrumRow[]                 (P2)
    findings.json                Finding[]                     (P2)
    patches/<patchId>.diff       + <patchId>.gates.json        (P3)
    repro.test.ts                exported HTTP regression test
    repro.spec.ts                exported Playwright regression test
    report.md                    bug story                     (P3)
  cache/                         registry lookups, coverage scratch
```

### 3.3 Package APIs

Phase 1 signatures are exact; the detailed plan's Interfaces blocks are the authority. Later phases are sketches that their plans will finalise against the real code.

| Package | Phase | Main exports |
| --- | --- | --- |
| `core` | 1 | `SCHEMA_VERSION`, schemas and types of §3.1, `parseTrace`, `writeJson`, `readJson`, `stableStringify`, `toPosix`, `normalizeMessage`, `inAppFrames`, `makeSignature`, `sameFailure`, `Clock`/`systemClock`/`fixedClock`, `Rng`/`seededRng`, `PinpointError`, `openCaseStore` (`CaseStore`, `CaseHandle`) |
| `recorder` | 1 | `pinpointRecorder(opts)` → `{ before, after, lastFailure }`; `templatize(recorded)` → `{ steps, deps }`; browser script `packages/recorder/browser/recorder.js` |
| `replay` | 1 | `Target`, `httpTarget`, `uiTarget`, `runSteps`, `runUiSteps`, `judge`, `makeTester` |
| `shrink` | 1, 2, 4 | `ddmin`, `violatesDeps`, `shrinkCase`; later `isolate` (P2), `shrinkValues` (P2), `bisectEdits` (P4) |
| `report` | 1, 3 | `exportHttpTest`, `exportPlaywrightTest`, `writeRepro`; later `writeReport` (P3, the only report code that may use `@pinpoint/llm`) |
| `cli` | 1+ | `main(argv, io)`; commands in §3.4 |
| `localize` | 2 | `startCoverage(target)`, `takeCoverage(target)` → `LineHits`; `buildSpectrum(runs, hits)`; `ochiai(ef, ep, F)`; `tarantula(ef, ep, F, P)`; `rankLines(rows, { frames?, findings? })`; `contextPack(ranked, root, k = 5)` |
| `guards` | 2, 4 | `checkPackages`, `checkApis`, `findRegexes`, `analyzeRegex`, `timeRegex` (worker), `cryptoRules`, `scanSecrets` → `Finding[]` |
| `explore` | 3 | `inferSpec(traces)`, `runSchemathesis(spec, baseUrl, opts)`, `crossUserCheck(spec, baseUrl, users)` |
| `llm` | 3 | `ModelProvider { id; complete(req): Promise<string> }`, providers (Azure OpenAI, Anthropic, OpenAI, Ollama), `withCassette(provider, file, mode)` |
| `repair` | 3 | `buildContext(handle)`, `runGates(patch, handle, target)` → `GateReport`, `repairLadder(handle, target, provider, opts)`, `verifiedRsa(ctx, provider, gates, { N, K, T })` |
| `mcp` | 3 | MCP server exposing §3.5 |
| `vscode` | 2, 3 | commands `pinpoint.openCase`, `pinpoint.showHeatmap`, `pinpoint.jumpToBug`, `pinpoint.applyVerifiedFix` |
| `dashboard` | 4 | static web app over case folders, with an rrweb player |

### 3.4 CLI

```
pinpoint cases                                                  list cases
pinpoint show <caseId>                                          one case in detail
pinpoint shrink <caseId> --base-url <url> [--mode http|ui] [--repeats N] [--budget-ms N]
pinpoint export <caseId> [--kind http|playwright]
pinpoint localize <caseId> --base-url <url>                     (P2)
pinpoint guard [paths...] [--only package,api,redos,crypto,secret]   (P2, P4)
pinpoint serve --stdio                                          (P2) JSON-RPC for VS Code and the dashboard
pinpoint explore --base-url <url> [--spec openapi.json]         (P3)
pinpoint fix <caseId> --base-url <url> [--model <provider:model>] [--strategy single|best-of-n|rsa]   (P3)
pinpoint bisect <caseId> --good <ref> [--bad <ref>]             (P4)
```

### 3.5 MCP tools (Phase 3)

`reproduce(caseId)` → verdict and signature · `shrink(caseId)` → minimal recipe · `localize(caseId)` → ranked lines · `check_imports(paths)` → findings · `check_regex(paths)` → findings · `verify_patch(caseId, diff)` → `GateReport` · `get_case(caseId)` → summary.
Every tool is a thin wrapper over the package functions above, and none of them calls a model.

## 4. Phases, tasks and gates

Track A: capture and shrink · Track B: localize and surfaces · Track C: guards, Explorer and AI.

### Phase 1: Spine (weeks 1–6). Detailed plan: `docs/plans/2026-12-03-phase-1-spine.md`

| ID | Task | Package | Reuse id | Track | Cut |
| --- | --- | --- | --- | --- | --- |
| P1.1 | Workspace scaffold and case-file schema | core | — | all | [H] |
| P1.2 | Core utilities: JSON, signatures, Clock/Rng, case store | core | — | A | [H] |
| P1.3 | ShopZero demo app with the quantity-0 bug | demo | — | B | [H] |
| P1.4 | HTTP recorder middleware and templatize | recorder | producer-consumer | A | [H] |
| P1.5 | HTTP replayer and oracle | replay | — | A | [H] |
| P1.6 | ddmin port with parity vectors | shrink | ddmin | C | [H] |
| P1.7 | shrinkCase with dependency pre-check | shrink | producer-consumer | C | [H] |
| P1.8 | HTTP regression-test export | report | — | B | [H] |
| P1.9 | CLI: cases, show, shrink, export | cli | — | B | [H] |
| P1.10 | UI mode: browser recorder, Playwright replay and export | recorder, replay, report | ui-replay | B | optional |
| P1.11 | Gate M1 end-to-end test | e2e | — | all | — |

**Gate M1 (week 6):** `pnpm check` and `pnpm e2e --project spine` pass on Ubuntu and Windows CI. The spine tests record a 60-request HTTP session and a 60-action UI session, each ending in the quantity-0 crash, and shrink each to at most 5 steps (including the quantity-0 change and the checkout). The exported Vitest test (HTTP) and Playwright test (UI) fail on buggy ShopZero and pass with `--fixed`.

### Phase 2: Localize and guards (weeks 7–10)

| ID | Task | Package | Reuse id | Track | Cut |
| --- | --- | --- | --- | --- | --- |
| P2.1 | Per-run server coverage in process (inspector), mapped to TS lines | localize, recorder | v8-coverage, source-maps | B | [H] function level |
| P2.2 | Spectrum, Ochiai and Tarantula, ranking with crash-stack and guard tie-breaks | localize | sbfl-ochiai | B | [H] |
| P2.3 | dd isolation and nearest-passing-run coverage diff | shrink, localize | dd-isolate, nearest-neighbor | A | — |
| P2.4 | Value shrinking after ddmin | shrink | — | A | — |
| P2.5 | ShopZero bugs 2–4: ReDoS login regex, hallucinated import fixture, hallucinated API call | demo | — | C | [H] ReDoS only |
| P2.6 | ReDoS guard: extraction, recheck, worker timing curve, verified rewrite | guards | redos-detect | C | [H] |
| P2.7 | Package guard: imports and manifests, cached registry client, age/downloads/repo/install scripts, name lists | guards | package-hallucination | C | — |
| P2.8 | API guard on the typescript@6 compiler API | guards | api-hallucination | C | — |
| P2.9 | Engine server `pinpoint serve --stdio` | cli | — | B | — |
| P2.10 | VS Code extension v1: heatmap, Top suspects, guard diagnostics, Jump to bug | vscode | — | B | — |

**Gate M2 (week 10):** `pnpm e2e --project localize` passes with AI off. For the quantity-0 bug, the faulty function ranks first and the faulty line is in the top 5. The login regex is flagged with a timing curve that grows super-linearly. The hallucinated import and API call are flagged. The VS Code extension tests pass.

### Phase 3: Repair and agents (weeks 11–14)

| ID | Task | Package | Reuse id | Track | Cut |
| --- | --- | --- | --- | --- | --- |
| P3.1 | `@pinpoint/llm`: provider interface, four providers, cassettes | llm | — | C | [H] one provider |
| P3.2 | Context pack builder with a size budget, excluding `BUGS.md` and secrets | repair | — | C | [H] |
| P3.3 | Apply patches in a temporary git worktree; the eight gates | repair | patch-validation | A | [H] gates 2–4 |
| P3.4 | Repair ladder: single shot, best of N, Verified RSA | repair | rsa-aggregation | C | — |
| P3.5 | MCP server | mcp | mcp-server | B | — |
| P3.6 | Explorer: spec inference, Schemathesis subprocess, failures imported as cases | explore | restful-fuzzing | A | — |
| P3.7 | Cross-user checker and ShopZero bug 5 (orders IDOR) | explore, demo | producer-consumer | A | — |
| P3.8 | VS Code: Apply verified fix with the gate checklist | vscode | — | B | — |

The eight gates, in order: (1) patch applies and type-checks; (2) the minimal recipe passes and reaches its last step; (3) the full original recording passes; (4) every run that passed during shrinking still passes with the same responses; (5) existing tests pass; (6) no new guard findings; (7) no swallowed errors and no large deletions; (8) neighbouring inputs do not crash.

**Gate M3 (week 14):** `pnpm e2e --project repair` passes with cassettes: Verified RSA produces an all-green patch for the quantity-0 bug, the MCP tool `verify_patch` returns a `GateReport`, and the Explorer finds the orders IDOR.

### Phase 4: Extend and evaluate (weeks 15–18)

| ID | Task | Package | Reuse id | Track |
| --- | --- | --- | --- | --- |
| P4.1 | AI-edit bisect: `git bisect` over commits, ddmin over diff hunks | shrink | change-dd | A |
| P4.2 | Crypto rules, secrets scan, ShopZero bug 6 (Math.random reset token) | guards | crypto-rules, secrets-scan | C |
| P4.3 | Page grouping for UI shrinking | shrink | hdd | A |
| P4.4 | Value predicates (stretch) | localize | stat-predicates | B |
| P4.5 | Dashboard: case browser, shrink animation, rrweb player | dashboard | session-recording | B |
| P4.6 | Bug zoo of 5–8 AI-built apps, bench harness, experiments E1–E5 | bench | package-hallucination | all |

Stretch, only if Phase 4 finishes early: invariant mining from passing runs (`dynamic-invariants`), why-questions over recordings (`why-slicing`), and an organisation-wide batch-GCD key scan (`batch-gcd`).

**Gate M4 (week 18):** `pnpm bench` writes result JSON and charts for experiments E1–E4 from `docs/DESIGN.md`, and the user-study protocol for E5 is ready.

### Phase 5: Ship (weeks 19–20)

P5.1 packaging (tsup CLI bundle, VSIX, MCP server package, README quickstart) · P5.2 demo video and final report.
**Gate M5:** a CI job clones the repo fresh and runs the README quickstart on Ubuntu and Windows.

## 5. Reuse map

Summary of `research/registry.yaml` as of 2026-12-03. The registry is the authority.

| Need | Decision | Source | License |
| --- | --- | --- | --- |
| ddmin | port, with parity vectors already generated | The Debugging Book `DeltaDebugger.ddmin` | MIT |
| dd isolation, change isolation | port | The Debugging Book (DeltaDebugger, ChangeDebugger) | MIT |
| Ochiai, Tarantula | reimplement, with vectors from the book's `middle()` example | The Debugging Book `StatisticalDebugger` | MIT |
| Coverage | use | `node:inspector` + `v8-to-istanbul` | MIT / ISC |
| UI replay | use | Playwright | Apache-2.0 |
| Visual session replay | use | rrweb | MIT |
| Stateful API fuzzing | subprocess | Schemathesis 4.34.4 | MIT |
| ReDoS detection | use | recheck 4.6.2 | MIT |
| Package hallucination | reimplement; port slopcheck heuristics; evaluate on the paper's prompts | Spracklen et al. data, slopcheck | MIT |
| API hallucination | use | TypeScript 6 compiler API | Apache-2.0 |
| Recursive Self-Aggregation | port the loop; official repo shows no license, so reference only | paper; llm-rsa (Apache-2.0) for a prompt | — |
| Secrets | use | secretlint | MIT |
| MCP | use | MCP TypeScript SDK | MIT |
| Patch validation ideas | reference | Agentless, AutoCodeRover (custom license: do not copy) | — |

## 6. Test strategy

- **Unit tests** per package (Vitest), run by `pnpm check`.
- **Parity tests** for every port: vectors in `bench/parity/<id>/vectors.json`, produced by running the original code.
- **Integration tests** start ShopZero on port 0 in test mode inside the test.
- **Gate tests** in `e2e/`, one Vitest project per gate (`spine`, `localize`, `repair`).
- **Determinism tests:** every persisted output is produced twice and compared byte for byte.
- **LLM cassettes:** model calls are recorded once, with real keys, by a developer, and replayed in tests. CI never calls a model.
- **Windows:** CI matrix on both OSes from Task 1. Tests that spawn processes use `process.execPath`.

## 7. Hackathon cut [H]: 24 hours, 3 people

HTTP mode only. A static HTML page stands in for VS Code. There is no Explorer.

| Hours | Track A | Track B | Track C |
| --- | --- | --- | --- |
| 0–3 | P1.1 (together), then P1.2 | P1.3 ShopZero | P1.6 ddmin port (vectors already exist) |
| 3–9 | P1.4 recorder, P1.5 replayer | ShopZero UI page, P1.8 export | P2.5 ReDoS login bug, P2.6 recheck + timing only |
| 9–14 | P1.7 shrinkCase | P1.9 CLI | P2.6 rewrite check, live freeze demo |
| 14–18 | help B | P2.1 + P2.2 at function level; static heatmap page | P3.1 one provider, P3.2 context pack |
| 18–21 | P3.3 gates 2–4 | demo page polish | single-shot fix through gates 2–4 |
| 21–24 | rehearse the 5-minute demo; cut anything that is not working | | |

## 8. Risks and their mitigations in code

| Risk | Mitigation built into the plan |
| --- | --- |
| Replays are not deterministic | test-mode reset route, counter IDs, `page.clock`, `repeats` voting with `flaky` flags (P1.5) |
| Shrinking is slow | HTTP-level replay first, dependency pre-check that skips replays (P1.7), outcome cache in ddmin, time budget with partial results |
| Coverage mapping breaks | server-side coverage first, in process; browser coverage later |
| AI patches that cheat | gates 2, 4, 7 and 8 (P3.3) |
| Untrusted code | guards never install packages; replays of third-party apps run in Docker (Phase 4 bug zoo) |
| Model cost | small local models through Ollama, capped N and T, stop at the first all-green patch |
| Scope creep | gates are fixed; when one slips, cut stretch items in the next phase, never the gate |

## 9. Open questions for the team

- How long is the hackathon, and what is its theme? §7 assumes 24 hours.
- Which model credentials are available (Azure OpenAI, Anthropic, OpenAI), and can everyone run Ollama locally?
- Who owns tracks A, B and C?
