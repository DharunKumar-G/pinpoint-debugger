"""Generate change-dd parity vectors from The Debugging Book's ChangeDebugger.

Usage (Python >= 3.10, in the repo's .venv with debuggingbook 1.3.2 installed --no-deps):
    python bench/parity/change-dd/generate.py bench/parity/change-dd/vectors.json

ChangeDebugger.min_patches() splits the difference between a passing and a failing source into
diff_match_patch line patches and runs DeltaDebugger.dd (mode '+-') over them. For each case this
script records the patches, the verdict of every patch subset dd tested (keyed by the sorted patch
indices), and dd's passing set, failing set and number of tests. `tests` counts the calls of
DeltaDebugger.dd itself; the sets are asserted equal to min_arg_diff's. packages/shrink's bisectEdits uses
the isolate port (packages/shrink/src/isolate.ts) with hunks as items; its test replays the recorded
verdicts and must reach the same sets with the same number of tests.
Source: https://github.com/uds-se/debuggingbook (MIT). Regenerate only when CASES change.
"""
import json
import sys
import warnings

warnings.filterwarnings("ignore")
import debuggingbook.DeltaDebugger as D  # noqa: E402
from debuggingbook.ChangeDebugger import ChangeDebugger, patch, patch_string  # noqa: E402

# Same as bench/parity/dd-isolate: split sorted indices, not Python set order.
_original_split = D.split
D.split = lambda elems, n: [type(elems)(part) for part in _original_split(sorted(elems), n)]

PAD = "\n".join(f"# filler line {i}" for i in range(12))

# 1. The book's example: adding quote handling to remove_html_markup breaks '"foo"'.
HTML_PASS = '''def remove_html_markup(s):
    tag = False
    out = ""
    for c in s:
        if c == '<':
            tag = True
        elif c == '>':
            tag = False
        elif not tag:
            out = out + c
    return out
'''
HTML_FAIL = '''def remove_html_markup(s):
    tag = False
    quote = False
    out = ""
    for c in s:
        if c == '<' and not quote:
            tag = True
        elif c == '>' and not quote:
            tag = False
        elif c == '"' or c == "'" and tag:
            quote = not quote
        elif not tag:
            out = out + c
    return out
'''

# 2. Two edits that fail only together: a new helper (harmless alone) and its first caller.
TOGETHER_PASS = f'''def total(items):
    return sum(items)
{PAD}
def report(items):
    return "total=" + str(total(items))
{PAD}
def check():
    assert report([]) == "total=0"
'''
TOGETHER_FAIL = f'''def total(items):
    return sum(items)
{PAD}
def average(items):
    return sum(items) / len(items)
{PAD}
def report(items):
    return "total=" + str(total(items)) + " avg=" + str(average(items))
{PAD}
def check():
    assert report([]).startswith("total=0")
'''

# 3. An "AI edit" with four independent changes; only the third one breaks the check.
SPREAD_PASS = f'''def greet(name):
    return "Hello, " + name
{PAD}
def shout(text):
    return text.upper()
{PAD}
def first(items):
    return items[0] if items else None
{PAD}
def size(items):
    return len(items)
{PAD}
def check():
    assert greet("a") .startswith("Hello")
    assert shout("x") == "X"
    assert first([]) is None
    assert size([1]) == 1
'''
SPREAD_FAIL = f'''def greet(name):
    return "Hello, " + name.strip()
{PAD}
def shout(text):
    return text.upper() + "!"
{PAD}
def first(items):
    return items[0]
{PAD}
def size(items):
    return len(list(items))
{PAD}
def check():
    assert greet("a") .startswith("Hello")
    assert shout("x").startswith("X")
    assert first([]) is None
    assert size([1]) == 1
'''

CASES = [
    {"name": "book-remove-html-markup", "pass": HTML_PASS, "fail": HTML_FAIL,
     "check": "assert remove_html_markup('\"foo\"') == '\"foo\"'"},
    {"name": "fail-only-together", "pass": TOGETHER_PASS, "fail": TOGETHER_FAIL, "check": "check()"},
    {"name": "one-of-four", "pass": SPREAD_PASS, "fail": SPREAD_FAIL, "check": "check()"},
]


def main(out_path):
    vectors = []
    for case in CASES:
        def run(source):
            namespace = {}  # fresh for every test, so no definition survives from an earlier one
            exec(source, namespace)
            exec(case["check"], namespace)

        cd = ChangeDebugger(case["pass"], case["fail"])
        patches = cd.patches()
        index = {id(p): i for i, p in enumerate(patches)}
        outcomes = {}

        # DeltaDebugger's verdicts: the exception type of the full failing run is FAIL, any other
        # exception is UNRESOLVED, no exception is PASS.
        try:
            run(case["fail"])
            raise SystemExit(f"{case['name']}: the failing source passes")
        except Exception as error:  # noqa: BLE001
            failure = type(error)

        def make_test(cd, outcomes, index):
            def test_patches(patches):
                key = ",".join(str(i) for i in sorted(index[id(p)] for p in patches))
                try:
                    run(patch(cd.pass_source(), list(patches)))
                except Exception as error:  # noqa: BLE001
                    outcomes[key] = "FAIL" if type(error) is failure else "UNRESOLVED"
                    raise
                outcomes[key] = "PASS"

            return test_patches

        test_patches = make_test(cd, outcomes, index)

        with D.DeltaDebugger() as dd:
            test_patches(patches)
        args = dd.min_arg_diff()  # what ChangeDebugger.min_patches() returns
        outcomes.clear()
        # The same search through dd itself, so `tests` counts dd's calls only (min_arg_diff's
        # process_args adds its own checks around it).
        dd.tests = 0
        c_pass, c_fail, _ = dd.dd("patches", {"patches": patches}, mode="+-")
        to_indices = lambda ps: sorted(index[id(p)] for p in ps)
        assert to_indices(c_pass) == to_indices(args[0]["patches"])
        assert to_indices(c_fail) == to_indices(args[1]["patches"])
        vectors.append({
            "name": case["name"],
            "patches": [patch_string(p) for p in patches],
            "outcomes": dict(sorted(outcomes.items())),
            "pass": to_indices(args[0]["patches"]),
            "fail": to_indices(args[1]["patches"]),
            "diff": to_indices(args[2]["patches"]),
            "failure": failure.__name__,
            "tests": dd.tests,
        })
    with open(out_path, "w", encoding="utf-8", newline="\n") as out:
        json.dump({"source": "debuggingbook 1.3.2, ChangeDebugger patches + DeltaDebugger.min_arg_diff (dd, mode '+-'), split over sorted indices", "vectors": vectors}, out, indent=2)
        out.write("\n")


if __name__ == "__main__":
    main(sys.argv[1])
