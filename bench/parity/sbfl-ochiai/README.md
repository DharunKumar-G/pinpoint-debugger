# SBFL parity vectors (Ochiai, Tarantula)

`vectors.json` holds the scores of the reference implementation, debuggingbook's `OchiaiDebugger` and
`TarantulaDebugger` (debuggingbook 1.3.2, MIT, by Zeller's group), for the chapter's `middle()` example: 100
passing and 100 failing inputs (`MIDDLE_PASSING_TESTCASES`, `MIDDLE_FAILING_TESTCASES`). The formulas in
`packages/localize/src/sbfl.ts` are correct when they reproduce every vector.

## Format

- `F`, `P`: the number of failing and passing runs.
- `lines`: one entry per line of `middle()` that ran at least once (line 1 is the `def` line), with `ef` and `ep`
  (failing and passing runs that executed it) and both scores rounded to 6 decimals. Line 6 (`return y`) is the
  chapter's bug and scores highest.

## How the TypeScript test uses it

`ochiai(ef, ep, F)` and `tarantula(ef, ep, F, P)` must match `ochiai` and `tarantula` to 6 decimals for every line.

## Regenerating

Only when the inputs change. On Windows `pip install debuggingbook==1.3.2` fails (its dependency `datrie` needs a
C++ compiler); install it without dependencies plus what this chapter imports:

```
python -m venv .venv
.venv/bin/pip install debuggingbook==1.3.2        # Windows: .venv\Scripts\pip install --no-deps debuggingbook==1.3.2 markdown scikit-learn
.venv/bin/python bench/parity/sbfl-ochiai/generate.py bench/parity/sbfl-ochiai/vectors.json
```

Never edit `vectors.json` by hand.
