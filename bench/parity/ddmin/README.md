# ddmin parity vectors

`vectors.json` holds the answers of the reference implementation, `debuggingbook.DeltaDebugger.ddmin`
(debuggingbook 1.3.2, MIT, by Zeller's group), on 10 small cases. The TypeScript port in `packages/shrink/src/ddmin.ts`
is correct when it reproduces every vector.

## Case format

Items are the integers `1..n`. Each case defines the test outcome declaratively, so both languages compute it the same way:

- `all`: the test returns `FAIL` when every listed item is present in the subset, otherwise `PASS`.
- `requires`: the test returns `UNRESOLVED` when any listed item is missing (this models a step whose producer was removed).

Each vector records `result` (the reduced list) and `tests` (number of test calls, including ddmin's initial check
that the full input does not pass).

## How the TypeScript test uses it

- Cache off: `result` and `tests` must both match exactly.
- Cache on: `result` must match and the number of real test calls must be at most `tests`.

## Regenerating

Only when `CASES` in `generate.py` change:

```
python -m venv .venv
.venv/bin/pip install debuggingbook==1.3.2        # Windows: .venv\Scripts\pip
.venv/bin/python bench/parity/ddmin/generate.py bench/parity/ddmin/vectors.json
```

Never edit `vectors.json` by hand.
