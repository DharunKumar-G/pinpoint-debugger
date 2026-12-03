# Pinpoint

Evidence-first debugger for AI-written web apps. It records a failing session, replays it, shrinks it to a minimal recipe (delta debugging), ranks guilty lines (spectrum-based fault localization), runs guards for AI-specific mistakes, and only then lets an LLM draft a fix that must pass deterministic gates.

- Why: `docs/DESIGN.md` · Build order and contracts: `docs/TECHNICAL_PLAN.md` · Current task list: newest file in `docs/plans/`
- Reuse decisions for every paper and technique: `research/registry.yaml`

## Non-negotiable rules

- **AI proposes, the oracle decides.** No model call decides pass/fail or applies a patch that has not passed the gates. Only `packages/repair` and `packages/report` may depend on `@pinpoint/llm`; `packages/core/test/boundaries.test.ts` enforces this.
- **Deterministic core.** Algorithm code never calls `Date.now()`, `Math.random()` or the network directly. Inject `Clock`, `Rng` and `Target`/`RegistryClient` (see `.claude/rules/deterministic-core.md`).
- **The case file is the contract.** Shapes live in `packages/core/src/schema.ts` (zod). Changing one means: bump `SCHEMA_VERSION`, add a migration (create `packages/core/src/migrate.ts` on the first change), update fixtures, all in one commit.
- **Reuse before you write.** Before implementing anything that comes from a paper, or adding any dependency, use the `reuse-first` skill (`/reuse-first <registry-id>`). If the registry says `use`, never hand-write it.
- **Test first.** Write the failing test, watch it fail, then implement. Every bug fixed in Pinpoint gets a regression test.
- **Never weaken or skip a test to get green.** If a test is wrong, fix it in its own commit and say why.
- **Planted bugs in `demo/` stay planted** (see `.claude/rules/demo-app.md`). The answer key `demo/shopzero/BUGS.md` must never reach an LLM prompt, context pack or cassette.
- **No live models or internet in tests.** Use fakes, recorded fixtures and LLM cassettes (Phase 3).

## Reuse-first in one paragraph

Look the technique up in `research/registry.yaml`; a decided entry is final. Otherwise the `paper-scout` subagent finds the official code, you read the actual LICENSE file (MIT, BSD-2/3, Apache-2.0, ISC and 0BSD are fine; GPL/AGPL/LGPL, non-commercial, custom or missing licenses are reference only), and you spike it in `third_party/_spikes/<id>/`, stopping after 3 failed attempts. Integrate in this order: npm dependency → pinned CLI subprocess → vendored copy in `third_party/<name>/` → TypeScript port locked by parity vectors generated from the original → reimplementation from the paper. Record the decision and the spike log in the registry, and commit `reuse(<id>): <decision>`.

## Commands

- `pnpm install` — Node 22.12+ (or 24 LTS), pnpm 10+
- `pnpm check` — Biome lint/format, `tsc --noEmit`, all unit tests. Must be green before every commit.
- `pnpm test`, `pnpm test packages/<pkg>`, `pnpm test -t "<test name>"` — Vitest, runs once (one project per workspace folder)
- `pnpm e2e --project <gate>` — gate tests (`spine`, `localize`, `repair`); run `pnpm exec playwright install chromium` once first
- `pnpm demo` — ShopZero on http://localhost:3000 in test mode; add `--record` to capture failing sessions into `.pinpoint/`
- `pnpm pinpoint <command>` — the CLI from source via tsx (`cases`, `show`, `shrink`, `export`, …)
- `python bench/parity/<id>/generate.py` — regenerate parity vectors (Python 3.11+; only when the cases change)

## Repo map

- `packages/core` schema, case store, signatures, Clock/Rng · `recorder` Express middleware + browser recorder · `replay` runners + oracle · `shrink` ddmin, dependency pre-check, isolation, bisect · `localize` coverage + Ochiai · `guards` packages/APIs, ReDoS, crypto · `explore` Schemathesis wrapper · `llm` model providers · `repair` context pack, gates, Verified RSA · `report` regression tests, Markdown · `cli`, `vscode`, `mcp`, `dashboard`
- `demo/shopzero` AI-built demo app with planted bugs · `bench/` parity vectors, bug zoo, experiments · `e2e/` gate tests
- `research/registry.yaml` reuse decisions · `third_party/` vendored code (`_spikes/` is gitignored scratch)

## Code conventions

- TypeScript strict, ESM, named exports only. Files kebab-case, one responsibility each. Tests live in `packages/<pkg>/test/*.test.ts`.
- Workspace packages export `./src/index.ts` directly; there is no build step in development. Run code with `tsx`.
- Validate external input (files, HTTP, CLI args) with zod at the boundary; trust the types inside.
- Throw `PinpointError` with a `code` (`E_UNBOUND_VAR`, `E_PASSING_INPUT`, …). Never swallow errors.
- Persist JSON only through `writeJson` (sorted keys, 2 spaces, LF) and paths through `toPosix`, so case files diff cleanly on Windows and Linux.
- No env-var prefixes or bash-only syntax in `package.json` scripts (Windows). Pass flags instead.
- Pin every dependency to an exact version.

## How to work a task

1. Read the task in the current `docs/plans/` file, plus its registry entry if it names one.
2. Use plan mode first when a task touches more than one package.
3. Follow the steps in order: failing test → run it (see it fail) → implement → run it (green) → `pnpm check` → commit `<type>(<pkg>): <summary> [P<phase>.<task>]` → tick the checkbox in the plan.
4. If blocked, add `> BLOCKED: <reason, what you tried>` under the task and stop. Don't improvise around a plan decision; propose the change instead.
5. After a phase gate passes, run `/plan-next-phase <N>`.

Done means: the plan's tests pass, `pnpm check` is green, the registry and `THIRD_PARTY_NOTICES.md` are updated if code was reused, and the plan checkbox is ticked.

## Gotchas

- Express 5 forwards rejected promises to error middleware, so ShopZero routes need no try/catch wrappers.
- Stack traces under `tsx` and Vitest point at `.ts` sources. Signatures use `file:function`, never line numbers, so they survive patches.
- Playwright: locate by `data-testid` first and freeze time with `page.clock`. Spawn Vitest or Playwright via `process.execPath` plus the package's JS entry, not `pnpm`, so it works on Windows.
- ReDoS timing runs in a `worker_threads` Worker with a hard timeout, never on the main thread.
- `typescript@7` (native) is the type checker. Its JS API is marked unstable, so code that needs the compiler API (the API guard) uses `typescript@6` under an npm alias; see registry entry `api-hallucination`.
- `.pinpoint/` holds raw recorded request bodies, which may include passwords. It is gitignored, and exported tests replace secret fields with env lookups.

Personal, uncommitted notes go in `CLAUDE.local.md` (gitignored).
