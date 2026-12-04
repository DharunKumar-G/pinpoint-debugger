import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import {
  type CaseHandle,
  type Clock,
  type MinimalRecipe,
  PinpointError,
  type RunRecord,
  systemClock,
  type Trace,
  TraceSchema,
  type Verdict,
} from '@pinpoint/core';
import { type CoverageProbe, makeTester, type Target, type Tester } from '@pinpoint/replay';
import { ddmin } from './ddmin';
import { violatesDeps } from './dependency';
import { hdd, pageGroups } from './page-groups';
import { shrinkValues } from './shrink-values';

export type ShrinkOptions = {
  repeats?: number;
  timeoutMs?: number;
  /** Stop after this many ms (by `clock`) and return the smallest failing subset seen so far. */
  budgetMs?: number;
  clock?: Clock;
  /** Which steps to shrink: 'ui' (default when the trace has UI steps, needs a UI target) or 'http'. */
  mode?: 'http' | 'ui';
  /** Takes every replayed run's line coverage into runs/<runId>.coverage.json. */
  coverage?: CoverageProbe;
  /** Shrink the values in the minimal recipe's steps after ddmin (default true). */
  values?: boolean;
  /**
   * UI mode only: ddmin over whole page visits first, then over the steps left (hierarchical delta
   * debugging; default true). Dropping a page's `goto` alone would leave its steps unresolvable.
   */
  groups?: boolean;
};

export type ShrinkResult = {
  recipe: MinimalRecipe;
  runs: RunRecord[];
  requested: number;
  replays: number;
};

class BudgetSpent extends Error {}

/**
 * Shrinks a case to a minimal recipe: reproduces the full trace, runs ddmin over its steps of one
 * kind (UI steps in 'ui' mode, page visit first, then step by step; HTTP steps in 'http' mode), then shrinks the values in the steps
 * that are left (unless `values` is false). In HTTP mode, subsets that drop a step another step
 * depends on are skipped without a replay. Writes minimal.json and runs/<runId>.json into the
 * case folder.
 */
export async function shrinkCase(
  handle: CaseHandle,
  target: Target,
  opts: ShrinkOptions = {},
): Promise<ShrinkResult> {
  const clock = opts.clock ?? systemClock;
  const started = clock.now();
  const trace = await handle.read('trace.json', TraceSchema);
  const mode = shrinkMode(trace, opts);
  const all = trace.steps.filter((step) => step.kind === mode).map((step) => step.id);
  if (all.length === 0) {
    throw new PinpointError('E_NOTHING_TO_SHRINK', `case ${handle.id} has no ${mode} steps`);
  }
  const tester = caseTester(trace, target, { ...opts, clock, mode });

  try {
    const verdict = await tester.test(all);
    if (verdict !== 'FAIL') {
      const reason = tester.runs.at(-1)?.reason;
      throw new PinpointError(
        'E_NOT_REPRODUCED',
        `case ${handle.id} did not fail on replay: ${verdict}${reason ? ` (${reason})` : ''}`,
      );
    }
    await handle.setStatus('reproduced');

    let smallest: readonly string[] = all;
    let partial = false;
    try {
      const test = async (subset: readonly string[]): Promise<Verdict> => {
        if (subset.length === all.length) return 'FAIL'; // the full trace was just reproduced
        if (opts.budgetMs !== undefined && clock.now() - started > opts.budgetMs) {
          throw new BudgetSpent();
        }
        const subsetVerdict = await tester.test(subset);
        if (subsetVerdict === 'FAIL' && subset.length < smallest.length) smallest = subset;
        return subsetVerdict;
      };
      const { result } =
        mode === 'ui' && (opts.groups ?? true)
          ? await hdd(uiPageGroups(trace), test)
          : await ddmin(all, test);
      smallest = result;
    } catch (error) {
      if (!(error instanceof BudgetSpent)) throw error;
      partial = true;
    }

    const keep = new Set(smallest);
    let steps = trace.steps.filter((step) => keep.has(step.id));
    if ((opts.values ?? true) && !partial) {
      // Out of budget, a candidate counts as not failing without a replay, and the recipe keeps
      // the values shrunk so far.
      const shrunk = await shrinkValues(steps, async (candidate) => {
        if (opts.budgetMs !== undefined && clock.now() - started > opts.budgetMs) {
          partial = true;
          return 'UNRESOLVED';
        }
        return tester.testSteps(candidate);
      });
      steps = shrunk.steps;
    }
    const recipe: MinimalRecipe = {
      stepIds: steps.map((step) => step.id),
      steps,
      from: trace.steps.length,
      ...(partial ? { partial: true } : {}),
    };
    await handle.write('minimal.json', recipe);
    await handle.setStatus('shrunk');
    return {
      recipe,
      runs: runRecords(tester),
      requested: tester.requested,
      replays: tester.replays,
    };
  } finally {
    await saveRuns(handle, tester);
  }
}

/** The trace's UI step ids, grouped by page visit (HTTP steps left out). */
function uiPageGroups(trace: Trace): string[][] {
  const ui = new Set(trace.steps.filter((step) => step.kind === 'ui').map((step) => step.id));
  return pageGroups(trace.steps)
    .map((group) => group.filter((id) => ui.has(id)))
    .filter((group) => group.length > 0);
}

/** 'ui' when the trace has UI steps (unless the options say otherwise), else 'http'. */
export function shrinkMode(trace: Trace, opts: ShrinkOptions): 'http' | 'ui' {
  return opts.mode ?? (trace.steps.some((step) => step.kind === 'ui') ? 'ui' : 'http');
}

/** The tester shrinking uses: in HTTP mode it skips subsets that drop a step another one uses. */
export function caseTester(
  trace: Trace,
  target: Target,
  opts: ShrinkOptions & { mode: 'http' | 'ui' },
): Tester {
  return makeTester(trace, target, {
    repeats: opts.repeats,
    timeoutMs: opts.timeoutMs,
    clock: opts.clock ?? systemClock,
    mode: opts.mode,
    ...(opts.coverage === undefined ? {} : { coverage: opts.coverage }),
    ...(opts.mode === 'http'
      ? { skip: (ids: readonly string[]) => violatesDeps(ids, trace.deps) }
      : {}),
  });
}

/** The tester's runs, each pointing at its coverage file when it has one. */
function runRecords(tester: Tester): RunRecord[] {
  return tester.runs.map((run) =>
    tester.coverage.has(run.id) ? { ...run, coverageFile: coverageFile(run.id) } : run,
  );
}

function coverageFile(runId: string): string {
  return `runs/${runId}.coverage.json`;
}

/**
 * Replaces runs/ with this shrink's run records, their coverage and (for value-shrinking runs) the
 * steps they replayed, so no stale records from an
 * earlier shrink remain.
 */
async function saveRuns(handle: CaseHandle, tester: Tester): Promise<void> {
  await rm(join(handle.dir, 'runs'), { recursive: true, force: true });
  await Promise.all(
    runRecords(tester).map(async (run) => {
      const hits = tester.coverage.get(run.id);
      if (hits !== undefined) await handle.write(coverageFile(run.id), hits);
      const steps = tester.replayed.get(run.id);
      if (steps !== undefined) await handle.write(`runs/${run.id}.steps.json`, steps);
      await handle.write(`runs/${run.id}.json`, run);
    }),
  );
}
