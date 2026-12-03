// Nearest-neighbor fault localization: compare the failing run with the most similar passing run.
// Paper: M. Renieris and S. P. Reiss, "Fault Localization With Nearest Neighbor Queries", ASE 2003.
// Reimplemented (registry entry nearest-neighbor): a set difference over two coverage maps.
import type { LineHits, RunRecord } from '@pinpoint/core';
import { compareText } from './spectrum';

export type SourceLine = { file: string; line: number };

/** Lines hit in `failing` and not in `passing`, sorted by file, then line. */
export function coverageDiff(failing: LineHits, passing: LineHits): SourceLine[] {
  const passed = executed(passing);
  return [...executed(failing)]
    .filter((key) => !passed.has(key))
    .map(parseKey)
    .sort((a, b) => compareText(a.file, b.file) || a.line - b.line);
}

/**
 * The PASS run with coverage whose executed lines differ least from the failing run's (the size
 * of the symmetric difference); ties go to the lowest run id. Undefined when there is none.
 */
export function nearestPassingRun(
  runs: readonly RunRecord[],
  hits: ReadonlyMap<string, LineHits>,
  failingRunId: string,
): string | undefined {
  const failingHits = hits.get(failingRunId);
  if (failingHits === undefined) return undefined;
  const failing = executed(failingHits);
  let best: { id: string; distance: number } | undefined;
  const candidates = runs
    .filter((run) => run.verdict === 'PASS' && hits.has(run.id))
    .sort((a, b) => compareText(a.id, b.id));
  for (const run of candidates) {
    const passing = executed(hits.get(run.id) ?? {});
    let distance = 0;
    for (const key of failing) if (!passing.has(key)) distance += 1;
    for (const key of passing) if (!failing.has(key)) distance += 1;
    if (best === undefined || distance < best.distance) best = { id: run.id, distance };
  }
  return best?.id;
}

/** `line:file` keys of the lines hit at least once (the line is a number, so keys are unambiguous). */
function executed(hits: LineHits): Set<string> {
  const keys = new Set<string>();
  for (const [file, lines] of Object.entries(hits)) {
    for (const [line, count] of Object.entries(lines)) if (count > 0) keys.add(`${line}:${file}`);
  }
  return keys;
}

function parseKey(key: string): SourceLine {
  const colon = key.indexOf(':');
  return { file: key.slice(colon + 1), line: Number(key.slice(0, colon)) };
}
