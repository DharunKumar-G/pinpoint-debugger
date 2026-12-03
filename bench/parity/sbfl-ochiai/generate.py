"""Generate SBFL parity vectors from The Debugging Book's OchiaiDebugger and TarantulaDebugger.

Usage (Python >= 3.10, in a virtual environment):
    pip install debuggingbook==1.3.2    # on Windows: see bench/parity/sbfl-ochiai/README.md
    python bench/parity/sbfl-ochiai/generate.py bench/parity/sbfl-ochiai/vectors.json

The committed vectors.json was produced by this script with debuggingbook 1.3.2 on 2026-12-03.
It runs the chapter's middle() example over its passing and failing inputs and records, for every
line of middle() that ran, how many failing (ef) and passing (ep) runs executed it, and both
suspiciousness values. packages/localize must reproduce every score to 6 decimals.
Source: https://github.com/uds-se/debuggingbook (MIT). Regenerate only when the inputs change.
"""
import inspect
import json
import sys
import warnings

warnings.filterwarnings("ignore")
from debuggingbook.StatisticalDebugger import (  # noqa: E402
    MIDDLE_FAILING_TESTCASES,
    MIDDLE_PASSING_TESTCASES,
    OchiaiDebugger,
    TarantulaDebugger,
    middle,
)


def collect(debugger):
    for args in MIDDLE_PASSING_TESTCASES:
        with debugger.collect_pass():
            middle(*args)
    for args in MIDDLE_FAILING_TESTCASES:
        with debugger.collect_fail():
            middle(*args)
    return debugger


def main(out_path):
    ochiai = collect(OchiaiDebugger())
    tarantula = collect(TarantulaDebugger())
    source, first = inspect.getsourcelines(middle)
    F = len(ochiai.collectors[ochiai.FAIL])
    P = len(ochiai.collectors[ochiai.PASS])
    lines = []
    for event in sorted(ochiai.all_events(), key=lambda e: e[1]):
        name, absolute = event
        if name != "middle":
            continue
        line = absolute - first + 1  # 1 is the `def middle` line
        lines.append({
            "line": line,
            "text": source[line - 1].rstrip(),
            "ef": len(ochiai.collectors_with_event(event, ochiai.FAIL)),
            "ep": len(ochiai.collectors_with_event(event, ochiai.PASS)),
            "ochiai": round(ochiai.suspiciousness(event), 6),
            "tarantula": round(tarantula.suspiciousness(event), 6),
        })
    vectors = {
        "source": "debuggingbook 1.3.2, StatisticalDebugger: middle() over MIDDLE_PASSING_TESTCASES and MIDDLE_FAILING_TESTCASES",
        "F": F,
        "P": P,
        "lines": lines,
    }
    with open(out_path, "w", encoding="utf-8", newline="\n") as out:
        json.dump(vectors, out, indent=2)
        out.write("\n")


if __name__ == "__main__":
    main(sys.argv[1])
