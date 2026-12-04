import {
  type CaseHandle,
  type CrashSite,
  CrashSiteSchema,
  type Finding,
  type LineHits,
  LineHitsSchema,
  PinpointError,
  type RankedLine,
  type RunRecord,
  readRunSteps,
  readRuns,
  TraceSchema,
} from '@pinpoint/core';
import type { Target } from '@pinpoint/replay';
import { fetchCrashSites } from './crash';
import { innermostSpan } from './functions';
import { coverageDiff, nearestPassingRun, type SourceLine } from './nearest';
import { valuePredicates } from './predicates';
import { rankLines } from './rank';
import { type SourceFile, sourceFiles } from './source-files';
import { buildSpectrum, compareText } from './spectrum';

export type LocalizeOptions = {
  /** Where the spectrum's project-relative files are read from (default: the working directory). */
  root?: string;
  /** Guard findings, used as a tie-break. */
  findings?: readonly Finding[];
  /**
   * The app in test mode: its recorder gives the failure's crash sites (lines), written to
   * crash.json. Without it, an existing crash.json is used.
   */
  target?: Target;
};

/**
 * Ranks a shrunk case's lines: reads runs/*.json and their coverage, writes spectrum.json,
 * crash.json (the failure's in-app lines), predicates.json (input values that go with failing) and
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
  const trace = await handle.read('trace.json', TraceSchema);
  const signature = (await handle.meta()).signature ?? trace.failure;
  const crash =
    opts.target !== undefined && signature !== undefined
      ? await fetchCrashSites(opts.target, signature.hash)
      : await storedCrash(handle);
  const predicates = valuePredicates(trace, runs, await readRunSteps(handle));
  const ranked = rankLines(rows, {
    frames: signature?.frames ?? [],
    ...(opts.findings === undefined ? {} : { findings: opts.findings }),
    functionOf: (file, line) => innermostSpan(files.get(file)?.spans ?? [], line)?.name,
    diff: nearestDiff(runs, hits),
    crash,
  });

  await handle.write('spectrum.json', rows);
  await handle.write('crash.json', crash);
  await handle.write('predicates.json', predicates);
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

/** crash.json from an earlier localize, or [] when there is none. */
async function storedCrash(handle: CaseHandle): Promise<CrashSite[]> {
  try {
    return await handle.read('crash.json', CrashSiteSchema.array());
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return [];
    throw error;
  }
}
