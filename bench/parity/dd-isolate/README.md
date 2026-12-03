# dd isolation parity vectors

`vectors.json` holds the answers of the reference implementation, `debuggingbook.DeltaDebugger.dd` in mode `'+-'`
(debuggingbook 1.3.2, MIT, by Zeller's group), on 10 small cases. The TypeScript port `isolate` in
`packages/shrink/src/isolate.ts` is correct when it reproduces every vector.

## Case format

Items are the integers `1..n`; the failing input is all of them. Like `bench/parity/ddmin`, each case defines the
test outcome declaratively:

- `all`: the test returns `FAIL` when every listed item is present in the subset, otherwise `PASS`.
- `requires`: the test returns `UNRESOLVED` when any listed item is missing.
- `passing`: the passing input to start from, a subset of `1..n` that passes.

Each vector records `pass` (the maximized passing input), `fail` (the minimized failing input) and `tests` (test
calls, including dd's two initial checks of `passing` and of the failing input). `fail` minus `pass` is a 1-minimal
failure-inducing difference.

## How the original is run

debuggingbook's `dd` always starts from an empty passing input. The generator runs it over the items of the failing
input that `passing` lacks, and each test adds `passing` back, which is the same search started from `passing`.
`dd` splits a Python set of indices in `list(set)` order, which is CPython's hash-table order rather than index
order; the generator makes `split` sort the indices first. For these 10 cases the unpatched original gives the same
vectors (checked on 2026-12-03); the patch only keeps future cases deterministic.

## How the TypeScript test uses it

- Cache off: `pass`, `fail` and `tests` must all match exactly.

## Regenerating

Only when `CASES` in `generate.py` change. On Windows, install debuggingbook without its dependencies (see
`bench/parity/sbfl-ochiai/README.md`).

```
.venv/bin/python bench/parity/dd-isolate/generate.py bench/parity/dd-isolate/vectors.json
```

Never edit `vectors.json` by hand.
