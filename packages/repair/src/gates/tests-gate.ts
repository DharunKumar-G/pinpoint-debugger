// Gate 5: the project's existing tests (pinpoint.config.json `tests`) pass on the patched code.
import type { GateResult } from '@pinpoint/core';
import { firstLines } from './detail';
import type { ExecResult } from './exec';

const TESTS_TIMEOUT_MS = 600_000;
/** Vitest's failure lines: " FAIL  |project| file > suite > test" and " × suite > test 12ms". */
const FAILED = /^\s*(?:FAIL|×)\s+(?:\|[^|]+\|\s+)?(.+?)(?:\s+\d+ms)?\s*$/;

export async function testsGate(
  command: readonly string[] | undefined,
  cwd: string,
  exec: (args: readonly string[], cwd: string, timeoutMs: number) => Promise<ExecResult>,
  stable: (text: string) => string,
): Promise<GateResult> {
  const name = 'existing tests pass';
  if (command === undefined) {
    return { gate: 5, name, pass: true, detail: 'no tests command in pinpoint.config.json' };
  }
  const result = await exec(command, cwd, TESTS_TIMEOUT_MS);
  if (result.code === 0) return { gate: 5, name, pass: true };
  const output = stable(result.output);
  const failed = [
    ...new Set(
      output
        .split('\n')
        .map((line) => FAILED.exec(line)?.[1])
        .filter((line): line is string => line !== undefined),
    ),
  ];
  return {
    gate: 5,
    name,
    pass: false,
    detail: failed.length > 0 ? firstLines(failed, 10) : output.trim().slice(-1_000),
  };
}
