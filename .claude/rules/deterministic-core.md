---
paths:
  - "packages/core/**"
  - "packages/recorder/**"
  - "packages/replay/**"
  - "packages/shrink/**"
  - "packages/localize/**"
  - "packages/guards/**"
  - "packages/explore/**"
---

# Deterministic core rules

- No imports of `@pinpoint/llm` or any model SDK in these packages. `packages/core/test/boundaries.test.ts` fails the build if one appears.
- No `Date.now()`, argument-less `new Date()`, `Math.random()` or `crypto.randomUUID()` in algorithm code. Take a `Clock` or `Rng` from `@pinpoint/core` as a parameter; only the CLI edge passes `systemClock`.
- Network access only through injected interfaces (`Target`, `RegistryClient`, `HttpClient`) so tests can pass fakes.
- When output depends on order, iterate object keys and map entries in sorted order.
- Verdict, score and signature functions are pure. Every new persisted output gets a test that produces it twice and asserts byte-identical JSON.
- A replay is never allowed to create a new case: send the `x-pinpoint-replay: 1` header.
