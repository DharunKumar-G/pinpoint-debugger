# Pinpoint: evidence-first AI debugger — project plan

> Markdown export of the team's shared design doc, taken 2026-12-03. The shared doc stays the place where people edit and comment; re-export it here when it changes. For build order and contracts, see `docs/TECHNICAL_PLAN.md`.

Dec 3, 2026 · @Dharun

## In short

Pinpoint (a working name) is a debugger for AI-written web apps that finds a bug's cause by running experiments. AI only drafts fixes, and every draft is checked by re-running the program before you see it.

- **What it does:** records a buggy session, replays it, shrinks 200 steps to the 3 that matter, lights up the guilty lines, and offers a fix proven against the recording.
- **The rule:** AI proposes, the oracle decides. Recording, replay, shrinking, scoring and verification are plain algorithms, so with AI switched off you still get the minimal repro, the heatmap, the guard findings and a regression test.
- **Where AI sits:** only at the edges: drafting patches, regex rewrites and the readable bug story, and re-ranking tied suspects. It never decides pass or fail.
- **Shape:** one engine package with four thin surfaces: a CLI, a VS Code extension, an MCP server for coding agents, and a local dashboard. No standalone desktop app.
- **First target:** JavaScript/TypeScript web apps (Express or Next.js). One language covers recorder, extension and engine, and ReDoS freezes a whole Node server, which makes the best demo.
- **Novelty, honestly:** every algorithm here is published, and Replay QA, Cursor Debug Mode and Sentry Seer each cover a slice. The new part is the connections: shrink runs become the test suite for fault localization, and AI patches must pass those runs plus the guards.
- **Scope:** a 24-hour hackathon cut (record, shrink, heatmap, one guard, a checked fix) and a 20-week build for a final-year version.

## Why the core can't be AI

AI-written code fails in recognisable ways, and a model's opinion about a bug is not a measurement, so the evidence has to come from running the program.

Three reasons drive the design. A model's mistakes are not independent draws: hallucinated package names recur across queries, which is what makes slopsquatting possible, so a second pass from a similar model is weak evidence. A model cannot execute code, and debugging is an experiment: run, observe, narrow, which is exactly how delta debugging frames it ([Zeller and Hildebrandt, 2002](https://doi.org/10.1109/32.988498)). And a teammate, a grader or CI needs a result that reruns to the same answer.

The table maps the known failure shapes of AI code to the module that catches each.

| AI-code failure | Evidence | Caught by |
| --- | --- | --- |
| Missing corner case (quantity = 0) | Second most common of 10 patterns in 333 bugs from three LLMs ([Tambon et al., 2024](https://arxiv.org/abs/2403.08937)) | Shrinker isolates the value; Explorer probes boundaries |
| Hallucinated function, wrong attribute | About 9.6% and 8.6% of those bugs | API guard checks symbols against the installed version |
| Hallucinated package | 19.7% of packages referenced in 576,000 samples from 16 LLMs did not exist ([Spracklen et al., USENIX Security 2025](https://www.usenix.org/conference/usenixsecurity25/presentation/spracklen)) | Package guard |
| Catastrophic-backtracking regex | ReDoS is the fourth most common server-side vulnerability class in npm ([ReDoS SoK, 2024](https://arxiv.org/abs/2406.11618)) | ReDoS guard, confirmed live by the Explorer |
| Insecure defaults (weak keys, MD5, Math.random tokens) | About 40% of Copilot programs in CWE scenarios were vulnerable ([Pearce et al., 2022](https://arxiv.org/abs/2108.09293)) | Crypto and secrets guard |
| Missing ownership check (user A reads user B's data) | A rule class RESTler already tests for | Explorer's cross-user checker |
| Misread requirement | The most common pattern, 20.77% (Tambon et al.) | Not automatable: a person states the expected behaviour once, and it becomes a test |

## Design principles

Six rules decide every design question below.

1. **Evidence before AI.** Every module is a deterministic algorithm that runs offline. AI-off mode is a tested feature, not a fallback.
2. **AI proposes, the oracle decides.** Nothing AI-made reaches the user unchecked. Each suggestion carries the checklist that verified it, or an Unverified label.
3. **One case file per bug.** Every module reads and writes the same record, so one module's by-product becomes another's input (a blackboard architecture).
4. **Shrink first, then look closely.** Costly work (coverage per run, deep tracing, model calls) runs on the 3-step recipe, not the 200-step recording.
5. **Every bug leaves a test behind.** The minimal recipe is exported as a Playwright or HTTP test, so a fixed bug stays fixed.
6. **One engine, thin surfaces.** The CLI, VS Code extension, MCP server and dashboard all call the same engine API; no logic lives in a surface.

## Architecture

```mermaid
flowchart TB
  subgraph S["Surfaces: thin, no logic"]
    CLI[CLI]
    VSC[VS Code extension]
    MCP[MCP server]
    DASH[Local dashboard]
  end
  S -- JSON-RPC --> E
  subgraph E["Engine package: all the logic"]
    REC["Record<br/>user session + snapshots"] --> REP["Replay<br/>rerun steps, judge pass/fail"]
    REP --> SHR["Shrink<br/>delta debugging, minimal recipe"]
    SHR --> LOC["Localize<br/>SBFL from shrink runs"]
    LOC --> FIX["Repair (AI)<br/>drafts patches; replay verifies"]
    CASE[("Case file: one folder per bug<br/>trace, runs + coverage, minimal recipe,<br/>spectrum, findings, patches, regression test")]
    REC <--> CASE
    REP <--> CASE
    SHR <--> CASE
    LOC <--> CASE
    FIX <--> CASE
    EXP["Explorer<br/>stateful API fuzzing (Schemathesis)"] -- new cases --> CASE
    GRD["Guards<br/>fake packages and APIs, ReDoS, crypto"] -- findings --> CASE
  end
```

Every module reads and writes one case file; only Repair needs a model.

Bugs enter from a recording or from the Explorer. Every module adds evidence to the case file, and Repair, the only step that needs a model, re-runs Replay before it shows a patch.

## Modules

Eight modules, each a step that reads the case file and adds evidence to it. Each is described theory first, then what to build.

### 1. Recorder (your time-travel idea)

**Theory.** Record-and-replay saves only the inputs that make a run non-deterministic (user events, network responses, time, randomness), then re-runs to get the same behaviour. Full runtime time travel, as in rr or Replay.io, records the whole runtime and takes years to build. Pinpoint does event-level time travel: inputs plus a state snapshot per step.

**Build.**

- A browser script for dev builds: semantic actions with stable locators (role and name, `data-testid`), fetch/XHR requests and responses, console errors, uncaught exceptions with stacks.
- Express middleware that tags each request with the session and step id from a header, and logs request, response and exception.
- A snapshot per step: DOM (rrweb), the app store if it uses Redux or Zustand, and the matching server log slice. A timeline scrubs through them.
- Password and card fields masked by default.

**In → out:** a user session → `trace.json`. **Feeds:** Replayer, Explorer (traffic to infer an API spec), Explainer.

### 2. Replayer and oracle

**Theory.** Delta debugging needs a test that answers PASS, FAIL or UNRESOLVED for any subset of steps. UNRESOLVED matters: drop the create-cart step and checkout fails differently, which must not count as the bug.

**Build.**

- Compile a trace into a Playwright script (UI steps) or an HTTP sequence (API steps).
- Reset the world before every run: fresh database from a seed or snapshot, frozen clock (Playwright's clock API), seeded randomness, recorded third-party responses played back.
- Failure signature = error type + normalised message + top in-app stack frames (+ HTTP status and route). Same signature → FAIL, clean run → PASS, anything else → UNRESOLVED.
- Run each candidate 3 times and report a reproduction rate; under 100% signals a race or a timing bug.

**In → out:** steps → verdict, signature, coverage file. **Feeds:** Shrinker, Localizer, Repair.

### 3. Shrinker (delta debugging)

**Theory.** ddmin splits the failing steps into n chunks and tests each chunk and each complement. If one still fails, it keeps that part; otherwise it doubles n. It stops at a 1-minimal set, where removing any single step makes the failure vanish. On a Mozilla crash it kept 3 of 95 user actions after 82 test runs ([Zeller, 2001](https://huang.isis.vanderbilt.edu/cs4278/readings/delta.pdf)).

**Build.**

- ddmin over steps, with a cache so no subset runs twice.
- Dependency-aware chunks, borrowed from RESTler: a step that uses an id (`cartId`) depends on the step whose response produced it, so they leave together. UI steps are grouped by page visit, as in hierarchical delta debugging. Fewer UNRESOLVED runs means faster shrinking.
- Value shrinking afterwards: strings shorter, numbers toward 0, lists shorter, so the recipe reads quantity = 0 rather than quantity = 105.
- Isolation mode (Zeller's dd algorithm): the smallest difference between a passing and a failing run, such as quantity 1 → 0 being the only change.
- Export of the minimal recipe as a regression test.

**In → out:** a long trace → a minimal recipe, the isolated difference, and every run made along the way with its label. **Feeds:** Localizer, Repair, Bisect, Reporter.

**Prior art:** [Hammoudi et al. (FSE 2015)](https://cs.unibg.it/esecfse_proceedings/fse15/p333-hammoudi.pdf) already applied delta debugging to web-app recordings. Cite them; the new part is what the shrink runs feed next.

### 4. Localizer (bug heatmap)

**Theory.** Spectrum-based fault localization (SBFL) records which lines each run executes. For each line s, e\_f(s) and e\_p(s) count the failing and passing runs that executed it, and F is the number of failing runs. A line run by every failing run and few passing runs scores near 1:

```latex
\text{Ochiai}(s) = \frac{e_f(s)}{\sqrt{F \cdot \left(e_f(s) + e_p(s)\right)}}
```

**The trick.** SBFL needs many passing runs that resemble the failing one, and AI-built projects rarely have tests. The Shrinker has just made dozens of near-identical runs labelled PASS or FAIL. Record coverage on each and the spectrum comes free.

**Known limits and fixes.**

- Same line, different value: `total / qty` also runs in passing runs, so line coverage cannot see qty = 0. Add branch coverage, and later value predicates such as qty == 0 at cart.ts:40, true in every failing run and no passing one (statistical debugging, Liblit et al., 2005).
- Ties: lines in one basic block share a score. Break ties with the crash stack and guard findings, then optionally an AI re-rank of the top 10, shown in its own column.
- Nearest neighbour: diff the failing run's coverage against the most similar passing run, which isolation mode already found (Renieris and Reiss, 2003).

**Build.**

- Server coverage per run from Node's built-in V8 coverage (`NODE_V8_COVERAGE`); browser coverage from Playwright's `page.coverage` in Chromium, mapped through source maps.
- Functions scored first, then lines inside the top functions.
- In VS Code: gutter heat colours and a Top suspects panel that says why each line ranks where it does.

**In → out:** labelled runs + coverage → ranked lines with reasons → a context pack (top 5 lines and their functions). **Feeds:** Repair, VS Code, Jump to bug.

### 5. Explorer (stateful API fuzzer)

**Theory.** RESTler reads an OpenAPI spec, infers which request produces the values another consumes (create a user before deleting one), and grows valid request sequences. It flags 5xx responses and rule breaks, such as a deleted resource that is still readable.

**Build.**

- The OpenAPI file if there is one; otherwise a spec inferred from recorded traffic (`/users/123` → `/users/{id}`, body schemas from observed JSON).
- No home-made fuzzer. Run [Schemathesis](https://schemathesis.readthedocs.io/en/stable/explanations/stateful/), which already chains calls through inferred links and shrinks failures, and import its failures as cases.
- Two checkers of our own: cross-user access (create as A, read as B, expect 403 or 404) and timeouts on inputs carrying ReDoS attack strings from the Guards.

**In → out:** a spec, given or inferred → crashing request sequences as new cases. **Feeds:** Shrinker, Localizer (more labelled runs), ReDoS guard (end-to-end proof).

### 6. Guards (AI-specific mistakes)

Guards are fast static checks with a dynamic confirmation step. They run on save, on every AI-authored diff, and on every patch the Repair loop proposes.

**6a. Package and API hallucination.** Spracklen et al. generated 576,000 code samples with 16 LLMs. Of the packages referenced, 19.7% did not exist, 205,474 unique fake names, about 5.2% for commercial models and 21.7% for open-source ones. Attackers can register those names (slopsquatting).

- Check every import and manifest entry: registry existence, age, downloads, repository link, install scripts, edit distance to popular names, and the paper's published list of hallucinated names.
- Go past existing checkers such as [slopcheck](https://pypi.org/project/slopcheck/) and [SlopGuard](https://pypi.org/project/slopguard-cli/), which stop at package names. Flag **hallucinated APIs**: imported symbols, methods and options missing from the installed version. Read them from the package's type definitions without running it, and suggest the nearest real name.

**6b. ReDoS.** Backtracking engines (V8, Python's `re`) try every way a pattern could match, and nested quantifiers such as `(a+)+$` make that exponential. Node runs JavaScript on one thread, so one evil request stalls every user (Staicu and Pradel, 2018).

- Extract regex literals and constant `new RegExp` strings, and analyse them with [recheck](https://makenowjust-labs.github.io/recheck/docs/intro), which returns an attack string.
- Confirm by timing the regex in a worker thread on longer and longer attack strings; report the curve, not a guess.
- Suggest a fix (an input length limit, a rewrite, or a linear engine such as RE2), then verify it: linear per recheck, and identical matches to the original on generated strings.
- Hand the attack string to the Explorer for routes that use the regex; a timeout proves it end to end.

**6c. Crypto and secrets (your RSA idea, reframed).** Heninger et al. (2012) found real devices whose keys shared prime factors because of weak randomness, exposed by batch GCD across many public keys. In September 2026 the public factoring record reached RSA-896, with Claude porting the factoring software to GPUs ([report](https://postquantum.com/security-pqc/rsa-896-factored-claude-gpus/)). RSA-2048 is not at risk from that record, but 1024-bit keys sit just above it.

- Rules for AI-written code: RSA keys under 2048 bits, MD5 or SHA-1 for passwords, unsalted hashes, ECB mode, fixed IVs, `Math.random()` for tokens, JWT secrets in code, TLS verification switched off, API keys in source.
- Batch GCD only as an optional organisation-wide plugin, because one repo holds too few keys for it to matter.

**In → out:** a diff or repo → findings with proof where possible (registry miss, timing curve, rule match). **Feeds:** VS Code squiggles and PR checks, Localizer (tie-break boost), Explorer (attack strings), Repair (a re-check of every patch).

### 7. Repair loop (the only module that needs AI)

**Theory.** Recursive Self-Aggregation (RSA) keeps a population of N answers. Each round it samples K of them and asks the model to merge them into one better answer, for T rounds ([Venkatraman et al., 2025](https://arxiv.org/abs/2509.26626)). The paper's defaults are N = 16, K = 4 and T = 10, and the biggest gain comes from moving K from 1 to 2. On LiveCodeBench-v6 it lifted Qwen3-4B-Instruct-2507 from 49.63 to 56.72 pass@1.

RSA needs no verifier, but Pinpoint has one, so add it. Between rounds, run every candidate patch against the oracle and feed the results into the merge prompt, such as: patch 3 fixed the crash but broke run 12. Call it Verified RSA; it resembles genetic program repair (GenProg), with the model doing the crossover.

**Build.**

- A context pack: minimal recipe, failure signature and stack, top 5 suspects with their functions, variable values at the failure, guard findings, and the installed package's real API for any symbol involved.
- A ladder: single shot → best of N → Verified RSA, stopping at the first patch that passes every gate.
- Eight deterministic gates:
  1. Applies cleanly and type-checks.
  2. The minimal recipe passes and reaches its last step.
  3. The full original recording passes.
  4. Every run that passed during shrinking still passes, with the same responses.
  5. Existing tests pass.
  6. No new guard findings.
  7. No swallowed errors (an empty `catch`, errors turned into 200s) and no large deletions.
  8. Neighbouring inputs (quantity −1, 0, 1, 1,000,000, abc) do not crash.
- Pluggable models: Azure OpenAI, Anthropic or OpenAI, or a local model through Ollama for an offline mode.
- A cost check: N = 16 over 5 rounds is about 96 model calls per bug. Fine locally; cap it on paid APIs.

**In → out:** case file → ranked patches, each with its gate checklist; only all-green patches get an Apply button. **Feeds:** Reporter, and the MCP `verify_patch` tool, which exposes the same gates to outside agents.

### 8. Explainer and reporter

- A deterministic summary first: minimal steps, the isolated difference, the failure signature, the top suspects with scores, and the values at the failure.
- AI rewrites it as a readable story. Every sentence must cite an evidence id from the case file, and a checker drops sentences that cite nothing.
- Stretch: why-questions over the recording (Whyline, Ko and Myers, 2008). Asking why total is NaN walks recorded values back to the step that set them.
- Outputs: the regression test, a Markdown report, a GitHub issue, and the case file itself.

## How the modules connect

Each hand-off turns one module's by-product into another's input. These links, not the individual algorithms, are the project's contribution.

| From → to | What flows | Why it matters |
| --- | --- | --- |
| Recorder → Replayer | ordered steps and snapshots | a user's vague report becomes a rerunnable experiment |
| Recorder → Explorer | observed traffic, turned into an API spec | backends without a spec can still be fuzzed |
| Explorer → Shrinker | crashing request sequences | bugs nobody recorded get found, then made readable |
| Shrinker → Localizer | every run it made, labelled, with coverage | fault localization without a test suite |
| Shrinker (isolation) → Localizer | the nearest passing run | a coverage diff points at the changed path |
| Shrinker → Repair | the minimal recipe | each patch check takes seconds, so many candidates are affordable |
| Shrinker → Repair | the runs that passed | a free regression suite for every patch |
| Localizer → Repair | top 5 lines and their functions | a small context lets small local models work |
| Guards → Localizer | flagged lines | breaks ties between equal scores |
| Guards → Explorer | ReDoS attack strings | proves a regex is reachable and exploitable |
| Guards → Repair | a re-check of every patch | an AI fix cannot add a fake package or an evil regex |
| Recorder → Explainer | values at each step | answers why-questions without re-running |
| Minimal recipe → Bisect | a fast pass/fail test for history | finds the commit or AI edit that broke it |
| Case file → Reporter | everything above | a regression test and a bug story |

The case file is a plain folder, so a Python adapter or a teammate's script can join without touching the engine:

```
.pinpoint/cases/<id>/
  case.json       status, signature, links between artifacts
  trace.json      recorded steps and snapshot refs
  runs/           one folder per replay: verdict, duration, coverage
  minimal.json    minimal recipe and isolated difference
  spectrum.json   per-line counts and scores
  findings.json   guard results
  patches/        candidates and their gate results
  repro.spec.ts   generated regression test
  report.md       the bug story
```

## Where AI goes, and where it must not

AI drafts; it never judges. It sits at the edges where language helps, and every AI row below has a deterministic check beside it.

| Stage | AI's job | What checks it | Works with AI off? |
| --- | --- | --- | --- |
| Record, replay, shrink | none | these stages are the checks | yes |
| Oracle (pass or fail) | none. For bugs that don't crash, AI may draft an assertion from the bug description; a person approves it once and it becomes code | the person's approval, then the code itself | yes |
| Localize | optional re-rank of tied top-10 lines, in its own column | the Ochiai score, always shown beside it | yes |
| Explore | optional realistic field values (emails, product codes) | the server's responses | yes |
| Guards | optional draft of a regex rewrite | recheck says linear, and matches equal the original's on generated strings | yes, with rule-based fixes |
| Repair | drafts patches with Verified RSA | the eight gates | no: the only stage that needs a model |
| Explain | turns evidence into a readable story | every sentence must cite an evidence id | yes, as template text |

Two more rules hold everywhere:

- **Two lanes on every screen.** Evidence is always on. Suggestions are AI-made, and each is tagged Verified, Partly verified or Unverified.
- **No model as judge.** A model deciding whether a bug is fixed would bring back the blind spots the tool exists to remove.

## What to ship: package, CLI, extension, MCP

Ship one engine and four thin surfaces. The engine does all the work and each surface is mostly UI, so no logic is written twice.

| Surface | Used by | What it does | Priority |
| --- | --- | --- | --- |
| Engine package (`@pinpoint/core`) | every surface | algorithms, case file, orchestrator, JSON-RPC server | P0 |
| CLI (`pinpoint`) | developers, CI | `record`, `replay`, `shrink`, `localize`, `guard`, `explore`, `fix`, `bisect`, `report` | P0 |
| Recorder (npm script + Express middleware) | the app under test | captures sessions in dev and staging | P0 |
| VS Code extension | developers | heatmap gutter, case timeline, guard squiggles, Apply verified fix, and Jump to bug, which opens the normal debugger paused at the top suspect through the Debug Adapter Protocol | P1, the demo's face |
| MCP server | Claude Code, Cursor, Copilot agents | tools: `reproduce`, `shrink`, `localize`, `check_imports`, `check_regex`, `verify_patch`, `get_case` | P1, small and high leverage |
| Local dashboard | demos, sharing | shrink animation, timeline, heatmap; reused inside VS Code as a webview | P2 |
| GitHub Action | teams | guards and regression tests on every PR, with a findings comment | P2 |
| Desktop app | nobody | would duplicate the dashboard and VS Code | cut |

Debugger MCP servers already exist: [Microsoft DebugMCP](https://github.com/microsoft/DebugMCP), [mcp-debugger](https://github.com/debugmcpdev/mcp-debugger) and [Chrome DevTools for agents](https://developer.chrome.com/blog/devtools-for-agents-v1). They hand agents breakpoints, stepping and browser control. Pinpoint's MCP hands them experiments and verification, which breakpoints alone cannot give.

Research points the same way: Microsoft's [debug-gym](https://arxiv.org/abs/2503.21557) gives agents pdb and other tools so they gather evidence before proposing a fix.

**Build order:** engine and CLI first, since CI and the MCP need them anyway; then the VS Code extension; then the MCP server as a thin wrapper.

## Is it novel? How it differs from today's debuggers

Yes as a connected system, no as separate features. Every technique is published and neighbouring tools each cover a slice, so claim the connections and prove them with numbers.

A classic debugger is a microscope: powerful, but you must already know where to look and how to get there. Pinpoint runs the experiments that answer where and how, then hands you the microscope already focused, through Jump to bug.

| Tool (Dec 2026) | What it does | What it leaves out |
| --- | --- | --- |
| VS Code, Chrome DevTools, pdb | breakpoints, stepping, inspection | finding where to look; reproducing the bug |
| [Replay.io](https://www.replay.io/debugging) (Replay QA, Replay MCP) | records the browser runtime deterministically; an AI agent explores the app and reports a root cause and fix; agents time-travel through recordings over MCP | no shrinking or spectrum localization described publicly; commercial; browser runtime. The closest competitor: study it before you pitch |
| [Cursor Debug Mode](https://cursor.com/docs/agent/debug-mode) | the agent forms hypotheses, adds logging, asks you to reproduce, fixes, then asks you to reproduce again | you reproduce by hand both times; no shrinking or SBFL; verification is a human check |
| [Sentry Seer](https://docs.sentry.io/product/ai-in-sentry/seer/autofix) | root cause from stack traces, logs, replays and traces; drafts PRs; iterates when CI fails | model reasoning over telemetry; no minimal repro; a paid add-on to Sentry |
| Debugger MCP servers | give agents breakpoints, stepping and browser control | no experiments: no shrinking, localization or patch gates |
| Schemathesis, RESTler | stateful API fuzzing with shrinking | not linked to localization or repair; needs a spec |
| slopcheck, SlopGuard | block hallucinated package names | hallucinated APIs; re-checking AI patches |
| recheck, CodeQL, eslint-plugin-regexp | detect ReDoS-prone regexes | proof through the running app; a verified rewrite |
| GZoltar and its [VS Code extension](https://fenix.tecnico.ulisboa.pt/downloadFile/1689244997262647/94149-steven-brito-resumo.pdf), FLACOCO | SBFL for Java, given a test suite | JavaScript; working without tests |
| Agentless, AutoCodeRover (research) | LLM repair with reproduction tests, SBFL (AutoCodeRover) and several candidate patches (Agentless) | user-session input; web apps; a shipped tool |

**What is genuinely new**

1. Fault localization fed by the shrinker's own runs, so no test suite is needed. Related prior work generated extra tests for localization in PHP apps (Artzi et al., ISSTA 2010).
2. Dependency-aware shrinking of mixed UI and API sessions through RESTler-style producer-consumer links, extending Hammoudi et al. (2015).
3. Verified RSA: population-based patch generation with oracle feedback between rounds, aimed at small local models.
4. AI-specific guards inside the repair loop, hallucinated APIs included, so every AI patch is re-checked.
5. Edit-level bisect of an agent's changes: delta debugging over diff hunks, which was Zeller's first use of the idea in 1999.
6. An MCP server that gives agents experiments and verification rather than breakpoints.

**What reviewers will push on**

- *Isn't this Sentry plus Copilot?* They reason over telemetry with a model; Pinpoint computes the cause and shows the experiment. Answer with experiment 3 in the evaluation plan.
- *Delta debugging on web recordings was published in 2015.* Agree and cite it. The contribution is what the shrink runs unlock next.
- *Replay QA already does this.* It is commercial and AI-first; Pinpoint is open, evidence-first and runs offline. Compare both on one demo app if you can.

## Extra ideas worth adding, and what to cut

Add these in order; the first two give the most novelty per hour of work.

1. **AI-edit bisect.** Agents change twenty files at once. Run ddmin over the diff hunks, with the minimal recipe as the test, to find the one or two hunks that broke the app; try `git bisect` over commits first. Same engine, new input.
2. **Hallucinated-API guard** (6a above). It catches wrong methods, removed options, and APIs that changed after the model's training data.
3. **Chaos mode.** During replay, inject faults such as a failed fetch, a slow database or a 500 from a third-party API, to find error paths AI code never handles. Each failure becomes a case. If you still want ChaosBox, it fits here as a module.
4. **Value predicates.** Instrument comparisons and return values so the heatmap can say qty was 0 here in every failing run (Liblit et al., 2005).
5. **Invariant mining.** Learn facts such as total ≥ 0 from passing runs, Daikon-style, and flag runs that break them. This catches wrong-output bugs that never crash.
6. **Why-questions** over the recording (Whyline).
7. **PR trust check** for AI-authored pull requests: guards plus regression tests as a GitHub check.
8. **Bug memory.** Store signatures with their verified fixes, so a matching signature later suggests the earlier fix by plain lookup.

**Cut or shrink**

- RSA weak-key scanner → keep the crypto and secrets rules only. Batch GCD and a post-quantum readiness report are a separate security product, not a debugger.
- Recursive Self-Aggregation as its own project → keep it inside the Repair loop.
- Full instruction-level time travel → event-level snapshots are enough.
- Writing your own API fuzzer → wrap Schemathesis.

## Tech stack and repo layout

TypeScript end to end in one monorepo. The case file is plain JSON, so a Python adapter (FastAPI, coverage.py) can join later.

| Area | Choice | Why |
| --- | --- | --- |
| Language | TypeScript on Node LTS | VS Code, recorder, MCP and engine share one language |
| First target apps | Express and Next.js API routes | the strongest demo, including the ReDoS freeze |
| Replay | Playwright (Chromium) | stable locators, clock control, network routing, JS coverage |
| DOM snapshots | rrweb | proven session capture |
| Server coverage | `NODE_V8_COVERAGE`, read with c8 | no build-time instrumentation |
| Source mapping | `source-map` | maps bundled code back to TypeScript lines |
| API fuzzing | Schemathesis CLI as a subprocess | stateful runs and shrinking already done |
| ReDoS | recheck plus worker-thread timing | attack strings included |
| Code analysis | TypeScript compiler API | imports, regex literals, crypto rules, type info for API checks |
| Registries | npm registry and PyPI JSON APIs | metadata only, never installing |
| Models | one provider interface: Azure OpenAI, Anthropic, OpenAI, or Ollama locally | swap freely; offline mode |
| MCP | the official MCP TypeScript SDK | what Claude Code, Cursor and Copilot speak |
| Storage | case folders plus a SQLite index | inspectable and easy to diff |
| Sandbox | Docker for replays of untrusted apps | isolation |

```
pinpoint/
  packages/
    core/       case file, orchestrator, JSON-RPC server
    recorder/   browser script + Express middleware
    replay/     trace -> Playwright/HTTP, world reset, oracle
    shrink/     ddmin, dependency chunks, value shrinking, bisect
    localize/   coverage, spectra, Ochiai, ranking
    guards/     packages + APIs, ReDoS, crypto
    explore/    Schemathesis wrapper, spec inference, checkers
    repair/     context pack, model providers, Verified RSA, gates
    report/     regression tests, Markdown, explanations
    cli/  vscode/  mcp/  dashboard/
  demo/shopzero/   AI-built demo app with planted bugs
  bench/           bug zoo + evaluation scripts
```

## Roadmap and team split

| Phase | Weeks | Work | Gate at the end |
| --- | --- | --- | --- |
| 1 · Spine | 1–6 | case-file schema, demo app + bugs, record + replay, ddmin shrinking | M1 (week 6): long session shrinks to a short test |
| 2 · Localize | 7–10 | coverage per run, Ochiai heatmap, package/API guard, ReDoS guard | M2 (week 10): guilty line in the heatmap top 5 |
| 3 · Repair | 11–14 | context pack, eight patch gates, Verified RSA, MCP + Explorer | M3 (week 14): end-to-end demo with a verified fix |
| 4 · Extend | 15–18 | AI-edit bisect, crypto rules, run experiments, user study | M4 (week 18): experiments done, results charted |
| 5 · Ship | 19–20 | docs + video, final report, demo rehearsal | release |

Each gate is a demo you can show. If a gate slips, cut that phase's stretch items, not the gate. The plan assumes three people; the hackathon's length and theme weren't stated, so the cut below assumes 24 hours.

### Team split

| Track | Owns | Shows employers |
| --- | --- | --- |
| A: Capture and shrink | recorder, replayer, oracle, ddmin, value shrinking, bisect, regression-test export | full-stack work plus algorithms |
| B: Localize and surfaces | coverage, SBFL, VS Code extension, dashboard, Jump to bug | full-stack work and developer tooling |
| C: Guards, Explorer and AI | package and API guard, ReDoS, crypto rules, Schemathesis glue, Verified RSA, MCP server | AI engineering and security |
| Everyone | case-file schema (week 1), bug zoo, experiments, report | software engineering practice |

### 24-hour hackathon cut

1. **Hours 0–3:** the ShopZero demo app with three planted bugs: a quantity-0 crash, an evil login regex, a hallucinated import.
2. **Hours 3–9:** recorder (rrweb plus a fetch log) and Playwright replay with a failure signature.
3. **Hours 9–14:** ddmin over steps, and export of the short test.
4. **Hours 14–18:** server coverage per shrink run, Ochiai scores, and a heatmap in the dashboard (VS Code if time allows).
5. **Hours 18–21:** the ReDoS guard with the live freeze, and a single-shot AI fix checked by the recipe and the passing runs.
6. **Hours 21–24:** rehearse the demo and cut anything that isn't working.

## Evaluation: how to prove each claim

Five experiments, one per claim. The third is the headline chart: it tests your original point that AI fixes better from 3 exact steps than from 200 noisy ones.

| Claim | Experiment | Metric | Data |
| --- | --- | --- | --- |
| 1. Shrinking makes bugs readable | shrink every recorded zoo bug | steps before and after; replays used; minutes | bug zoo |
| 2. Shrink runs replace a test suite | SBFL from (a) existing tests, (b) shrink runs, (c) b plus branches and guards, against (d) an LLM reading the whole repo | top-1 and top-5 accuracy; EXAM score (share of code read before reaching the bug) | bug zoo, a BugsJS subset |
| 3. Evidence makes AI fixes better | one model given raw logs and files vs the case-file pack; single shot vs best of N vs Verified RSA; a small local model vs a large cloud model | share of bugs with an all-green patch; model calls per fix | bug zoo |
| 4. Guards catch AI mistakes | package guard on names from the Spracklen list mixed with real packages; ReDoS guard on known-vulnerable and safe regexes | precision, recall, false-positive rate | Spracklen dataset, ReDoS advisories |
| 5. People debug faster | 6 to 10 classmates fix seeded bugs with and without Pinpoint | time to fix; share fixed correctly | ShopZero |

**The bug zoo.** Build 5 to 8 small apps with AI app builders or coding agents (shop, todo, login, booking). Keep the real bugs you hit, seed typical AI ones (missing edge case, fake API, evil regex, missing ownership check), and record one session per bug. The zoo itself is a contribution others can reuse.

## Risks and fallbacks

The biggest risk is replay determinism; most of the others have a ready fallback.

| Risk | Why it bites | Fallback |
| --- | --- | --- |
| Replays aren't deterministic | time, randomness, async races, third-party APIs | freeze the clock, seed randomness, play back external calls, vote over 3 runs, and report flakiness rather than hide it |
| Shrinking is slow | a browser replay costs seconds, and ddmin can need hundreds of them | replay at the API level when possible, parallel workers with separate databases, an outcome cache, dependency chunks, a time budget |
| Coverage mapping breaks | bundlers and source maps | start with server-side Node coverage; add browser coverage later |
| SBFL ties, or two bugs at once | one basic block shares a score; two faults blur the spectrum | function level first, branch coverage, the crash stack; one failure signature at a time |
| AI patches that cheat | they swallow the error, delete the feature, or special-case the input | the eight gates, neighbouring inputs, a diff-size limit |
| Running untrusted code | packages and apps under test | never install flagged packages; registry metadata only; replays in Docker |
| Model cost | about 96 calls per bug with RSA | a small local model, capped N and T, stop at the first all-green patch |
| Scope creep | eight modules for three people | the MVP is the spine, two guards and the MCP server; everything else is stretch |

## Five-minute demo

One story: a bug nobody can describe becomes a proven fix in five minutes.

1. **The crash (0:00–0:45).** Open ShopZero, an app built with an AI app builder. A teammate clicks around for two minutes and checkout crashes. Ask what they did; they can't say.
2. **The shrink (0:45–1:45).** The dashboard shows the long recording. Press Shrink and watch the steps fall away to three: add item, set quantity 0, checkout. A Playwright test appears.
3. **The heatmap (1:45–2:30).** VS Code lights up the guilty line. Jump to bug opens the normal debugger, paused there with quantity = 0.
4. **The fix (2:30–3:30).** Fix runs its candidates, and the first all-green patch shows its eight-gate checklist. Apply it, and the new test passes.
5. **The guards (3:30–4:30).** Type about 30 characters into the login form and the whole server freezes. Pinpoint flags the regex, shows the timing curve and applies a verified rewrite, and the server survives. Then an AI pull request with a hallucinated import gets blocked.
6. **The agent (4:30–5:00).** A coding agent calls `verify_patch` on its own fix. It fails gate 4 because it broke a run that used to pass, so the agent tries again.

Close on the chart from experiment 3.

## Sources

**Papers**

- Zeller and Hildebrandt, [Simplifying and Isolating Failure-Inducing Input](https://doi.org/10.1109/32.988498), IEEE TSE 2002
- Zeller, [Automated Debugging: Are We Close?](https://huang.isis.vanderbilt.edu/cs4278/readings/delta.pdf), IEEE Computer 2001 (the Mozilla example)
- Zeller, Yesterday, My Program Worked. Today, It Does Not. Why? ESEC/FSE 1999
- Misherghi and Su, HDD: Hierarchical Delta Debugging, ICSE 2006
- Hammoudi, Burg, Bae and Rothermel, [On the Use of Delta Debugging to Reduce Recordings and Facilitate Debugging of Web Applications](https://cs.unibg.it/esecfse_proceedings/fse15/p333-hammoudi.pdf), ESEC/FSE 2015
- Jones and Harrold, Empirical Evaluation of the Tarantula Automatic Fault-Localization Technique, ASE 2005
- Abreu, Zoeteweij and van Gemund, On the Accuracy of Spectrum-based Fault Localization, 2007
- Szatmári et al., [On the Integration of Spectrum-Based Fault Localization Tools into IDEs](https://arxiv.org/abs/2403.11538), 2024
- Liblit et al., Scalable Statistical Bug Isolation, PLDI 2005
- Renieris and Reiss, Fault Localization with Nearest Neighbor Queries, ASE 2003
- Artzi, Dolby, Tip and Pistoia, Directed Test Generation for Effective Fault Localization, ISSTA 2010
- Ko and Myers, Debugging Reinvented (the Whyline), ICSE 2008
- Atlidakis, Godefroid and Polishchuk, RESTler: Stateful REST API Fuzzing, ICSE 2019
- Spracklen et al., [We Have a Package for You!](https://www.usenix.org/conference/usenixsecurity25/presentation/spracklen), USENIX Security 2025
- Tambon et al., [Bugs in Large Language Models Generated Code: An Empirical Study](https://arxiv.org/abs/2403.08937), 2024
- [A Survey of Bugs in AI-Generated Code](https://arxiv.org/abs/2512.05239), 2025
- Davis, Coghlan, Servant and Lee, The Impact of Regular Expression Denial of Service (ReDoS) in Practice, ESEC/FSE 2018
- Staicu and Pradel, Freezing the Web: A Study of ReDoS Vulnerabilities in JavaScript-based Web Servers, USENIX Security 2018
- [SoK: A Literature and Engineering Review of ReDoS](https://arxiv.org/abs/2406.11618), 2024
- Heninger, Durumeric, Wustrow and Halderman, Mining Your Ps and Qs, USENIX Security 2012
- Pearce et al., [Asleep at the Keyboard?](https://arxiv.org/abs/2108.09293), IEEE S&P 2022
- Venkatraman et al., [Recursive Self-Aggregation Unlocks Deep Thinking in Large Language Models](https://arxiv.org/abs/2509.26626), 2025
- Le Goues et al., GenProg, IEEE TSE 2012
- Xia et al., [Agentless](https://arxiv.org/abs/2407.01489), 2024; Zhang et al., [AutoCodeRover](https://arxiv.org/abs/2404.05427), ISSTA 2024
- Microsoft Research, [debug-gym](https://arxiv.org/abs/2503.21557), 2025

**Tools and news**

- [Cursor Debug Mode](https://cursor.com/docs/agent/debug-mode)
- [Sentry Seer Autofix](https://docs.sentry.io/product/ai-in-sentry/seer/autofix)
- [Replay.io](https://www.replay.io/debugging) and the [Replay QA launch](https://www.producthunt.com/products/replay-4/launches/replay-for-test-suites)
- [Microsoft DebugMCP](https://github.com/microsoft/DebugMCP), [mcp-debugger](https://github.com/debugmcpdev/mcp-debugger), [Chrome DevTools for agents 1.0](https://developer.chrome.com/blog/devtools-for-agents-v1)
- [Schemathesis stateful testing](https://schemathesis.readthedocs.io/en/stable/explanations/stateful/)
- [slopcheck](https://pypi.org/project/slopcheck/), [SlopGuard](https://pypi.org/project/slopguard-cli/)
- [recheck](https://makenowjust-labs.github.io/recheck/docs/intro)
- [GZoltar for VS Code, thesis summary](https://fenix.tecnico.ulisboa.pt/downloadFile/1689244997262647/94149-steven-brito-resumo.pdf)
- [RSA-896 factored with Claude](https://postquantum.com/security-pqc/rsa-896-factored-claude-gpus/) and the [RSA numbers list](https://en.wikipedia.org/wiki/RSA_numbers)
