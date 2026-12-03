import {
  type CaseHandle,
  type Finding,
  type LineHits,
  LineHitsSchema,
  PinpointError,
  type RankedLine,
  type RunRecord,
  readRuns,
  TraceSchema,
} from '@pinpoint/core';
import { innermostSpan } from './functions';
import { coverageDiff, nearestPassingRun, type SourceLine } from './nearest';
import { rankLines } from './rank';
import { type SourceFile, sourceFiles } from './source-files';
import { buildSpectrum, compareText } from './spectrum';

export type LocalizeOptions = {
  /** Where the spectrum's project-relative files are read from (default: the working directory). */
  root?: string;
  /** Guard findings, used as a tie-break. */
  findings?: readonly Finding[];
};

/**
 * Ranks a shrunk case's lines: reads runs/*.json and their coverage, writes spectrum.json and
 * ranked.json, and sets the status to `localized`. The case must have been shrunk with a coverage
 * probe. Lines only the smallest failing run ran, compared with its nearest passing run, get an
 * extra reason.
 */
export async function localizeCase(
  handle: CaseHandle,
  opts: LocalizeOptions = {},
): Promise<RankedLine[]> {
  const root = opts.root ?? process.cwd();
  const runs = await readRuns(handle);
  if (runs.length === 0) {
    throw new PinpointError('E_NO_RUNS', `case ${handle.id} has no runs; shrink it first`);
  }
  const hits = new Map<string, LineHits>();
  for (const run of runs) {
    if (run.coverageFile !== undefined) {
      hits.set(run.id, await handle.read(run.coverageFile, LineHitsSchema));
    }
  }
  if (hits.size === 0) {
    throw new PinpointError(
      'E_NO_COVERAGE',
      `case ${handle.id} has no run coverage; shrink it with a coverage probe (app in test mode)`,
    );
  }

  const rows = buildSpectrum(runs, hits);
  const read = sourceFiles(root);
  const files = new Map<string, SourceFile>();
  for (const file of new Set(rows.map((row) => row.file))) files.set(file, await read(file));
  const signature =
    (await handle.meta()).signature ?? (await handle.read('trace.json', TraceSchema)).failure;
  const ranked = rankLines(rows, {
    frames: signature?.frames ?? [],
    ...(opts.findings === undefined ? {} : { findings: opts.findings }),
    functionOf: (file, line) => innermostSpan(files.get(file)?.spans ?? [], line)?.name,
    diff: nearestDiff(runs, hits),
  });

  await handle.write('spectrum.json', rows);
  await handle.write('ranked.json', ranked);
  await handle.setStatus('localized');
  return ranked;
}

/**
 * The smallest failing run with coverage (fewest steps, then lowest id) against its nearest
 * passing run: the lines only the failure ran. Empty when either is missing.
 */
function nearestDiff(
  runs: readonly RunRecord[],
  hits: ReadonlyMap<string, LineHits>,
): SourceLine[] {
  const failing = runs
    .filter((run) => run.verdict === 'FAIL' && hits.has(run.id))
    .sort((a, b) => a.stepIds.length - b.stepIds.length || compareText(a.id, b.id))[0];
  if (failing === undefined) return [];
  const passing = nearestPassingRun(runs, hits, failing.id);
  if (passing === undefined) return [];
  return coverageDiff(hits.get(failing.id) ?? {}, hits.get(passing) ?? {});
}
