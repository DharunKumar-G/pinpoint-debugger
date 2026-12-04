import { type CaseStore, type RankedLine, TraceSchema } from '@pinpoint/core';
import { coverageProbe, localizeCase } from '@pinpoint/localize';
import { httpTarget, uiTarget } from '@pinpoint/replay';
import { shrinkCase } from '@pinpoint/shrink';
import type { CliIO } from '../main';

export type LocalizeRun = {
  baseUrl: string;
  mode?: 'http' | 'ui' | undefined;
  /** Where the case's source paths are read from (default: the working directory). */
  root?: string | undefined;
};

const TOP = 5;

/**
 * Shrinks a case against a running app with per-run coverage, then ranks its lines. The app must
 * run in test mode with the Pinpoint recorder (coverage comes from its test-mode routes).
 */
export async function localizeStored(
  store: CaseStore,
  id: string,
  cwd: string,
  run: LocalizeRun,
): Promise<RankedLine[]> {
  const handle = await store.get(id);
  const trace = await handle.read('trace.json', TraceSchema);
  const mode = run.mode ?? (trace.steps.some((step) => step.kind === 'ui') ? 'ui' : 'http');
  const http = httpTarget(run.baseUrl);
  const coverage = coverageProbe(http);
  if (mode === 'ui') {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch();
    try {
      await shrinkCase(handle, uiTarget(run.baseUrl, browser), { mode, coverage });
    } finally {
      await browser.close();
    }
  } else {
    await shrinkCase(handle, http, { mode, coverage });
  }
  return localizeCase(handle, { root: run.root ?? cwd, target: http });
}

/** `pinpoint localize`: the top 5 suspects as RANK, SCORE, LINE, FUNCTION and the first reason. */
export async function localizeCommand(
  store: CaseStore,
  id: string,
  io: CliIO,
  run: LocalizeRun,
): Promise<number> {
  const ranked = await localizeStored(store, id, io.cwd, run);
  const rows = ranked
    .slice(0, TOP)
    .map((line, index) =>
      [
        String(index + 1),
        line.score.toFixed(3),
        `${line.file}:${line.line}`,
        line.fn ?? '',
        line.reasons[0] ?? '',
      ].join('\t'),
    );
  io.stdout.write(`${['RANK\tSCORE\tLINE\tFUNCTION\tWHY', ...rows].join('\n')}\n`);
  return 0;
}
