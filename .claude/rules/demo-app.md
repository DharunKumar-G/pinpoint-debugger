---
paths:
  - "demo/**"
  - "bench/zoo/**"
---

# Demo app rules (ShopZero and the bug zoo)

- Planted bugs are intentional. Don't fix them, refactor them away, or add comments or names that reveal them (no "bug", "TODO fix", "intentional", "planted").
- The answer keys live only in `demo/shopzero/BUGS.md` and `bench/zoo/<app>/BUGS.md` (and, for the scorers, `bench/src/zoo.ts`). Never paste it into prompts, context packs, cassettes or fixtures that an LLM sees.
- The fixed variant of each bug lives behind `AppOptions.fixed` (`--fixed` flag), inside the same function, so tests can compare buggy and fixed behaviour.
- Test-only routes (`/__pinpoint/*`, `/api/slow`, `/api/flaky`) are registered only when `testMode` is true.
- IDs come from counters that `POST /__pinpoint/reset` resets, so replays are deterministic. Never use random IDs in the demo.
