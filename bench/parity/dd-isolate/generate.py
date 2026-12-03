"""Generate dd isolation parity vectors from The Debugging Book's DeltaDebugger.dd (mode '+-').

Usage (Python >= 3.10, in a virtual environment):
    pip install debuggingbook==1.3.2    # on Windows: see bench/parity/dd-isolate/README.md
    python bench/parity/dd-isolate/generate.py bench/parity/dd-isolate/vectors.json

The committed vectors.json was produced by this script with debuggingbook 1.3.2 on 2026-12-03.
debuggingbook's dd always starts from an empty passing input, so a case with a `passing` subset
runs dd over the items of the failing input that `passing` lacks, and each test adds `passing`
back. The TypeScript port in packages/shrink/src/isolate.ts must reproduce `pass`, `fail` and,
with its cache off, `tests` exactly (the count includes dd's two initial checks).
Source: https://github.com/uds-se/debuggingbook (MIT). Regenerate only when CASES change.
"""
import json
import sys
import warnings

warnings.filterwarnings("ignore")
import debuggingbook.DeltaDebugger as D  # noqa: E402

# dd splits a Python set of indices with list(set), whose order is CPython's hash-table order
# (list({9, 17, 3}) == [9, 3, 17]). The algorithm means index order, so split sorted indices.
_original_split = D.split
D.split = lambda elems, n: [type(elems)(part) for part in _original_split(sorted(elems), n)]

# Each case: n items (1..n), a declarative test both languages can evaluate, and a passing subset.
#   all:      FAIL iff every listed item is present
#   requires: UNRESOLVED if any listed item is missing (models a broken dependency)
#   passing:  the passing input to start from (a subset of 1..n that passes)
CASES = [
    {"name": "empty-passing", "n": 8, "all": [3, 6], "passing": []},
    {"name": "single-cause", "n": 8, "all": [5], "passing": [1, 2]},
    {"name": "two-causes-half-given", "n": 16, "all": [2, 11], "passing": [2]},
    {"name": "with-dependency", "n": 12, "all": [7, 11], "requires": [3], "passing": [1, 3]},
    {"name": "spine-like", "n": 24, "all": [2, 3, 17, 24], "requires": [1], "passing": [1, 2, 3]},
    {"name": "three-causes", "n": 16, "all": [2, 9, 15], "passing": []},
    {"name": "large-passing", "n": 32, "all": [5, 20, 31], "passing": [1, 2, 3, 4, 6, 7, 8, 9, 10, 20]},
    {"name": "adjacent-pair", "n": 10, "all": [4, 5], "passing": [4]},
    {"name": "two-items", "n": 2, "all": [1, 2], "passing": [1]},
    {"name": "large-two-causes", "n": 200, "all": [37, 142], "passing": [37]},
]


class Failure(Exception):
    pass


def make_fun(case):
    must = set(case["all"])
    req = set(case.get("requires", []))
    given = set(case["passing"])

    def fun(inp):
        present = given | set(inp)
        if not req.issubset(present):
            raise ValueError("unresolved")
        if must.issubset(present):
            raise Failure("fail")

    return fun


def main(out_path):
    vectors = []
    for case in CASES:
        items = list(range(1, case["n"] + 1))
        given = set(case["passing"])
        rest = [item for item in items if item not in given]  # dd's input, in order
        fun = make_fun(case)
        with D.DeltaDebugger() as debugger:
            fun(rest)
        debugger.tests = 0
        c_pass, c_fail, _ = debugger.dd("inp", {"inp": rest}, mode="+-")
        vectors.append({
            "name": case["name"],
            "n": case["n"],
            "all": case["all"],
            **({"requires": case["requires"]} if "requires" in case else {}),
            "passing": case["passing"],
            "pass": sorted(given | set(c_pass)),
            "fail": sorted(given | set(c_fail)),
            "tests": debugger.tests,
        })
    with open(out_path, "w", encoding="utf-8", newline="\n") as out:
        json.dump({"source": "debuggingbook 1.3.2, DeltaDebugger.dd(mode='+-'), split over sorted indices", "vectors": vectors}, out, indent=2)
        out.write("\n")


if __name__ == "__main__":
    main(sys.argv[1])
