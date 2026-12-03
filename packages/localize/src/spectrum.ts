import type { LineHits, RunRecord, SpectrumRow } from '@pinpoint/core';
import { ochiai, tarantula } from './sbfl';

/**
 * The program spectrum of a case: for every line that some counted run executed, how many failing
 * and passing runs did and did not execute it, with both scores (rounded to 6 decimals). Only runs
 * with a PASS or FAIL verdict and coverage count; a line counts for a run when its hits are above 0.
 * Rows are sorted by file, then line.
 */
export function buildSpectrum(
  runs: readonly RunRecord[],
  hits: ReadonlyMap<string, LineHits>,
): SpectrumRow[] {
  const counted = runs.filter(
    (run) => (run.verdict === 'PASS' || run.verdict === 'FAIL') && hits.has(run.id),
  );
  const F = counted.filter((run) => run.verdict === 'FAIL').length;
  const P = counted.length - F;
  const counts = new Map<string, { file: string; line: number; ef: number; ep: number }>();
  for (const run of counted) {
    for (const [file, lines] of Object.entries(hits.get(run.id) ?? {})) {
      for (const [line, count] of Object.entries(lines)) {
        if (count <= 0) continue;
        const key = `${line}:${file}`; // the line is a number, so the key is unambiguous
        const entry = counts.get(key) ?? { file, line: Number(line), ef: 0, ep: 0 };
        if (run.verdict === 'FAIL') entry.ef += 1;
        else entry.ep += 1;
        counts.set(key, entry);
      }
    }
  }
  return [...counts.values()]
    .sort((a, b) => compareText(a.file, b.file) || a.line - b.line)
    .map(({ file, line, ef, ep }) => ({
      file,
      line,
      ef,
      ep,
      nf: F - ef,
      np: P - ep,
      ochiai: round6(ochiai(ef, ep, F)),
      tarantula: round6(tarantula(ef, ep, F, P)),
    }));
}

function round6(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

/** Plain code-unit order, the same on every machine (localeCompare is not). */
export function compareText(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}
