import type { CrashSite, Finding, RankedLine, SpectrumRow } from '@pinpoint/core';
import { compareText } from './spectrum';

export type RankOptions = {
  /** The failure's in-app stack frames as `file:function`, innermost first. */
  frames?: readonly string[];
  /** Guard findings; a finding on a line breaks a score tie in its favour. */
  findings?: readonly Finding[];
  /** The named function a line belongs to (undefined outside any). */
  functionOf?: (file: string, line: number) => string | undefined;
  /** Lines the failing run hit and its nearest passing run did not; adds a reason, not a key. */
  diff?: readonly { file: string; line: number }[];
  /** The failure's in-app frames with their lines, innermost first (crash.json). */
  crash?: readonly CrashSite[];
};

const ANONYMOUS = '<anonymous>';
const OFF_STACK = Number.MAX_SAFE_INTEGER;
export const DIFF_REASON = 'only in the failing run, not in its nearest passing run';

/**
 * Ranks spectrum rows, most suspicious first, by: (1) lines in a function on the crash stack, the
 * innermost frame first; (2) within it, the line the frame was executing (the crash line);
 * (3) Ochiai, highest first; (4) a guard finding on the line; (5) file, then line. The stack comes first because error handlers run only in failing runs, so Ochiai
 * alone puts them above the function that crashed. `score` is the Ochiai value; `reasons` explain
 * each key that applies.
 */
export function rankLines(rows: readonly SpectrumRow[], opts: RankOptions = {}): RankedLine[] {
  const frames = opts.frames ?? [];
  const guards = guardsByLine(opts.findings ?? []);
  const diff = new Set((opts.diff ?? []).map((entry) => `${entry.line}:${entry.file}`));
  const crash = (opts.crash ?? []).map((site) => `${site.line}:${site.file}`);
  const ranked = rows.map((row) => {
    const fn = opts.functionOf?.(row.file, row.line);
    const frame = frames.indexOf(`${row.file}:${fn ?? ANONYMOUS}`);
    const lineGuards = guards.get(`${row.line}:${row.file}`) ?? [];
    const crashFrame = crash.indexOf(`${row.line}:${row.file}`);
    const reasons = [
      ...(frame === -1 ? [] : [`on the crash stack (frame ${frame + 1}: ${fn ?? ANONYMOUS})`]),
      ...(crashFrame === -1 ? [] : [`crash line (frame ${crashFrame + 1})`]),
      `ochiai ${row.ochiai.toFixed(3)} (failing ${row.ef}/${row.ef + row.nf}, passing ${row.ep}/${row.ep + row.np})`,
      ...lineGuards.map((guard) => `guard finding: ${guard}`),
      ...(diff.has(`${row.line}:${row.file}`) ? [DIFF_REASON] : []),
    ];
    const line: RankedLine = {
      file: row.file,
      line: row.line,
      ...(fn === undefined ? {} : { fn }),
      score: row.ochiai,
      reasons,
    };
    return {
      line,
      frame: frame === -1 ? OFF_STACK : frame,
      crash: crashFrame === -1 ? OFF_STACK : crashFrame,
      guarded: lineGuards.length > 0,
    };
  });
  ranked.sort(
    (a, b) =>
      a.frame - b.frame ||
      a.crash - b.crash ||
      b.line.score - a.line.score ||
      Number(b.guarded) - Number(a.guarded) ||
      compareText(a.line.file, b.line.file) ||
      a.line.line - b.line.line,
  );
  return ranked.map((entry) => entry.line);
}

/** `line:file` -> the distinct guards with a finding there, sorted. */
function guardsByLine(findings: readonly Finding[]): Map<string, string[]> {
  const byLine = new Map<string, Set<string>>();
  for (const finding of findings) {
    const key = `${finding.line}:${finding.file}`;
    byLine.set(key, (byLine.get(key) ?? new Set()).add(finding.guard));
  }
  return new Map([...byLine].map(([key, set]) => [key, [...set].sort(compareText)]));
}
