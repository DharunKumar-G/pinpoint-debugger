# Phase 3 (Repair and agents) Implementation Plan

> **For agentic workers:** do one task at a time, exactly as written. Steps use checkbox (`- [ ]`) syntax for tracking; tick them as you go. Each task: failing test -> run (FAIL) -> implement -> run (PASS) -> `pnpm check` -> commit `<type>(<pkg>): <summary> [P3.N]`. The exact test code is written under each task when it starts (DONE notes record what changed).

**Goal:** Gate M3: `pnpm e2e --project repair` passes offline with LLM cassettes: Verified RSA produces an all-green patch for the quantity-0 bug, the MCP tool `verify_patch` returns a `GateReport`, and the Explorer finds the orders IDOR (ShopZero bug 5). The model only drafts; eight deterministic gates decide.

**Architecture:** `@pinpoint/llm` (one `ModelProvider` interface, five providers, cassettes). `@pinpoint/repair`: context pack with a size budget and redaction; a workspace layer (temporary git worktree, the main checkout's `node_modules` linked in, the app launched from `pinpoint.config.json`); the eight gates (subpath `@pinpoint/repair/gates`, which never loads model SDKs); the ladder single shot -> best of N -> Verified RSA. `@pinpoint/mcp` wraps package functions over stdio. `@pinpoint/explore`: spec inference, Schemathesis subprocess, cross-user checker. VS Code gains Apply verified fix.

**Tech Stack:** Phase 2's stack plus, pinned exactly at task time: `@anthropic-ai/sdk` and `openai` (providers; Ollama over `fetch`, Claude Code through `claude -p`), `@modelcontextprotocol/sdk@1.32.2`, `schemathesis==4.34.4` (Python CLI in `.venv` locally, pip in CI).

**Spec:** `docs/DESIGN.md` (modules 5 Explorer, 7 Repair loop; "Where AI goes"; "What to ship") and `docs/TECHNICAL_PLAN.md` §2-§5 (constraints, contracts incl. §3.5 MCP tools, Phase 3 rows, reuse map).

## Prerequisites

- Gate M2: CI run 47154091425 (commit e625655) green; re-run locally on 2026-12-04 (`pnpm check` 202 tests, `pnpm e2e --project localize` 3/3).
- Model for recording cassettes (user decision, 2026-12-04): the Claude Code CLI (`claude -p`) with the developer's own login. No API keys or Ollama on the dev machine. CI only replays cassettes.
- Python 3.12 `.venv` (Phase 2) gets `schemathesis==4.34.4` in Task 8.

## Plan corrections (drift against the code, 2026-12-04)

1. **Model call shape:** §3.3's `complete(req): Promise<string>` stays. The request is `{ system?, messages: {role, content}[], maxTokens? }`, and the model comes from a provider spec such as `claude-code:claude-opus-5-5`.
2. **A fifth provider, `claude-code`**, is added by the user's decision; it is the one used to record cassettes. The Anthropic provider defaults to `claude-opus-5-5`, sets effort explicitly, and sends `fallbacks: "default"` (per the claude-api skill).
3. **`pinpoint fix` takes no `--base-url`.** The gates start the app themselves from `pinpoint.config.json`, once for the baseline (HEAD) and once for the patched worktree. The new root config file is validated with zod.
4. **Patches are edit blocks, not raw diffs.** The model returns JSON edits `{file, search, replace}`. We apply them in the worktree, and `git diff` produces `Patch.diff`. `verify_patch(caseId, diff)` takes a unified diff and runs `git apply`.
5. **Replay gains two `runSteps` options:** `headers` (extra request headers) and `keepResponses` (`RunOutcome.responses`). Gate 4 and the cross-user checker need them. No case-file shape changes.
6. **New case files:** `patches/<id>.json` (`Patch`), `patches/<id>.diff` and `patches/<id>.gates.json` (`GateReport`). The schemas are added to `schema.ts`; existing shapes do not change, so `SCHEMA_VERSION` stays 1.
7. **ShopZero's own tests:** the tests that assert planted (buggy) behaviour move to `demo/shopzero/test/modes.test.ts`. Gate 5 runs only the configured app tests (`app.test.ts`). Otherwise any real fix would "fail existing tests".
8. **The answer is visible in the prompt.** By the demo rules, ShopZero keeps its fixed variant inside the same function (`if (opts.fixed && billable.length === 0)`), so the context pack shows the model the answer. M3 therefore proves the pipeline, not the model's skill. The bug zoo in Phase 4 measures skill.
9. **Not built this phase:**
   - "variable values at the failure" in the context pack (no value capture exists);
   - the "installed package's real API" section beyond API-guard findings;
   - the Explorer's ReDoS attack-string checker;
   - `writeReport`.
   None of these is in the §4 table for Phase 3; they go to Phase 4/5.
10. **The IDOR is not a crash,** so it is not a case. `crossUserCheck` returns `AccessViolation[]`, which the CLI and the e2e test print and assert.
11. **The answer key stays out:** `BUGS.md`, `.env*` and anything outside the project root never enter a context pack, prompt or cassette. A test scans the cassettes for every line of `BUGS.md`.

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

## Review Focus (the failure modes no task tests yet; each test goes in the task that owns the code)

1. **Bad edits from the model:** a `search` text that is missing, appears twice, or names a file outside the root, or a reply that is not JSON or is wrapped in code fences. Each must become a gate-1 failure with a reason, never a crash. *Task 6:* `parseEdits: fenced JSON, missing search, duplicate search and ../ paths are rejected with reasons`.
2. **Cheating patches:** a `try/catch` returning `{}` around checkout, or deleting the route. *Task 5:* `gate 7: a catch that swallows the error fails` and `gate 7: deleting 40 lines for 2 added fails`. *Task 4:* `gate 4: a changed response body fails`.
3. **Worktree and app cleanup** when the app fails to start or hangs (Windows file locks). *Task 3:* `withWorkspace: the worktree and the app process are gone after a start failure`.
4. **Secrets and the answer key leaking into prompts or cassettes.** *Task 2:* `buildContext: passwords are redacted and BUGS.md never appears`. *Task 11:* a scan of every cassette for each line of `BUGS.md`.
5. **Cassette keys differing between record (Windows) and replay (Linux)** because of ports, temp paths, timings or CRLF in gate details or prompts. *Task 4:* `gate details hold no port, absolute path or duration`. *Task 1:* `cassette key is stable for equal requests and independent of key order`.

## File map

```
packages/llm/        src/{index,types,spec,cassette,providers/{anthropic,openai,azure,ollama,claude-code}}.ts
                     test/{cassette,spec,providers}.test.ts
packages/core/       src/schema.ts (+Patch, GateResult, GateReport, ProjectConfig)
packages/replay/     src/http-runner.ts (headers, keepResponses)
packages/repair/     src/{index,context,prompts,edits,ladder,rsa,persist,config}.ts
                     src/workspace/{worktree,launch}.ts
                     src/gates/{index,run,apply-typecheck,replays,tests,guards,diff-rules,neighbours}.ts
                     test/{context,workspace,gates,diff-rules,neighbours,edits,ladder,rsa}.test.ts
packages/mcp/        src/{index,server,tools}.ts                       test/mcp.test.ts
packages/explore/    src/{index,infer-spec,schemathesis,import-failures,cross-user}.ts
                     test/{infer-spec,schemathesis,cross-user}.test.ts, test/fixtures/schemathesis/*
packages/cli/        src/commands/{fix,explore,mcp}.ts, src/commands/serve.ts (+case.patches, patch.apply)
packages/vscode/     src/model/fixes.ts, src/extension.ts (pinpoint.applyVerifiedFix), test/model.test.ts,
                     test/vscode/suite/extension.test.ts, test/fixtures/workspace/.pinpoint/cases/…/patches/*
demo/shopzero/       src/{auth,store,app}.ts (tokens, 2nd user, GET /api/orders/:orderId), test/modes.test.ts,
                     BUGS.md (bug 5)
e2e/                 repair.e2e.test.ts, cassettes/m3.json, helpers/app-process.ts (uses repair's launcher)
pinpoint.config.json (app start, typecheck, tests, guardPaths)
vitest.e2e.config.ts (+repair), .github/workflows/ci.yml (+repair, Python and Schemathesis)
```

---

### Task 1: `@pinpoint/llm`: providers and cassettes [H one provider]

**Produces:**
- `ModelRequest`, `ModelProvider { id; complete(req) }`, `parseModelSpec('anthropic:claude-opus-5-5')`, `providerFromSpec(spec, deps)`.
- Five providers: anthropic (SDK), openai and azure (`openai` SDK), ollama (`fetch`), and claude-code (spawns `claude -p --output-format json --model <m>` with the prompt on stdin, in an empty temp dir, without `CLAUDECODE` in the environment).
- `withCassette(provider, file, mode: 'replay'|'record'|'auto')`. The key is the first 16 hex characters of sha256 over `stableStringify({provider, model, request})`. Entries are kept sorted and written with `writeJson`. A miss in replay mode throws `E_CASSETTE_MISS`, naming the file and how to re-record.

**Steps:**
1. `/reuse-first` for the new dependencies: pin exact versions and add tooling rows.
2. Check the `claude -p` flags against `claude --help` and record the exact command in the registry `tooling` note.
3. Tests, all with an injected fetch, SDK client and spawn; never a live call:
   - each provider builds the right request and reads the text out of the reply;
   - an Anthropic refusal throws `E_MODEL_REFUSAL`;
   - a non-zero exit from claude-code throws with stderr.
4. Cassette tests: replay hit, a miss throws, record writes sorted entries, a key does not depend on object key order, and a second write is byte-identical.
5. Implement, run `pnpm check`, commit `feat(llm): …`. Extend the boundaries test with `openai` already listed.

- [x] Step 1: failing tests written and run (FAIL)
- [x] Step 2: implemented; tests PASS
- [x] Step 3: `pnpm check` green; registry/NOTICES updated if reused
- [x] Step 4: committed `[P3.1]` and pushed; CI green

> DONE 2026-12-04: `packages/llm` with `@anthropic-ai/sdk@1.14.0` and `openai@7.65.0` (registry tooling rows, NOTICES rows). `claude -p` flags checked against Claude Code 2.1.335: `-p --output-format json --model <m> --tools "" --no-session-persistence --strict-mcp-config --system-prompt-file <f>`, prompt on stdin, answer in the JSON field `result`; the provider drops `CLAUDECODE`, `CLAUDE_CODE_ENTRYPOINT` and `CLAUDE_CODE_CHILD_SESSION` so it runs nested in a Claude Code session, and runs in an empty temp folder. A live smoke call answered. Tests: `packages/llm/test/{providers,spec,cassette}.test.ts` (14). The cassette normalises CRLF to LF before keying. `providerFromSpec(spec)` takes no deps (each provider takes its own client/fetch/run for tests). The boundaries test already lists `openai` and `@anthropic-ai/sdk`.

### Task 2: Schemas and context pack [H]

**Produces:**
- `PatchSchema`, `GateResultSchema`, `GateReportSchema` and `ProjectConfigSchema` in core.
- `buildContext(handle, root, { budgetChars = 24_000 }) → RepairContext { signature, recipe, suspects: ContextEntry[], isolation?, findings }`. It reuses `contextPack` (`packages/localize/src/context-pack.ts`) and `isSecretKey` (core).

**Rules:**
- Secret body fields become `"<redacted>"`.
- Any path matching `BUGS.md`, `.env*` or `.pinpoint/`, or outside the root, is dropped.
- To fit the budget, drop suspects from the bottom first, then trim snippets. The result is deterministic.

**Tests:**
- passwords are redacted and `BUGS.md` never appears, even when a suspect names it;
- the budget is respected and the top suspect is kept;
- the same case gives byte-identical JSON twice.

- [x] Step 1: failing tests written and run (FAIL)
- [x] Step 2: implemented; tests PASS
- [x] Step 3: `pnpm check` green; registry/NOTICES updated if reused
- [x] Step 4: committed `[P3.2]` and pushed; CI green

> DONE 2026-12-04: core gains `PatchSchema`, `GateResultSchema` (`gate: z.literal([1..8])`), `GateReportSchema`, `ProjectConfigSchema` (`app.command` node args, `app.ready` regex whose first group is the base URL, optional `typecheck`, `tests`); tests in `packages/core/test/schema.test.ts`. `packages/repair` (subpath export `./gates` reserved for Task 4) with `buildContext(handle, root, { budgetChars = 24_000 })` and `isPrivatePath` (absolute, `..`, `.pinpoint/`, `node_modules/`, `BUGS.md`, `.env*`). Secret keys are redacted in request and response bodies (a login token too). Budget order: lower suspects, then findings, then the top suspect's code trimmed to +-10/5/2 lines. Tests: `packages/repair/test/context.test.ts` (3).

### Task 3: Workspace: worktree, project config, app launcher [H]

**Produces:**
- `loadProjectConfig(root)`, which reads `pinpoint.config.json`.
- `withWorkspace(root, { patch?: Edit[] | diff }, fn)`:
  - runs `git worktree add --detach <os tmp>/pinpoint-wt-<id> HEAD`;
  - applies the main checkout's `git diff HEAD` (uncommitted tracked changes);
  - links every `node_modules` from the main checkout (root, `packages/*`, `demo/*`; a junction on Windows);
  - applies the patch;
  - always runs `git worktree remove --force`.
- `launchApp(config.app, cwd) → { target: Target; stop() }`. This is the generalised `e2e/helpers/app-process.ts`: `process.execPath` plus args, `{tmp}` substitution, and a ready-line regex. The e2e helper is refactored to use it.

**Tests (a tiny temp git repo fixture):**
- edits apply and the diff comes back;
- a missing `search` gives `E_EDIT_NOT_FOUND`;
- the worktree and the app process are gone after a start failure (Review Focus 3);
- the config is validated and its errors are clear.

**Also:** add the root `pinpoint.config.json` for ShopZero.

- [x] Step 1: failing tests written and run (FAIL)
- [x] Step 2: implemented; tests PASS
- [x] Step 3: `pnpm check` green; registry/NOTICES updated if reused
- [x] Step 4: committed `[P3.3]` and pushed; CI green

> DONE 2026-12-04: `packages/repair/src/{git,config}.ts`, `src/workspace/{worktree,launch}.ts`. `withWorkspace(root, patch | undefined, fn)`: `git worktree add --detach <tmp>/pinpoint-wt-* HEAD`, then `git diff HEAD --binary` of the main checkout applied and staged (`git add -A`), so `ws.diff()` (`git add -A -N` + `git diff`) is only the patch. `node_modules` folders up to two levels down are linked (junctions on Windows) and unlinked *before* `git worktree remove --force`, so cleanup can never reach the main checkout's modules (tested). Edit errors: `E_EDIT_NOT_FOUND`, `E_EDIT_AMBIGUOUS`, `E_EDIT_PATH` (outside the root, `node_modules`, `.git`), `E_EDIT_EXISTS`; a diff that does not apply: `E_PATCH_APPLY`. `launchApp(config.app, cwd)` → `{ url, target, stop }`, `E_APP_START` on exit or timeout (the process is killed). Root `pinpoint.config.json` added for ShopZero; `e2e/helpers/app-process.ts` now uses `launchApp` (M2 gate re-run: 3/3). Root devDependencies gain `@pinpoint/llm` and `@pinpoint/repair`. Tests: `packages/repair/test/workspace.test.ts` (8).

### Task 4: Gates 1–4 and replay options [H gates 2–4]

**Changes in replay:** `runSteps` gains `headers` and `keepResponses`, with tests in replay.

**Produces:** `runGates(input: { root, handle, patch, config, baseline?: BaselineCache }) → GateReport`. Each gate result has a stable `detail`.

**The gates:**
1. Applies and type-checks (the config's `typecheck` command in the worktree; errors trimmed to file:line:message).
2. The minimal recipe passes and completes (`runSteps` plus `judge` against the case signature).
3. The full trace passes.
4. Every PASS run from `readRuns` passes again, with statuses and bodies equal to the baseline. The baseline comes from replaying the same runs on the unpatched HEAD app, computed once per case and cached in memory.

If gate 1 fails, gates 2–8 are reported as not run.

**Persistence:** `writePatch(handle, patch, report)` writes `patches/<id>.{json,diff,gates.json}`. The patch id is `p` plus the first 8 hex characters of sha256 over the diff.

**Tests:**
- report assembly with a fake launcher and runner;
- gate 4: a changed response body fails;
- gate details hold no port, absolute path or duration (Review Focus 5).

**Real-app check:** the e2e test in Task 11 covers it. A unit test with the `--fixed`-equivalent patch on ShopZero runs only in e2e, to keep `pnpm check` fast.

- [x] Step 1: failing tests written and run (FAIL)
- [x] Step 2: implemented; tests PASS
- [x] Step 3: `pnpm check` green; registry/NOTICES updated if reused
- [x] Step 4: committed `[P3.4]` and pushed; CI green

> DONE 2026-12-04: replay `RunOptions.headers` (sent alongside `x-pinpoint-replay`) and `keepResponses` (`RunOutcome.responses`: step id → status and JSON body); test in `packages/replay/test/http-runner.test.ts`. `packages/repair/src/gates/{run,replays,detail,exec,persist,index}.ts`, exported from `@pinpoint/repair/gates`. `runGates(patch: PatchInput, ctx: GateContext, deps?: GateDeps) → { diff, report }`; `GateDeps` (`workspace`, `launch`, `exec`) are injectable, the real ones are `withWorkspace`, `launchApp` and `execNode` (`node <args>` with `NO_COLOR`). Gate 1 fails with the `E_EDIT_*`/`E_PATCH_APPLY` reason when the patch does not apply; the rest are then "not run: gate 1 failed". Gate 4's baseline is computed lazily (only after gate 1 passes), once per `GateContext`, from an unpatched worktree; runs that do not pass on the baseline are skipped. `stableDetail` strips the worktree and root folders, `127.0.0.1:<port>` → `<host>`, timings → `<n> ms`. `patchIdOf(diff)`; a patch that did not apply gets an id from its edits. `writePatch(handle, patch, report)`. Smoke: `tsc` in a worktree of this repo with linked `node_modules` exits 0 in 1.6 s. Note: the worktree base is HEAD plus uncommitted *tracked* changes; untracked files are not copied. Tests: `packages/repair/test/gates.test.ts` (6).

### Task 5: Gates 5–8

5. **Existing tests pass:** the config's `tests` command in the worktree; the detail is the failing test names. *First,* move the planted-behaviour assertions from `demo/shopzero/test/app.test.ts` into `modes.test.ts` (correction 7), in its own commit.
6. **No new guard findings:** `checkRedos` and `checkApis` (plus `checkPackages` when a `RegistryClient` is injected) on the changed files, before and after, compared as multisets of `(guard, message)`.
7. **No swallowed errors and no large deletions:**
   - typescript-api AST: count catch clauses that neither rethrow, call `next(…)` nor set a status of 400 or more, in the changed files before and after;
   - a large deletion means removed lines > max(20, 2 × added).
8. **Neighbouring inputs don't crash:** each numeric leaf of the recipe's non-secret HTTP bodies is set to −1, 0, 1, 1,000,000 and "abc", and run on the patched app. Any failure or timeout fails the gate.

**Tests:**
- gate 7: a swallowing catch fails, a 40-line deletion fails, and an honest guard passes;
- neighbour generation skips secrets and is deterministic;
- gate 6 flags a new ReDoS regex introduced by a patch.

- [x] Step 1: failing tests written and run (FAIL)
- [x] Step 2: implemented; tests PASS
- [x] Step 3: `pnpm check` green; registry/NOTICES updated if reused
- [x] Step 4: committed `[P3.5]` and pushed; CI green

> DONE 2026-12-04: first commit 97acd51 moved the two mode-specific assertions (the default mode's 500 and `--fixed`'s 400 on the quantity-0 path) unchanged into `demo/shopzero/test/modes.test.ts`; `pinpoint.config.json` `tests` runs `demo/shopzero/test/app.test.ts` only. (That commit was made while two API-guard tests were timing out under the larger parallel suite; c78c4a7 gives that suite a 60 s timeout, assertions unchanged. The repair workspace and gates suites get 60 s too, for the same reason.) New: `src/gates/{tests-gate,guards,diff-rules,neighbours}.ts`, wired into `runGates` in gate order 1-8 (gate 8 runs while the patched app is up; 5-7 after it stops). Gate 5: failing Vitest lines (`FAIL`/`×`) as the detail. Gate 6: `checkRedos` and `checkApis` (tsconfig: `tsconfig.base.json`, else `tsconfig.json`, else no API check) plus `checkPackages` when `GateContext.registry` and `clock` are given; findings compared by guard, file and message with timings removed (`stableMessage`: ReDoS messages embed the timing curve). Gate 7: `swallowingCatches` (typescript-api; a catch with no `throw`, `next()`, `reject()` or `status(>=400)`) before vs after per changed code file, and removed > max(20, 2 × added). Gate 8: `neighbourVariants` (numeric body leaves, secrets skipped, at most 40), any failure or timeout fails. Smoke on the real repo: the honest quantity-0 fix in a worktree passes gate 5 (11 tests, about 6 s) and gate 7. Tests: `packages/repair/test/gates-5-8.test.ts` (7).

### Task 6: Repair ladder, Verified RSA and `pinpoint fix`

**Steps:**
1. `/reuse-first rsa-aggregation`. The official repo has no license, so we reimplement from the paper. A prompt from llm-rsa (Apache-2.0) is used only if needed, with a NOTICE. Parity vectors don't apply, because the loop is stochastic over model output. Record the decision.

**Produces:**
- `parseEdits(text) → Edit[]`, which tolerates code fences and has typed rejections.
- `draftPrompt(ctx, attempt)` and `mergePrompt(ctx, parents: {patch, report}[])`. Both are deterministic; the reports go in as the stable gate details.
- `verifiedRsa(ctx, provider, gates, { N, K, T, rng })`:
  - the initial population has N members;
  - each round, every new candidate merges K parents sampled with the seeded `Rng`;
  - each candidate passes through the gates;
  - the loop stops at the first all-green patch;
  - `origin`, `round` and `parents` are recorded.
- `repairLadder(handle, root, provider, { strategy, N, K, T })`.
- CLI `pinpoint fix <caseId> [--model <provider:model>] [--strategy single|best-of-n|rsa] [--n] [--k] [--t] [--cassette <file> --record|--replay]`.

**Tests (with a scripted fake provider):**
- parseEdits rejects bad replies with reasons (Review Focus 1);
- RSA makes exactly N + N·rounds calls, samples K parents with the seeded Rng, and stops early on green;
- the ladder escalates single → best-of-N → RSA;
- the merge prompt contains the parents' gate failures.

- [x] Step 1: failing tests written and run (FAIL)
- [x] Step 2: implemented; tests PASS
- [x] Step 3: `pnpm check` green; registry/NOTICES updated if reused
- [x] Step 4: committed `[P3.6]` and pushed; CI green

> DONE 2026-12-04: `/reuse-first rsa-aggregation`: both official repositories have no license (GitHub API), so the registry entry is now `reimplement`/`reimplemented` with our own prompts (no llm-rsa text, no NOTICE). `packages/repair/src/{edits,prompts,rsa}.ts`: `parseEdits` (fenced or prose-wrapped JSON; `E_REPLY_NOT_JSON`, `E_REPLY_SHAPE`, `E_EDIT_PATH` for absolute, `..`, backslash and private paths); `REPAIR_SYSTEM`, `draftPrompt(ctx, attempt, of)`, `mergePrompt(ctx, parents)` (each parent's diff, or its edits when it did not apply, with every gate verdict and detail); `verifiedRsa(ctx, provider, gates: GateFn, { N, K, T, rng, initial?, onCandidate? })` and `repairLadder(..., { strategy })` (single → N best-of-N drafts → RSA rounds seeded with those drafts; stops at the first all-green patch). A reply that does not parse becomes a candidate with `rejectedReport` (gate 1 failed), never a crash. Candidates are gated one at a time. `@pinpoint/repair` re-exports `providerFromSpec`, `withCassette`, `parseModelSpec` so the CLI needs no direct `@pinpoint/llm` dependency. CLI `pinpoint fix <caseId> [--model] [--strategy] [--n] [--k] [--t] [--seed] [--cassette <file> [--record|--replay]]` (defaults: `anthropic`, `rsa`, N=4, K=2, T=2, seed 1); prints `<patchId>	<origin>[ r<round>]	1✓ 2✗ ...` per candidate, saves each with `writePatch`, exits 0 on an all-green patch and `E_NO_FIX` otherwise. Tests: `packages/repair/test/ladder.test.ts` (6), `packages/cli/test/fix.test.ts` (3); the CLI usage test now expects `fix` in the usage line.

### Task 7: MCP server

**Steps:**
1. `/reuse-first mcp-server` (decision `use`, pin 1.32.2).

**Produces:** `createPinpointMcpServer({ root, baseUrl? })` over stdio. Its tools:
- `get_case`, `reproduce`, `shrink`, `localize`;
- `check_imports` (via `checkPackages` with the npm client) and `check_regex`;
- `verify_patch(caseId, diff)`, which uses `@pinpoint/repair/gates` and writes nothing except a `patches/` entry.

Each tool's input is validated with zod. Errors come back as MCP tool errors carrying the `PinpointError` code. The CLI gets `pinpoint mcp`.

**Tests:**
- the SDK's in-memory client lists all 7 tools;
- `get_case` returns a summary;
- `verify_patch` with a malformed diff returns a gate-1 failure report;
- unknown case gives `E_CASE_NOT_FOUND`.

The real `verify_patch` run is in the M3 e2e test.

- [x] Step 1: failing tests written and run (FAIL)
- [x] Step 2: implemented; tests PASS
- [x] Step 3: `pnpm check` green; registry/NOTICES updated if reused
- [x] Step 4: committed `[P3.7]` and pushed; CI green

> DONE 2026-12-04: `packages/mcp` with `@modelcontextprotocol/sdk@1.32.2` (registry `mcp-server` → `adopted`, NOTICES row). `createPinpointMcpServer({ root, casesRoot?, baseUrl?, registry?, clock? })` registers `get_case`, `reproduce`, `shrink`, `localize`, `check_imports`, `check_regex`, `verify_patch` (zod input shapes; results as JSON text; errors as MCP tool errors `<code>: <message>`; paths outside the root → `E_PATH`). Change from the plan: `verify_patch` returns the `GateReport` but does not write a `patches/` entry (`Patch.origin` has no value for an outside agent's patch, and adding one would change a case-file shape). `serveMcpStdio` resolves when the client closes or stdin ends. CLI `pinpoint mcp [--base-url <url>]`; usage line now lists `mcp`. Smoke: an SDK `StdioClientTransport` spawning `pinpoint mcp` lists the 7 tools, runs `check_regex`, and the server exits with empty stderr. Tests: `packages/mcp/test/mcp.test.ts` (5).

### Task 8: Explorer: spec inference, Schemathesis subprocess, failures imported as cases

**Steps:**
1. `/reuse-first restful-fuzzing`:
   - install `schemathesis==4.34.4` into `.venv`;
   - spike the CLI flags and the machine-readable report;
   - record the exact command and status in the registry.

**Produces:**
- `inferSpec(traces) → OpenAPI 3.1`, with these parts:
  - templated paths from `templatize`'s `{{var}}`;
  - body schemas from the observed JSON;
  - response codes;
  - `links` from the trace deps, for stateful runs.
- `runSchemathesis(spec, baseUrl, { command?, seed, maxExamples, timeoutMs })`. The command defaults to `.venv` first, then PATH.
- `importFailures(store, failures, target)`, which templatizes each failing sequence, replays it for the signature, and creates a case.
- CLI `pinpoint explore --base-url <url> [--spec file] [--schemathesis <cmd>]`.

**Tests:**
- inferSpec from the M1 HTTP trace fixture gives the expected paths and links;
- the report parser works on a recorded Schemathesis report fixture;
- import creates a case whose replay is FAIL.

The live Schemathesis run against ShopZero is in the `repair` e2e project, and CI installs Schemathesis.

- [x] Step 1: failing tests written and run (FAIL)
- [x] Step 2: implemented; tests PASS
- [x] Step 3: `pnpm check` green; registry/NOTICES updated if reused
- [x] Step 4: committed `[P3.8]` and pushed; CI green

> DONE 2026-12-04: `/reuse-first restful-fuzzing` → `subprocess`, `adopted` (registry spike log; NOTICES row). Report format: NDJSON events (`--report ndjson`), parsed by `parseSchemathesisNdjson` into `ExploreFailure { phase, operation, check, requests[] }` chains (deduplicated; bodies decoded from base64, `rawBody` when not JSON; non-REST methods dropped). `runSchemathesis(spec, baseUrl, { root, command?, seed = 1, maxExamples = 30, timeoutMs })` sends `x-pinpoint-replay: 1` (the recorder ignores Explorer traffic) and runs in a scratch folder (its `.schemathesis/` cache; also gitignored). `inferSpec(traces)`: OpenAPI 3.1 with `operationIdOf` ids (`post_api_cart_cartId_items`), path parameters, merged body schemas, observed statuses, and links from each binding to every consumer (path parameter or top-level body field). `importFailures(store, failures, target)` replays a chain as sent (keeping responses), templatizes it, replays it again, and creates a case only when it fails; otherwise skipped with a reason. **Plan correction:** the spike showed ShopZero answers 500 for bodies `express.json` rejects, from middleware that runs before the recorder, so no exception is ever recorded; `runSteps` now reports a 5xx answer with no recorded exception as an `http5xx` failure on the step's templated route (`makeSignature`, message `HTTP <n>`; the schema already had this kind). M1 and M2 re-run green. Live smoke: inferred spec → Schemathesis (6 s) → 10 failures → 3 cases imported, 7 skipped (raw bytes). CLI `pinpoint explore --base-url <url> [--spec] [--schemathesis <cmd>] [--seed] [--max-examples]` (spec inferred from all cases when none is given; `E_NO_SPEC` otherwise). Tests: `packages/explore/test/explore.test.ts` (3, with a trimmed real NDJSON fixture), `packages/replay/test/http-runner.test.ts` (+1), `packages/cli/test/explore.test.ts` (1). The live Schemathesis run goes in the `repair` e2e project (Task 11).

### Task 9: ShopZero bug 5 (orders IDOR) and the cross-user checker

**Demo changes (follow `.claude/rules/demo-app.md`):**
- a second user;
- `login` returns `{ userId, token }`, with tokens from counters that reset clears;
- checkout stores the user id from `Authorization: Bearer`;
- `GET /api/orders/:orderId` answers 401 without a token. As planted it returns any order; with `--fixed` it answers 404 unless the caller owns the order.
- Tests go in `modes.test.ts` and `app.test.ts`; bug 5 goes in `BUGS.md`. No hints in `src/`.

**Produces:** `crossUserCheck(spec, baseUrl, users: {name, headers}[], { trace }) → AccessViolation[]`:
- replay the producer trace as user A (with `headers` and `keepResponses`);
- for each GET path parameter bound from A's responses, request it as user B;
- a 2xx whose body equals A's is a violation.

`pinpoint explore --users <file>` runs it too.

**Tests:**
- on buggy ShopZero it reports `GET /api/orders/{orderId}`;
- on `--fixed` it reports none.

- [x] Step 1: failing tests written and run (FAIL)
- [x] Step 2: implemented; tests PASS
- [x] Step 3: `pnpm check` green; registry/NOTICES updated if reused
- [x] Step 4: committed `[P3.9]` and pushed; CI green

> DONE 2026-12-04: ShopZero: second user `buyer@shopzero.test` (`BUYER_EMAIL`, `BUYER_PASSWORD`, user `u2`); `POST /api/login` answers `{ userId, token }` with counter tokens `t1, t2, ...` (`Store.createSession`, cleared by reset); checkout records the signed-in caller as the order's `userId` (`Store.setOwner`; `checkout.ts` unchanged); `GET /api/orders/:orderId` answers 401 `SIGN_IN_REQUIRED` without a valid token, 404 `ORDER_NOT_FOUND` for an unknown id, and with `--fixed` 404 unless the caller owns the order. BUGS.md bug 5 documented (status planted). Tests: `app.test.ts` (login token, own order, 401, 404), `modes.test.ts` (another user's order: 200 default, 404 fixed). `packages/explore/src/cross-user.ts`: `crossUserCheck(spec, target, users: UserSpec[], { trace, timeoutMs? }) → AccessViolation[]` (resets, signs users in through `login: { path, body, token: <pointer>, header?, prefix? }` or fixed `headers`, replays the trace as the first user with `headers` + `keepResponses`, then reads every GET route whose path parameters the session bound as each other user; a 2xx with an equal body is a violation; `E_USERS`, `E_LOGIN`). CLI: `pinpoint explore ... [--trace trace.json]... [--users users.json] [--skip-fuzz]` (traces from cases plus `--trace` files; option values may be repeated). Live smoke: the CLI against a ShopZero process prints `access GET /api/orders/{orderId} demo read buyer's /api/orders/o1 (200)`. Tests: `packages/explore/test/cross-user.test.ts` (3).

### Task 10: VS Code: Apply verified fix

**Produces:**
- RPC `case.patches` (each patch with its `GateReport`) and `patch.apply` (only `allGreen`; checks the diff hash, runs `git apply` in the root, sets the case status to `fixed`);
- a pure model `src/model/fixes.ts` (all-green patches → QuickPick items with an 8-gate checklist);
- command `pinpoint.applyVerifiedFix`;
- a fixture patch and its gates file in the workspace case.

**Tests:**
- the model hides patches that are not all-green;
- the serve test for `patch.apply` refuses a red patch;
- the VS Code suite: the command applies the fixture patch and the file changes (5 of 5 tests).

- [x] Step 1: failing tests written and run (FAIL)
- [x] Step 2: implemented; tests PASS
- [x] Step 3: `pnpm check` green; registry/NOTICES updated if reused
- [x] Step 4: committed `[P3.10]` and pushed; CI green

> DONE 2026-12-04: engine server methods `case.patches { id }` (every saved patch with its `GateReport`) and `patch.apply { id, patchId }`: refuses unless the report is all green (`E_PATCH_NOT_GREEN`) and the diff still hashes to the patch id the gates checked (`E_PATCH_CHANGED`), then `git -c core.autocrlf=false apply` in the project folder with `GIT_CEILING_DIRECTORIES` set to its parent (so a project inside another repository, like the fixture workspace, gets paths relative to itself; without it git silently skips them), sets the case status `fixed` and answers `{ applied, files }`. VS Code: `src/model/fixes.ts` `fixItems` (only all-green 8-gate reports; label, origin and round with changed files, checklist `✓1 ... ✓8`); command `pinpoint.applyVerifiedFix [patchId]` (QuickPick without an argument). The fixture case has `patches/p766ba51e.{json,diff,gates.json}`: the real quantity-0 diff from `withWorkspace`, with a hand-made all-green report (README there). Tests: `packages/vscode/test/model.test.ts` (+1), `packages/cli/test/serve.test.ts` (+2), VS Code suite 5 of 5 (the new test restores `checkout.ts` and `case.json`).

### Task 11: Gate M3: record cassettes, e2e, CI

**Steps:**
1. Record the cassette once with `claude-code:claude-opus-5-5`, via `pnpm pinpoint fix <case> --strategy rsa --n 4 --k 2 --t 2 --cassette e2e/cassettes/m3.json --record`, on a case recorded by the e2e script. This uses the user's Claude plan, about 4–12 calls.
2. Write `e2e/repair.e2e.test.ts` (project `repair`, timeout 30 min). It checks four things, in replay mode only:
   - record and shrink the quantity-0 case, then `verifiedRsa` (N=4, K=2, T=2) gives an all-green `GateReport`;
   - the MCP `verify_patch`, through the in-memory client with that diff, returns `allGreen: true`, and a cheating diff returns a red report;
   - `crossUserCheck` finds the orders IDOR on ShopZero;
   - no cassette contains a line of `BUGS.md`, and none of explore, mcp, cli or vscode depends on `@pinpoint/llm` directly.
3. Change CI: the e2e job runs `--project repair` after installing Schemathesis with `actions/setup-python` and `pip install schemathesis==4.34.4`.
4. Push, watch CI on both OSes, then tick the boxes and record the STATUS in the plan.

- [x] Step 1: failing tests written and run (FAIL)
- [x] Step 2: implemented; tests PASS
- [x] Step 3: `pnpm check` green; registry/NOTICES updated if reused
- [x] Step 4: committed `[P3.11]` and pushed; CI green

> DONE 2026-12-04: `e2e/repair.e2e.test.ts` (Vitest project `repair`, 30 min timeout) with five tests: Verified RSA (N=4, K=2, T=2, seed 1) on a freshly recorded, shrunk and localized quantity-0 case gives an all-green report; the MCP `verify_patch` (in-memory client) returns all green for that diff and red for a swallow-the-error cheat (gates 4, 5 and 7 fail); `crossUserCheck` finds `GET /api/orders/{orderId}` readable by the other user; a live Schemathesis run on ShopZero gives failures that import as cases and replay as FAIL; no cassette contains a line of `BUGS.md`, and explore, mcp, cli, vscode, core, localize, guards and shrink do not depend on `@pinpoint/llm`. Before recording, the repair context dropped the case id and step times (both time-dependent; test added), so the same case always gives the same prompt. Cassette `e2e/cassettes/m3.json` recorded once on 2026-12-04 with `claude-code:claude-opus-5-5` (`PINPOINT_CASSETTE_MODE=record`): one call, the first draft was all green (it makes the empty-cart guard unconditional and renames the now-unused parameter to `_opts`). Local run in record mode: `M3 repair: 1 candidate(s): peb385d6b r0 ++++++++`, `M3 verify_patch: ... cheat fails gates 4,5,7`, `M3 explore: GET /api/orders/{orderId} readable by demo`, `M3 schemathesis: 48 failure(s), 9 imported, 39 skipped`; then 5 of 5 in replay mode (the default, offline). Biome skips `e2e/cassettes`. CI: the e2e job installs Python 3.12 (`actions/setup-python@v7`) and `schemathesis==4.34.4`, then runs `pnpm e2e --project repair`. Note: the rounds of RSA beyond the first draft are covered by `packages/repair/test/ladder.test.ts`, not by this gate, because the first draft already passed.


> STATUS 2026-12-04: gate M3 passed. CI run 47221801489 (commit 429d1fb): `check`, `e2e` (spine, localize, repair) and `vscode` green on ubuntu-latest and windows-latest. Two CI-only problems were fixed on the way: on Linux the worktree's `node_modules` symlinks leaked into patch diffs (e8092a0), and on Windows the runners' 8.3 temp path (`C:UsersRUNNER~1`) made gate 5's Vitest filter match nothing, so the recorded patch went red and RSA asked for an unrecorded second draft (429d1fb; diagnosed through the test's own failure messages, aef3e7a and f83302e). Next: `/plan-next-phase 4`.

## Verification

Locally:
- `pnpm check` is green after every task.
- `pnpm e2e --project spine`, `--project localize` and `--project repair` all pass.
- `pnpm --filter @pinpoint/vscode test:vscode` passes 5 of 5.
- Run by hand:
  - `pnpm pinpoint fix <case> --cassette e2e/cassettes/m3.json --replay` prints an all-green checklist;
  - `pnpm pinpoint explore --base-url … --users …` prints the IDOR;
  - `pnpm pinpoint mcp`, connected from Claude Code (`claude mcp add`), lists the 7 tools.

In CI, the check, e2e (spine, localize and repair) and vscode jobs pass on ubuntu-latest and windows-latest.
