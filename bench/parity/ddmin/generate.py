"""Generate ddmin parity vectors from The Debugging Book's reference ddmin.

Usage (Python >= 3.10, in a virtual environment):
    pip install debuggingbook==1.3.2
    python bench/parity/ddmin/generate.py bench/parity/ddmin/vectors.json

The committed vectors.json was produced by this script with debuggingbook 1.3.2 on 2026-12-03.
The TypeScript port in packages/shrink must reproduce `result` exactly, and with its cache turned
off it must also make exactly `tests` calls (the count includes ddmin's initial full-input check).
Source: https://github.com/uds-se/debuggingbook (MIT). Regenerate only when CASES change.
"""
import json
import sys
import warnings

warnings.filterwarnings("ignore")
from debuggingbook.DeltaDebugger import ddmin, PASS, FAIL, UNRESOLVED  # noqa: E402

# Each case: n items (1..n) and a declarative predicate both languages can evaluate.
#   all:      FAIL iff every listed item is present
#   requires: UNRESOLVED if any listed item is missing (models a broken dependency)
CASES = [
    {"name": "single-cause", "n": 8, "all": [5]},
    {"name": "two-causes-split", "n": 8, "all": [1, 8]},
    {"name": "three-causes", "n": 16, "all": [2, 9, 15]},
    {"name": "adjacent-pair", "n": 10, "all": [4, 5]},
    {"name": "with-dependency", "n": 12, "all": [7, 11], "requires": [3]},
    {"name": "dependency-is-cause", "n": 12, "all": [3, 7], "requires": [3]},
    {"name": "spine-like", "n": 24, "all": [2, 3, 17, 24], "requires": [1]},
    {"name": "large-two-causes", "n": 1000, "all": [137, 842]},
    {"name": "whole-input", "n": 4, "all": [1, 2, 3, 4]},
    {"name": "two-items", "n": 2, "all": [2]},
]


def make_test(case, counter):
    must = set(case["all"])
    req = set(case.get("requires", []))

    def test(inp):
        counter["tests"] += 1
        s = set(inp)
        if not req.issubset(s):
            return UNRESOLVED
        return FAIL if must.issubset(s) else PASS

    return test


def main(out_path):
    vectors = []
    for case in CASES:
        counter = {"tests": 0}
        test = make_test(case, counter)
        items = list(range(1, case["n"] + 1))
        result = ddmin(test, items)
        vectors.append({
            "name": case["name"],
            "n": case["n"],
            "all": case["all"],
            "requires": case.get("requires", []),
            "result": list(result),
            # counts every call, including ddmin's initial `assert test(inp) != PASS`
            "tests": counter["tests"],
        })
    with open(out_path, "w", encoding="utf-8", newline="\n") as f:
        json.dump({"source": "debuggingbook.DeltaDebugger.ddmin", "debuggingbook": "1.3.2",
                   "values": {"PASS": PASS, "FAIL": FAIL, "UNRESOLVED": UNRESOLVED},
                   "vectors": vectors}, f, indent=2, sort_keys=True)
        f.write("\n")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "vectors.json")
