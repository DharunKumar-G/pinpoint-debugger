# Phase 4 (Extend and evaluate) Implementation Plan

> **For agentic workers:** do one task at a time, exactly as written. Steps use checkbox (`- [ ]`) syntax for tracking; tick them as you go. Each task: failing test -> run (FAIL) -> implement -> run (PASS) -> `pnpm check` -> commit `<type>(<pkg>): <summary> [P4.N]`. The exact test code is written under each task when it starts (DONE notes record what changed).

**Goal:** Gate M4: `pnpm bench` writes result JSON and charts for experiments E1-E4 from `docs/DESIGN.md` (shrinking, localization, repair, guards) over a bug zoo of 5 AI-built apps, offline, and the E5 user-study protocol is ready. On the way: AI-edit bisect, crypto and secrets guards (ShopZero bug 6), page grouping for UI shrinking, crash-line and value-predicate evidence in the ranking, and a local dashboard with an rrweb player.

**Architecture:** `@pinpoint/shrink` gains `splitHunks`/`bisectEdits` (ddmin over diff hunks) and `pageGroups` (two-level ddmin for UI traces). The git and worktree side of bisect lives in `@pinpoint/repair` (which already owns worktrees and app launch), under a new model-free subpath `@pinpoint/repair/workspace`. `@pinpoint/guards` gains `cryptoRules` (TypeScript AST rules) and `scanSecrets` (secretlint). `@pinpoint/localize` gains crash sites and input value predicates. The recorder captures rrweb events next to the trace. A new `@pinpoint/dashboard` serves a static page and a read-only JSON API over `.pinpoint/`. A new `bench/` workspace package holds the zoo, the experiment runners and an SVG chart writer; `pnpm bench` runs them all from recorded data and cassettes.

**Tech Stack:** Phase 3's stack plus, pinned exactly at task time: `secretlint` and `@secretlint/secretlint-rule-preset-recommend` (secrets), `rrweb` (record and Replayer). No chart library: the bench writes SVG itself.

**Spec:** `docs/DESIGN.md` (Shrinker, Localizer "Known limits", Guards 6c, "Extra ideas" 1 and 4, Evaluation, bug zoo) and `docs/TECHNICAL_PLAN.md` §2-§5 (constraints, contracts incl. §3.2 case folder and §3.4 `pinpoint bisect`, Phase 4 rows, reuse map).

## Prerequisites

- Gate M3: CI run 47221801489 (commit 429d1fb) green on ubuntu and windows; re-run locally on 2026-12-04: `pnpm check` (46 files, 271 tests) and `pnpm e2e --project repair` (5 of 5).
- Model for recording cassettes stays the Claude Code CLI (`claude -p`, the developer's login, decided 2026-12-04). CI only replays.

## Plan corrections (drift against the code and the spec, 2026-12-04)

1. **Where bisect lives.** §3.3 puts `bisectEdits` in `shrink`; it stays there as pure code over hunks and a test function. Checking out a commit and starting the app needs the worktree and launcher in `packages/repair/src/workspace/`, so `bisectCase` goes into repair, exported from a new subpath `@pinpoint/repair/workspace` that never loads `@pinpoint/llm` (as `./gates` does). `withWorkspace` gains `{ ref }`: a worktree at a commit, without the uncommitted changes.
2. **`pinpoint bisect <caseId> --good <ref> [--bad <ref>]`** first runs `git bisect` logic itself (binary search over `git rev-list --first-parent good..bad`, oldest first, through the case's minimal recipe), then ddmin over the hunks of the first bad commit. It does not drive the `git bisect` command, because that mutates the user's checkout; worktrees keep the checkout untouched.
3. **Value predicates are input predicates.** Liblit's scalar-pair and return predicates inside functions need source instrumentation, which the in-process coverage setup cannot add without a loader. P4.4 builds the predicates the spec's example needs at the API boundary (`body.qty == 0` on `PATCH /api/cart/{cartId}/items/{productId}`, true in every failing run and no passing run) from the runs' replayed steps, scored with Liblit's Increase and Importance. Program-internal predicates are cut.
4. **Crash line (open review point from M3).** In checkout, the `reduce` line is 5th of 10 tied lines because the stack carries `file:function` only. The recorder keeps the in-app line numbers of the last failure's stack (served on a test-mode route, never in the signature), `localizeCase` writes them to `crash.json`, and `rankLines` puts the crash line first within its frame.
5. **New case files** (no existing shape changes, so `SCHEMA_VERSION` stays 1): `crash.json` (`CrashSite[]`), `predicates.json` (`Predicate[]`), `rrweb.json` (rrweb events, UI sessions only), `bisect.json` (`BisectResult`). Schemas go into `schema.ts`.
6. **The zoo is ours.** The five zoo apps (ShopZero plus four new ones) are written in this repository by Claude Code, a coding agent, with typical AI bugs seeded on purpose; nothing third-party runs, so replays do not need Docker (§8's Docker row applies to third-party apps, not built this phase). Each app keeps its answer key in its own `BUGS.md`, under the same never-reaches-an-LLM rule.
7. **E2 variants.** (a) "existing tests" = each zoo app's own HTTP test sequences (`tests.json`, all passing) plus the one recorded failing session; (b) shrink runs, plain Ochiai; (c) Pinpoint's full ranking (crash stack, crash line, guards, predicates); (d) an LLM given every source file and the failure, asked for five `file:line` suspects (cassette). A BugsJS subset is cut: its apps need Docker and old Node versions.
8. **E3 models.** "Small local vs large cloud" becomes `claude-code:claude-haiku-5-5` vs `claude-code:claude-opus-5-5`, since no Ollama or API keys exist on the dev machine. N = 4, K = 2, T = 2 (Phase 3's cassette sizes), with a cap of 200 recorded calls for the whole experiment; RSA stops at the first all-green patch.
9. **E4 data.** The paper's list of hallucinated names is not public. The package set is (i) 100 names sampled with a seed from the paper's public npm master list (real), (ii) the names models suggest for 40 of the paper's public JavaScript prompts (a cassette of `claude -p` answers), labelled by the registry: missing on npm = hallucinated. Registry answers are recorded once into `bench/data/registry/` (the guard's own cache format) and replayed. ReDoS: 30 regexes from published npm ReDoS advisories (GHSA ids kept) and 30 safe regexes from popular packages, each labelled in the dataset.
10. **Charts are SVG files** written by `bench/src/chart.ts`, following the dataviz skill (read it at Task 8).
11. **Not built this phase:** chaos mode, invariant mining, why-questions, batch GCD (stretch list), the dashboard as a VS Code webview, and Phase 3 correction 9's leftovers except the values that predicates now give.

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

1. **Bisect on a dirty or odd history:** a `--good` ref that is not an ancestor of `--bad`, a range where the recipe fails at `good` already, merge commits, and a bad commit whose hunks only fail together. *Task 2:* `bisectCase: good not an ancestor -> E_BAD_RANGE`, `failing at good -> E_GOOD_FAILS`, `bisectEdits: two hunks that only fail together are both kept`.
2. **Secrets leaking through the guard's own output:** a finding that prints the key it found ends up in `findings.json`, the dashboard and prompts. *Task 1:* `scanSecrets: the message and proof hold a masked value, never the secret`.
3. **The dashboard reading outside `.pinpoint/`:** a case id like `..%2F..%2Fetc` or a symlinked case folder. *Task 6:* `GET /api/cases/..%2F..%2Fpackage.json -> 404`, and the server binds 127.0.0.1 only.
4. **rrweb capturing passwords:** a session recording that stores what was typed in the password field. *Task 5:* `rrweb.json holds no typed password` (rrweb's `maskInputOptions.password` plus our own check before writing).
5. **Bench results that change between runs** from timings, ports or map order, which would make the charts noisy and the JSON undiffable. *Task 8:* `results JSON minus the durations is byte-identical across two runs of E1 on one bug` (durations live in their own fields, rounded).

## File map

```
packages/core/        src/schema.ts (+CrashSite, Predicate, BisectResult)
packages/guards/      src/crypto/{rules,check-crypto}.ts, src/secrets.ts; test/{crypto,secrets}.test.ts, test/fixtures/crypto/*
packages/shrink/      src/{hunks,bisect-edits,page-groups}.ts; test/{hunks,bisect-edits,page-groups}.test.ts
bench/parity/change-dd/  generate.py, vectors.json
packages/repair/      src/workspace/{worktree(+ref),bisect,index}.ts; package.json exports ./workspace; test/bisect.test.ts
                      src/gates/guards.ts (gate 6 + crypto, secret)
packages/recorder/    src/{express,session-log}.ts (+crash site, rrweb events), browser/recorder.js (+rrweb)
packages/localize/    src/{crash,predicates}.ts, rank.ts (+crash line, predicate reasons); test/{crash,predicates}.test.ts
packages/dashboard/   src/{index,server,api}.ts, public/{index.html,app.js,style.css}; test/{api,ui}.test.ts
packages/cli/         src/commands/{bisect,dashboard}.ts, guard.ts (+crypto, secret), serve.ts
demo/shopzero/        src/{account,app}.ts (bug 6: POST /api/password-reset), BUGS.md
bench/                package.json (@pinpoint/bench), src/{main,chart,zoo,results}.ts, src/experiments/{e1,e2,e3,e4}.ts,
                      zoo/<app>/{src,tests.json,sessions,BUGS.md,pinpoint.config.json}, data/{registry,redos.json,packages.json},
                      cassettes/{e2,e3,e4}.json, results/*.json|*.svg, e5/PROTOCOL.md, test/*.test.ts
package.json          "bench": "tsx bench/src/main.ts"; .github/workflows/ci.yml (+bench job)
```

---

### Task 1: Crypto rules, secrets scan, ShopZero bug 6 [P4.2]

**Interfaces:**
- Consumes: `Finding` (guard `'crypto' | 'secret'` already in the enum), `loadTypeScript()`, `runGuards`/`GUARDS` in `packages/cli/src/commands/guard.ts`, gate 6 in `packages/repair/src/gates/guards.ts`.
- Produces: `cryptoRules(files: readonly string[], opts: { root: string }): Promise<Finding[]>`; `scanSecrets(files: readonly string[], opts: { root: string }): Promise<Finding[]>`; `CRYPTO_RULES` (rule id -> severity, message). `GUARDS` gains `'crypto' | 'secret'`; gate 6 runs both.

**Rules** (ids are the `proof.rule`): `rsa-key-size` (`generateKeyPair('rsa', { modulusLength < 2048 })`, high), `weak-password-hash` (`createHash('md5'|'sha1')` whose input names match `/pass(word)?|pwd/i`, high), `weak-hash` (md5/sha1 elsewhere, low), `ecb-mode` (cipher name containing `-ecb`, high), `static-iv` (`createCipheriv` with a literal or `Buffer.alloc`/`Buffer.from(<literal>)` IV, medium), `math-random-token` (`Math.random()` flowing into a variable, property or return whose name matches `/token|secret|nonce|salt|otp|code|key|password/i`, high), `jwt-literal-secret` (`jwt.sign`/`verify` with a string-literal secret, high), `tls-verify-off` (`rejectUnauthorized: false` or `NODE_TLS_REJECT_UNAUTHORIZED = '0'`, high). Secrets: secretlint's recommended preset; message `<rule>: <masked>` where masked keeps the first 4 characters and replaces the rest with `*`.

**Steps:**
- [x] Step 1: `/reuse-first crypto-rules` (reimplement; Semgrep read for ideas only) and `/reuse-first secrets-scan` (pin `secretlint`, `@secretlint/core` or the Node API it exposes, and the recommend preset; record the call in the spike log).
- [x] Step 2: failing tests in `packages/guards/test/crypto.test.ts`, one fixture file per rule with a positive and a negative case; assertions: each rule fires exactly on its positive line with its severity; `crypto.randomBytes` tokens, `sha256` passwords, `aes-256-gcm` with a random IV give no finding; output is sorted and byte-identical twice. `packages/guards/test/secrets.test.ts`: an AWS key and a GitHub token in a fixture are found with file and line; *Review Focus 2:* `scanSecrets: the message and proof hold a masked value, never the secret` (assert the raw value appears nowhere in `JSON.stringify(findings)`). Fixture secrets are the published example keys (e.g. AWS's `AKIAIOSFODNN7EXAMPLE`) and are allow-listed in `.github/secret_scanning.yml` if GitHub push protection objects.
- [x] Step 3: ShopZero bug 6 test first (`demo/shopzero/test/app.test.ts` and `modes.test.ts`): `POST /api/password-reset {email}` answers 202 `{ sent: true }` and never returns the token; the token is kept in the store and visible only at test-mode `GET /__pinpoint/outbox`. Then the guard on `demo/shopzero/src` finds `math-random-token` high in the reset code, and with nothing else new. `--fixed` uses `crypto.randomBytes(32).toString('hex')`. Update `BUGS.md` §6 (bug 6: file, function, trigger, cause, fix) and the table row to `planted`.
- [x] Step 4: implement; wire `crypto` and `secret` into `pinpoint guard --only`, `guard.run` in serve, and gate 6 (with a test in `packages/repair/test/gates-5-8.test.ts`: `gate 6: a patch that adds Math.random to a token fails`).
- [x] Step 5: `pnpm check`, commit `feat(guards): crypto rules and secretlint scan; ShopZero bug 6 [P4.2]`.

> DONE 2026-12-04: `cryptoRules` (`packages/guards/src/crypto/{rules,check-crypto}.ts`, eight rules on the typescript@6 AST, rule id in `proof.rule`) and `scanSecrets` (`src/secrets.ts`, `@secretlint/core@14.1.0` with its built-in recommended preset; the separate preset package is deprecated since v14, so it is not installed). Masking is ours: the first 4 characters, the rest `*`. AWS's documented example keys are allow-listed by secretlint, so the tests build a GitHub-token shape and an Anthropic-key shape at run time and the repository holds no literal token. ShopZero bug 6: `POST /api/password-reset` (202 `{ sent: true }` for any email), `resetToken` in `src/account.ts`, `userByEmail` in `auth.ts`, the store's outbox at test-mode `GET /__pinpoint/outbox` (cleared by reset). `pinpoint guard --only` takes `crypto,secret` (the secret scan also reads `.env*` files); gate 6 runs both. The CLI usage-error test now uses `chaos` as its unknown guard, since `crypto` became valid. Tests: `crypto.test.ts` (6), `secrets.test.ts` (3), ShopZero (+4), CLI (+1), gate 6 (+1).

### Task 2: AI-edit bisect [P4.1]

**Interfaces:**
- Consumes: `ddmin`, `withWorkspace`, `launchApp`, `loadProjectConfig`, `makeTester`, `MinimalRecipeSchema`.
- Produces:
  - `packages/shrink/src/hunks.ts`: `type Hunk = { file: string; header: string; lines: string[] }`, `splitHunks(diff: string): Hunk[]`, `joinHunks(hunks: readonly Hunk[]): string` (a valid unified diff: file headers once per file, hunks in input order, LF).
  - `packages/shrink/src/bisect-edits.ts`: `bisectEdits(hunks: readonly Hunk[], test: (subset: readonly Hunk[]) => Promise<Verdict>, opts?): Promise<{ hunks: Hunk[]; tests: number }>`. The test answers FAIL when the subset applied on the parent reproduces the case signature; ddmin keeps the smallest failing subset. A subset that does not apply or does not start is UNRESOLVED.
  - `@pinpoint/repair/workspace`: `withWorkspace(root, patch, fn, { ref? })`, `bisectCase(handle, opts: { root: string; good: string; bad?: string; config: ProjectConfig }): Promise<BisectResult>`.
  - core: `BisectResultSchema = { good, bad, firstBad: string (sha), commitsTested: { sha, verdict }[], hunks: { file, header }[], diff: string, tests: number }` -> `bisect.json`.
  - CLI `pinpoint bisect <caseId> --good <ref> [--bad <ref>]` prints the first bad commit, the culprit hunks and the replay count.

**Steps:**
- [x] Step 1: `/reuse-first change-dd`. Spike the debuggingbook 1.3.2 `ChangeDebugger` in `.venv`; write `bench/parity/change-dd/generate.py` that runs it on the book's example and on 3 synthetic change lists with recorded oracles, writing `vectors.json` (items, outcome table, result). Record whether our `bisectEdits` (ddmin over hunks) matches the book's result on each vector; if the book isolates (dd) rather than minimizes, use our ported `isolate` and say so in the registry.
- [x] Step 2: failing tests: `packages/shrink/test/hunks.test.ts` (split/join round-trips a 3-file diff byte for byte; a hunk subset applies with `git apply --check` in a temp repo), `packages/shrink/test/bisect-edits.test.ts` (parity vectors; *Review Focus 1:* `two hunks that only fail together are both kept`; an unappliable subset counts as UNRESOLVED). `packages/repair/test/bisect.test.ts` builds a temp git repo with a 40-line node:http fixture app (`test/fixtures/bisect-app/`) and 5 commits; commit 4 is an "AI edit" touching 3 files with 6 hunks, one of which crashes `POST /api/sum` on an empty list: `bisectCase` names commit 4 and the one hunk, `commitsTested.length <= 3`; *Review Focus 1:* `good not an ancestor -> E_BAD_RANGE`, `failing at good -> E_GOOD_FAILS`; the user's checkout and `git status` are unchanged afterwards; `bisect.json` is byte-identical over two runs.
- [x] Step 3: implement (`withWorkspace({ ref })` skips the uncommitted-changes step); CLI command with a test in `packages/cli/test/bisect.test.ts` using the same fixture repo.
- [x] Step 4: registry (`change-dd` status, spike log), NOTICES if anything is ported, `pnpm check`, commit `feat(shrink): AI-edit bisect over commits and diff hunks [P4.1]`.

> DONE 2026-12-04: **Plan correction:** the book's `ChangeDebugger` is `DeltaDebugger.dd` (isolation, mode '+-') over patches, not ddmin, so `bisectEdits(hunks, test, { cache? })` runs our dd port (`isolate`) with hunks as items and returns `{ pass, fail, diff, tests }`: `diff` names the culprit hunks, `fail` keeps everything the failure needs (a helper plus its caller). `bench/parity/change-dd/generate.py` (needs `diff-match-patch` 20241021 in `.venv`) writes three vectors with every subset verdict; the test reproduces sets and test counts. `Hunk` gained `fileHeader`; `joinHunks` renumbers new-side starts so any subset applies (`git apply --check` on all 63 subsets of a 6-hunk diff). `withWorkspace(root, patch, fn, { ref })`; `bisectCase(handle, { root, good, bad?, config, timeoutMs? })` in `@pinpoint/repair/workspace` (model-free, with a test that walks its imports; it also re-exports `loadProjectConfig`; repair now depends on `@pinpoint/shrink`). A commit that does not start or replay is stepped over, like `git bisect skip`. `commitsTested` includes the good and bad ends (4 on the fixture). `BisectResultSchema` in core (`bisect.json`). CLI: `pinpoint bisect <caseId> --good <ref> [--bad <ref>]`. Tests: `hunks.test.ts` (5), `bisect-edits.test.ts` (5), `repair/test/bisect.test.ts` (4, a 5-commit node:http fixture repo built in the test), `cli/test/bisect.test.ts` (2).

### Task 3: Page grouping for UI shrinking [P4.3]

**Interfaces:**
- Consumes: `ddmin`, `shrinkCase` (UI mode), `UiStep`.
- Produces: `pageGroups(steps: readonly Step[]): string[][]` (a `goto` step opens a group; steps before the first `goto` form group 0; HTTP steps join the group of the UI step before them); `shrinkCase(..., { mode: 'ui', groups?: boolean })` (default true in UI mode): ddmin over groups first, then ddmin over the steps of the remaining groups.

**Steps:**
- [x] Step 1: `/reuse-first hdd` (reference; registry status `reimplemented` with picireny's license read).
- [x] Step 2: failing tests `packages/shrink/test/page-groups.test.ts`: grouping on a 12-step trace with 3 gotos; with a fake UI tester whose FAIL needs steps from 2 of 6 pages, grouped shrinking reaches the same 1-minimal result as plain ddmin with fewer tests (assert both numbers); a dropped `goto` that leaves its page's steps orphaned is never tested (groups move as units in level 1).
- [x] Step 3: implement; `pnpm e2e --project spine` still shrinks the 60-action UI session to at most 5 steps, and its replay count goes down (record both numbers in the DONE note).
- [x] Step 4: `pnpm check`, commit `feat(shrink): page grouping for UI shrinking [P4.3]`.

> DONE 2026-12-04: `hdd(groups, test)` (two-level ddmin, one shared verdict cache) and `pageGroups(steps)` in `packages/shrink/src/page-groups.ts`; `shrinkCase` uses them in UI mode unless `groups: false`. picireny is BSD-3-Clause but grammar-driven, so the registry records `reimplemented`. On the unit test's 6-page oracle, grouped shrinking takes 37 tests (10 UNRESOLVED) against plain ddmin's 67 (36 UNRESOLVED), with the same 1-minimal result. **Spine numbers:** the 60-action UI session shrinks to 4 steps in 30 replays both with and without grouping. ShopZero is a single-page app, so the session has one `goto`, one group, and level 2 is plain ddmin; the plan's "replay count goes down" cannot show on it. The multi-page zoo apps (Task 7) are where E1 can measure it.

### Task 4: Crash line and value predicates [P4.4]

**Interfaces:**
- Consumes: recorder error capture (`packages/recorder/src/express.ts`), `localizeCase`, `rankLines`, `readRuns`, `TraceSchema`.
- Produces:
  - core: `CrashSiteSchema = { file, line, fn? }` (`crash.json`: `CrashSite[]`, innermost first, in-app frames only), `PredicateSchema = { stepRoute: string /* "PATCH /api/cart/{cartId}/items/{productId}" */, pointer: string /* "/qty" */, op: '==0' | '<0' | '>0' | 'empty' | 'nonempty', failTrue: number, passTrue: number, failObserved: number, passObserved: number, increase: number, importance: number }` (`predicates.json`, by importance then key).
  - recorder: test-mode `GET /__pinpoint/last-crash-site` -> `CrashSite[]` from the last failure's stack (line numbers stay out of the signature).
  - localize: `crashSites(stack: string, root: string): CrashSite[]`; `valuePredicates(trace: Trace, runs: readonly RunRecord[]): Predicate[]` (Liblit 2005: Failure(P) = F(P)/(S(P)+F(P)), Context(P) = F(P observed)/(S(P observed)+F(P observed)), Increase = Failure − Context, Importance = harmonic mean of Increase and log F(P)/log F; keep Increase > 0); `rankLines(rows, { ..., crash?: readonly CrashSite[] })`: within the frame key, the crash line sorts first, reason `crash line (frame 1)`; predicates appear in the context pack's evidence text, not as a ranking key.

**Steps:**
- [x] Step 1: `/reuse-first stat-predicates` (reimplement; read the book's `StatisticalDebugger` for the formulas; parity vectors from its `middle()` example run through a predicate collector if the book exposes one, otherwise formula tests from the paper's definitions).
- [x] Step 2: failing tests: `packages/localize/test/crash.test.ts` (a recorded Node stack under tsx maps to `demo/shopzero/src/checkout.ts` and the reduce line; node_modules and node: frames dropped); `packages/localize/test/predicates.test.ts` (on a fixture case with runs sending qty 0, 2 and 105 on the same route: `/qty ==0` has increase > 0 and importance highest; `>0` is dropped; byte-identical output twice); `rank.test.ts`: `crash line ranks first within its function`. Update `e2e/localize.e2e.test.ts`: the faulty line is now rank 1 in its function (it was 5th of 10 tied).
- [x] Step 3: implement; `buildContext` in repair includes the top 3 predicates as "values at the failure" (test in `context.test.ts`, which must keep BUGS.md out). The M3 cassette key changes if the prompt changes: re-record `e2e/cassettes/m3.json` with `PINPOINT_CASSETTE_MODE=record` (one call) and re-run `pnpm e2e --project repair`.
- [x] Step 4: `pnpm check`, commit `feat(localize): crash line and input value predicates [P4.4]`.

> DONE 2026-12-04: `crashSites(stack, root)` lives in core next to `inAppFrames` (the recorder needs it too) and is re-exported by localize. The recorder keeps the crash sites of each failure by signature hash, across resets (a replay resets first): test-mode `GET /__pinpoint/last-crash-site?hash=`. `localizeCase(handle, { root, target? })` fetches them through `fetchCrashSites`, writes `crash.json` (or reuses it without a target) and `predicates.json`; the CLI, MCP `localize` and gates M2/M3 pass the target. **Plan corrections:** (1) value-shrinking runs change values under the same step ids, so the tester keeps the steps a `testSteps` run sent and `shrinkCase` writes them to `runs/<id>.steps.json` (a new file, no shape change); `valuePredicates(trace, runs, replayed?)` and core `readRunSteps` read them. (2) A run's truth is the LAST value it sent at a route and pointer, not Liblit's "true at least once": ddmin's long early runs set several items, which made `qty > 0` beat `qty == 0` on the real case. (3) Routes generalise id-like segments to `{id}` and drop bound-var suffixes (`cartId_2` -> `cartId`), so the two carts' PATCHes are one route. The book has no Increase/Importance, so predicates are tested on hand-computed values (registry `stat-predicates`: reimplemented). **Results:** gate M2's reduce line is rank 1 (was 5th of 10 tied); the padded case's top predicate is `PATCH /api/cart/{cartId}/items/{id} /qty ==0`. The M3 prompt now leads with line 17 and carries 3 values; re-recorded with one `claude -p` call (opus), first candidate all green; the stale entry was dropped. The 2nd and 3rd values on M3 are weak (`POST .../items /qty > 0`, 19/19 failing against 12/13 passing): Increase is positive but small; E2 (Task 9) will show whether they help or distract.

### Task 5: rrweb session capture [P4.5, part 1]

**Interfaces:**
- Consumes: `packages/recorder/browser/recorder.js`, the recorder middleware's session log and case creation.
- Produces: test-mode routes `GET /__pinpoint/rrweb.js` (rrweb's browser bundle from `node_modules`) and `POST /__pinpoint/rrweb-events` (batched events per session); `rrweb.json` (`{ events: unknown[] }`) written into the case folder when a UI session becomes a case. `maskAllInputs: false`, `maskInputOptions: { password: true }`, and a check that drops any event carrying the value typed into a password field.

**Steps:**
- [x] Step 1: `/reuse-first session-recording` (pin `rrweb` exactly; check which file is the browser bundle and the Replayer export; note it).
- [x] Step 2: failing test in `packages/recorder/test/rrweb.test.ts` with Playwright Chromium on a recorded ShopZero UI session that ends in the crash: the case has `rrweb.json` with a full snapshot event (type 2) and incremental events; *Review Focus 4:* `rrweb.json holds no typed password` (log in with the demo password, assert the string is absent).
- [x] Step 3: implement, `pnpm check`, commit `feat(recorder): rrweb session capture next to UI traces [P4.5]`.

> DONE 2026-12-04: rrweb 2.3.1 pinned in `@pinpoint/recorder` (registry `session-recording`: adopted). `rrwebAssets()` resolves `dist/rrweb.umd.min.cjs` (self-contained, `window.rrweb`) and `dist/style.css`; `sendFile` needs `dotfiles: 'allow'` under pnpm's `.pnpm` folder. The browser recorder loads rrweb, buffers events and flushes them before every app request (and each second, and on pagehide), so the case saved when a request fails already holds the session's events. Events per session are capped at 20,000 and cleared by reset; replays post nothing. **Plan addition:** ShopZero's page had no password field, so it gained a sign-in form (`login-email`, `login-password`, `login-button`) over the existing `POST /api/login`. Secret check: string values of secret-looking body keys and secret-field fills from the session; any rrweb event containing one is dropped before `rrweb.json` is written. Tests: `rrweb.test.ts` (2, Playwright Chromium).

### Task 6: Dashboard [P4.5, part 2]

**Interfaces:**
- Consumes: `openCaseStore`, every case-file schema, `rrweb.json`.
- Produces: `@pinpoint/dashboard`: `startDashboard({ root: string; port?: number }): Promise<{ url: string; close(): Promise<void> }>` (node:http on 127.0.0.1); JSON API `GET /api/cases`, `GET /api/cases/:id` (case, trace, minimal, runs, ranked, findings, predicates, patches with gate reports, bisect), `GET /api/cases/:id/rrweb`; static `public/` (no framework, ES modules): case list; case view with the shrink animation (each run in order as a strip of step cells, kept/dropped, coloured by verdict, play/pause/step), the ranked lines with reasons, gate checklists, and the rrweb player (`rrweb`'s `Replayer` with play/pause and a time slider). CLI `pinpoint dashboard [--port N]` prints the URL.

**Steps:**
- [x] Step 1: failing tests `packages/dashboard/test/api.test.ts` on a fixture `.pinpoint/` folder: list and detail shapes; unknown id 404; *Review Focus 3:* `GET /api/cases/..%2F..%2Fpackage.json -> 404` and `server.address().address === '127.0.0.1'`. `packages/dashboard/test/ui.test.ts` (Playwright Chromium): the list shows the fixture case; opening it shows one strip per run and the strip count matches the runs; pressing play advances the strip; the rrweb player mounts an iframe when `rrweb.json` exists and shows "no recording" otherwise.
- [x] Step 2: implement (the frontend skill for the look; serve rrweb's Replayer bundle and CSS from `node_modules`), CLI command with a smoke test, boundaries test lists the dashboard as model-free.
- [x] Step 3: `pnpm check`, commit `feat(dashboard): case browser, shrink animation and rrweb player [P4.5]`.

> DONE 2026-12-04: `@pinpoint/dashboard` (deps: core, rrweb 2.3.1, zod; model-free, checked in `boundaries.test.ts` and gate M2's list). `startDashboard({ root, port? })` takes the case store folder (`.pinpoint/`), listens on 127.0.0.1 only (default port 4317), serves five fixed static paths (page, `app.js`, `style.css`, `/vendor/rrweb.js`, `/vendor/rrweb.css`) and the read-only API; other methods get 405. Case ids go through the store's safe-id check, and a case folder whose real path leaves `cases/` (a symlink or junction) is 404. The detail answer also carries `isolation`, `crash` and `bisect` when present, and `rrweb: boolean`. Page: the failure message as the headline, the shrink "gel" (one lane per run, one cell per recorded step, coloured by verdict, with the minimal recipe as the last lane; Play/Pause and Next replay), the recipe, suspect lines with reasons, values at the failure, fixes with their gate checklists, and the rrweb `Replayer` with play/pause and a position slider. All case data is set as text. CLI: `pinpoint dashboard [--port N]` (smoke test with an injected stop). Tests: `api.test.ts` (10), `ui.test.ts` (4, Playwright Chromium), `cli/test/dashboard.test.ts` (2).

### Task 7: Bug zoo [P4.6, part 1]

**Interfaces:**
- Consumes: `pinpointRecorder`, `ProjectConfigSchema`, ShopZero's conventions (test mode, counters, reset route, `--fixed`).
- Produces: `bench/` workspace package `@pinpoint/bench`. `bench/zoo/<app>/` for four new Express 5 apps, each 150-400 lines with `src/main.ts` (`--test-mode`, `--record`, `--fixed`, `--port`), `tests.json` (5-10 passing HTTP test sequences), `pinpoint.config.json` (same shape as the root's), `BUGS.md`, and `sessions/<bugId>.ts`; and `bench/src/zoo.ts`: `ZOO: ZooBug[]` where `ZooBug = { app: string; bug: string; kind: 'crash' | 'guard' | 'access'; config: string; session?: string; answer: { file: string; fn: string; lines: number[] } }` (answer read only by the scorers, never by prompts).
- Apps and seeded bugs (11 crash bugs incl. ShopZero bug 1; guard and access bugs for E4/Explorer):
  - `tasks` (todo API): pagination crash on `page=0` (division), `dueDate` parse crash on an invalid date string (`toISOString` on Invalid Date), evil tag regex, missing ownership check on `DELETE /tasks/:id`.
  - `booking` (room booking): overlap check reads `undefined.end` when a room has no bookings left after a cancel, cancel of an already-cancelled booking crashes, fake `date-fns` API (`isOverlapping`).
  - `notes` (auth + notes): JWT literal secret, `Math.random` share tokens, search crashes on an empty query (`.split` on undefined), note export crashes on a note without tags.
  - `polls` (voting): results crash with zero votes (reduce without initial value in a different shape), vote on a closed poll crashes on `options.find(...).count++`, hallucinated package import.
- Sessions: deterministic scripts (seeded `Rng`) that drive the app through 40-80 realistic requests and end with the bug's trigger; recording them creates the cases under `bench/zoo/<app>/.pinpoint/` (gitignored) and `bench/zoo/cases/<app>-<bug>/trace.json` is committed as the fixed input of the experiments.

**Steps:**
- [x] Step 1: failing tests `bench/test/zoo.test.ts`: every crash bug's committed trace replays as FAIL on the buggy app with the signature in its `BUGS.md`, and as PASS (or a 4xx) with `--fixed`; every app's `tests.json` passes on both; no `BUGS.md` line appears in any `src/` file (no hints).
- [x] Step 2: write the apps (demo-app rules apply: `.claude/rules/demo-app.md` path list gains `bench/zoo/**`), the sessions, record the traces, commit `feat(bench): bug zoo of five apps with recorded sessions [P4.6]`.

> DONE 2026-12-04: `@pinpoint/bench` (workspace `bench`, in Vitest projects and tsconfig). Four Express 5 apps under `bench/zoo/` (tasks, booking, notes, polls) share `bench/zoo/kit/src/serve.ts` (HttpError, error handler, listen, the ShopZero command line). Each has `pinpoint.config.json` (repo-root-relative like the root one; `tests` runs `bench/src/http-tests.ts <appDir>`, which starts the app in-process and runs `tests.json`), `tests.json` (5-9 sequences, pass buggy and fixed), `BUGS.md` and `sessions/`. **Changes from the list above:** the 11 crash bugs are ShopZero `qty-zero-checkout`; tasks `page-size-zero` (`size=0` makes `Math.ceil(n / 0)` Infinity and `Array.from` throws: the division crash; `page=0` itself only gives 404), `bad-due-date`, `title-not-string` (added); booking `empty-room-overlap`, `double-cancel`, `move-to-new-room` (added); notes `search-no-query` (no `q` at all; `q=` is a valid empty search), `export-no-tags`; polls `results-no-votes`, `vote-closed-poll`. Guard and access bugs: tasks `tag-regex`, `delete-any-task`; booking `fake-date-api` (fixture; `date-fns` is not installed yet, Task 11 decides); notes `jwt-literal-secret` (a small local HS256 `jwt` object, so no new dependency), `random-share-token`; polls `unknown-package` (fixture); plus ShopZero bugs 2-6. `ZooBug` gained `expected` (type, message, route, top frame) for crash bugs. Sessions run on `bench/src/session-kit.ts` with a seed per bug and are 44-72 requests long; `node --import tsx bench/src/record-zoo.ts [app-bug...]` re-records them (cases in `bench/zoo/<app>/.pinpoint/`, gitignored) and writes `bench/zoo/cases/<app>-<bug>/trace.json`. Crash routes need no sign-in because recorded steps carry no headers. Registry `bug-zoo`: reimplemented (BugsJS read for bug kinds only). Tests: `bench/test/zoo.test.ts` (13).

### Task 8: Bench harness, charts and E1 [P4.6, part 2]

**Interfaces:**
- Consumes: `ZOO`, `shrinkCase`, `httpTarget`, the zoo configs (`launchApp` from `@pinpoint/repair/workspace`).
- Produces: `pnpm bench [--only e1,e2,e3,e4] [--bug <app>/<bug>]` -> `bench/results/<exp>.json` (sorted, `writeJson`) and `bench/results/<exp>-*.svg`, plus `bench/results/README.md` (one table per experiment). `bench/src/chart.ts`: `barChart(spec: { title: string; unit: string; series: { name: string; values: { label: string; value: number }[] }[] }): string` (grouped bars, SVG with title, axis, labels, accessible `<title>`/`<desc>`). E1 result per bug: `{ stepsBefore, stepsAfter, replays, requested, durationMs }`.

**Steps:**
- [x] Step 1: read the dataviz skill; failing tests `bench/test/chart.test.ts` (SVG parses, has one `<rect>` per value, labels present, byte-identical twice) and `bench/test/e1.test.ts` on two zoo bugs (`stepsAfter <= 5`, includes the trigger step); *Review Focus 5:* `results JSON minus durations is byte-identical across two runs`.
- [x] Step 2: implement the harness and E1; run E1 on the whole zoo; commit results with `feat(bench): bench harness, SVG charts and E1 shrinking [P4.6]`.

> DONE 2026-12-04: `pnpm bench [--only e1,...] [--bug <app>/<bug>]... [--results <dir>]` (`bench/src/cli.ts`; with `--bug` the run updates those rows and keeps the rest). `bench/src/results.ts` writes `<exp>.json` with `writeJson`, the charts, and `README.md` with one section per experiment that has a result. `bench/src/apps.ts`: `withApp` (launches the zoo config, `--fixed` optional) and `scratchCase` (the committed trace as a case in a temp store with a fixed clock and seed). `bench/src/chart.ts`: horizontal grouped bars after the dataviz skill (reference palette slots in fixed order, validated light and dark; bars at most 12 px with 2 px gaps, rounded at the tip only, a value at every tip, recessive grid, one axis from 0 to a 1/2/2.5/5 x 10^k ceiling, legend for two or more series, `role="img"` with `<title>`/`<desc>`, a `<title>` per bar, dark steps under `prefers-color-scheme`). E1 rows also carry `keepsTrigger`. Result on the 11 crash bugs: 44-72 recorded steps down to 1-5 (all keep the trigger) in 16-60 replays, 0.6-2.7 s each. Tests: `chart.test.ts` (5), `e1.test.ts` (2, including Review Focus 5 on `booking/double-cancel`). `bench/results/` is outside Biome.

### Task 9: E2 localization [P4.6, part 3]

**Produces:** `bench/src/experiments/e2.ts`: per bug and variant (a, b, c, d of correction 7), the rank of the first answer line (`answer.lines`), top-1 and top-5 hits, and EXAM = (lines ranked above the first answer line + 1) / executable lines in the app. Variant (d) through `@pinpoint/repair`'s `withCassette` and a provider spec (cassette `bench/cassettes/e2.json`, recorded once with `claude-code:claude-opus-5-5`); its prompt holds the app's `src/` files and the failure signature only.

**Steps:**
- [x] Step 1: failing tests `bench/test/e2.test.ts`: EXAM and top-k on a hand-built ranking; variant (d) parses `file:line` answers and scores an unparsable reply as "not found"; no zoo `BUGS.md` line in `bench/cassettes/e2.json`.
- [x] Step 2: implement, record the cassette, run, commit `feat(bench): E2 localization accuracy [P4.6]`.

> DONE 2026-12-04: `bench/src/experiments/e2.ts`, `bench/src/scoring.ts` (rank with ties counted against the ranking, top-1/top-5, EXAM = rank / executable statement lines counted with the TypeScript 6 AST; not found = EXAM 1). (a) runs each test of `tests.json` (ShopZero got `bench/zoo/shopzero/tests.json`) and the committed failing session with coverage; (b) is plain Ochiai over the shrink runs' spectrum; (c) is `localizeCase` (lines tied on score, stack place and crash place count as tied; no guard findings were passed); (d) asks `claude-code:claude-opus-5-5` once per bug (cassette `bench/cassettes/e2.json`, 11 entries). **Fairness fix found while recording:** the first replies read the `--fixed` branches ("guard only when fixed") and, after those were blanked, the blank lines ("a blank line where a type check is missing"). `bench/src/model-view.ts` now gives the model the code as it runs without `--fixed`: branches, flags, parameters, arguments and fields of the fixed mode are cut, lines emptied by that are dropped, and the model's view line numbers are mapped back to the files (tests: `model-view.test.ts`). A bare file name in a reply counts when one app file ends with it. Result: top-1 a 0, b 0, c 9, d 8 of 11; top-5 0, 1, 10, 11; mean EXAM 26.1 %, 15.7 %, 1.5 %, 0.9 %. Pinpoint's misses: `notes/search-no-query` (rank 11; the throw is on the `.split` continuation line, the key names the statement's first line) and `booking/move-to-new-room` (rank 5; the crash surfaces in `insertByStart`). The answer keys were not changed after seeing results. Tests: `e2.test.ts` (7), `model-view.test.ts` (3).

### Task 10: E3 repair [P4.6, part 4]

**Produces:** `bench/src/experiments/e3.ts`: per bug, model (haiku, opus) and setting: `raw` (single shot; prompt = the app's source files plus the server log of the failing session, no case evidence), `single`, `best-of-n` (N = 4), `rsa` (N = 4, K = 2, T = 2): `{ allGreen: boolean, calls: number, firstGreenRound?: number }`. Uses `repairLadder`/`verifiedRsa` with the zoo app's config; cassette `bench/cassettes/e3.json`; recording stops at 200 calls in total (`E_CALL_BUDGET`).

**Steps:**
- [x] Step 1: failing tests `bench/test/e3.test.ts` with a fake provider: the call budget stops recording; the raw prompt holds no case-file evidence and no `BUGS.md` line; results are sorted and deterministic.
- [x] Step 2: implement; record the cassette (the long step: haiku first, then opus); run in replay mode; commit `feat(bench): E3 repair from evidence vs raw context [P4.6]`.

> DONE 2026-12-04: Offline replay of the release copies reproduced all 11 Haiku rows and 8 Opus rows, including polls/results-no-votes. Recording stopped when model credit ran out. The remaining two notes cases and polls/vote-closed-poll have no Opus results. With raw source plus server log, single evidence draft, best-of-n and RSA respectively, Haiku passed 8/11, 6/11, 7/11 and 8/11. Opus passed 5/8, 5/8, 6/8 and 7/8. Both models first passed tasks/page-size-zero in RSA round 1 after six calls. Fixed-mode branches are removed from release sources and recording has a 200-call budget.

### Task 11: E4 guards [P4.6, part 5]

**Produces:** `bench/data/packages.json` (`{ name, source: 'master-list' | 'model', label: 'real' | 'hallucinated' }[]`), `bench/data/redos.json` (`{ id, pattern, flags, label: 'vulnerable' | 'safe', source }[]`), `bench/data/registry/` (recorded packuments), `bench/cassettes/e4.json`; `bench/src/experiments/e4.ts` -> precision, recall, false-positive rate per guard (package: a finding of severity >= medium counts as flagged; ReDoS: a `redos` finding counts).

**Steps:**
- [x] Step 1: `/reuse-first package-hallucination` (data only: read the PackageHallucination repo's LICENSE before taking the master list and prompts; record it) and collect 30 + 30 regexes with sources.
- [x] Step 2: failing tests `bench/test/e4.test.ts`: metrics on a hand-labelled 6-item set; the run reads only `bench/data/registry/` (a fetch spy is never called).
- [x] Step 3: record the cassette and registry answers (the only step with network), run E4, commit `feat(bench): E4 guard precision and recall [P4.6]`.

> 2026-12-04: The data, offline tests and E4 replay are complete. Independent prompts and the recorded registry-existence label produced four package positives. Reviewed all six package findings against their actual messages and documented the four disputed regex labels and one miss in [the review](../../bench/e4-review.md). No relabels. Regex timings are machine-dependent. Independent adjudication of those four disagreements remains open.

### Task 12: E5 protocol and gate M4 [P4.6, part 6]

- [x] Step 1: `bench/e5/PROTOCOL.md`: research questions, 6-10 participants, within-subject design with two ShopZero/zoo bugs per condition, counterbalancing, tasks and time limit, measures (time to fix, share fixed correctly by the hidden tests), consent text, pilot plan, analysis (Wilcoxon signed-rank), threats to validity.
- [x] Step 2: `pnpm bench` from a clean `bench/results/` writes `e1..e4.json`, their SVGs and README; a CI job `bench` (ubuntu-latest, after `e2e`) runs it in replay mode and uploads `bench/results/` as an artifact.
- [x] Step 3: push, watch CI on both OSes, tick the boxes and record the STATUS here; update `docs/TECHNICAL_PLAN.md` §4 only if a gate wording changed (it should not).

> 2026-12-04: Full offline replay into an empty directory generated four JSON files, six SVG charts and the README. E2, E3 and E4 reproduced the committed data exactly. E1 differed only in measured durations. The Ubuntu benchmark runs after the Windows and Ubuntu end-to-end jobs under the agreed handoff trim.

> Gate M4 passed on commit `d32e114`. [GitHub Actions run 47296504802](https://github.com/DharunKumar-G/pinpoint-debugger/actions/runs/47296504802) passed the check, editor and end-to-end jobs on Ubuntu and Windows. Its Ubuntu benchmark job uploaded the replay outputs as `benchmark-results`.

## Verification

Locally:
- `pnpm check` is green after every task.
- `pnpm e2e --project spine`, `--project localize` and `--project repair` still pass.
- `pnpm bench` writes E1-E4 results and charts offline; `bench/e5/PROTOCOL.md` exists.
- By hand: `pnpm pinpoint bisect <case> --good <ref>` on the fixture repo; `pnpm pinpoint dashboard` shows a ShopZero UI case with its rrweb replay; `pnpm pinpoint guard demo/shopzero/src --only crypto,secret` prints bug 6.

In CI, check, e2e (spine, localize, repair), and vscode pass on ubuntu-latest and windows-latest. The bench job runs on Ubuntu.
