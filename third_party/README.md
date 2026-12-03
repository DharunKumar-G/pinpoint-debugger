# third_party/

Code we did not write. Read `.claude/skills/reuse-first/SKILL.md` before adding anything here.

```
third_party/
  <name>/        vendored upstream source, unmodified
    LICENSE      verbatim from upstream
    SOURCE.md    upstream URL, commit SHA, date copied, files taken, why we vendor instead of depending
  _spikes/       scratch clones for reuse spikes: gitignored, never imported by product code
```

## Rules

- Licenses we may vendor, copy or port: MIT, BSD-2-Clause, BSD-3-Clause, Apache-2.0 (keep its NOTICE), ISC, 0BSD.
- MPL-2.0: only as an unmodified npm dependency.
- GPL, AGPL, LGPL, non-commercial (CC-BY-NC and similar), custom, or no license: reference only. Read it, cite it, write our own.
- Never edit vendored files. Adapt them in `packages/<pkg>/src/adapters/`.
- Every folder here matches a `research/registry.yaml` entry whose decision is `vendor`.
- Every vendored or ported source is listed in the root `THIRD_PARTY_NOTICES.md`, updated in the same commit.
