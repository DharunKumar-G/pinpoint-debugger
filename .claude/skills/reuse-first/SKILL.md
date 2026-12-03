---
name: reuse-first
description: Use before implementing any algorithm, technique or tool that comes from a research paper or a known project (delta debugging, SBFL/Ochiai, RESTler-style API fuzzing, ReDoS detection, package-hallucination checks, Recursive Self-Aggregation, batch GCD, invariant mining, session recording), and before adding any new dependency. Finds and tries the official code first; writes our own only if that fails.
argument-hint: "[registry-id or technique name]"
---

# Reuse first: $ARGUMENTS

Goal: never hand-write what an official, licensed, working implementation already does, and never ship code we may not legally use. Every decision ends up in `research/registry.yaml`.

## 1. Look it up

1. Find the entry in `research/registry.yaml` whose `id` or `technique` matches `$ARGUMENTS`.
2. If its `status` is `adopted`, `ported`, `reimplemented` or `rejected`, follow its `decision` and stop. Don't re-research a settled entry.
3. If its status is `candidate`, read its candidates and continue at step 3 with the best one. Re-check any license marked `license_checked: false`.
4. If there is no entry, continue at step 2 and create one.

## 2. Find the code (delegate the search)

Use the `paper-scout` subagent. Give it the paper title, authors and year (or the technique name), plus our needs: TypeScript on Node 22+, Python 3.11+ allowed as a pinned subprocess, must run on Windows and Linux. It returns ranked candidates as a YAML snippet in the registry's format.

## 3. Gate checks (all must pass to reuse code)

- **License**, read from the LICENSE file at the commit you will pin, never from a README badge:
  - Copy, vendor or port: MIT, BSD-2-Clause, BSD-3-Clause, Apache-2.0 (keep the NOTICE), ISC, 0BSD.
  - Dependency only, unmodified: MPL-2.0.
  - Reference only (read, cite, write our own): GPL, AGPL, LGPL, any non-commercial license, custom licenses, or no license at all.
- **Runs here:** works on Windows and Linux, either as an npm package or as a CLI we can pin (`uvx <tool>==<version>` for Python).
- **Fit:** a wrapper of about 200 lines or less adapts its input and output to our interfaces.
- **Alive enough:** note the last release date and open issues. Unmaintained is acceptable if the code is small and has tests.

## 4. Choose the integration mode (first one that works)

1. **use** — `pnpm add <pkg>@<exact-version>`, wrapped behind our interface in `packages/<pkg>/src/adapters/<name>.ts`.
2. **subprocess** — call its CLI with a pinned version and parse machine-readable output (JSON, JUnit, HAR). Never parse human-readable text if a machine format exists.
3. **vendor** — copy the source unmodified into `third_party/<name>/` with `LICENSE` and `SOURCE.md` (URL, commit SHA, date, files, reason). Adaptations go in our wrapper.
4. **port** — translate it to TypeScript inside our package. The file header cites the paper, the source repo and commit, and the license. Generate parity vectors by running the original once (`bench/parity/<id>/generate.py` writes `vectors.json`), commit both, and make our tests reproduce the vectors exactly.
5. **reimplement** — from the paper, only when 1–4 fail. Still use the paper's worked examples, and any vectors from the original code, as tests.

## 5. Spike (timeboxed)

- Work only in `third_party/_spikes/<id>/` (gitignored). Clone or download at a pinned commit or version.
- First run the project's own tests or examples, then run it on our fixture (`demo/shopzero`, or `bench/fixtures/<id>/`).
- Stop after 3 failed attempts or about an hour. A failure means it won't build, needs an unsupported runtime, gives wrong results on its own examples, or is too slow for our fixture.
- Never run install scripts with `--force` or `sudo`, and never import from `_spikes/` in product code.

## 6. Record the decision (also when reuse fails)

Update the registry entry: `decision`, `decision_reason`, `status`, the pinned `version` or `commit`, and append to `spike_log` one item with `date`, `tried`, `command` and `result`. Add the source to `THIRD_PARTY_NOTICES.md` if you vendored or ported. Commit with `reuse(<id>): <decision> — <one line why>`.

## 7. Then build

Return to the plan's task: failing test first (parity vectors or the paper's examples), then the adapter, port or implementation, then `pnpm check`.

## Fallback rule

If the official code fails the spike, write our own, but keep the citation header, reuse its tests or examples as vectors where the license allows, and leave the spike log explaining why reuse failed.
