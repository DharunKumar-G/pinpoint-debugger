import {
  type CaseHandle,
  type Isolation,
  MinimalRecipeSchema,
  PinpointError,
  type RunRecord,
  readRuns,
  TraceSchema,
} from '@pinpoint/core';
import type { Target } from '@pinpoint/replay';
import { isolate } from './isolate';
import { caseTester, type ShrinkOptions, shrinkMode } from './shrink-case';

/**
 * Isolates what turns a passing run of a shrunk case into its failure: dd between a PASS run
 * whose steps are all in the minimal recipe (see startingPassingRun; no steps when there is none)
 * and the recipe itself. Writes isolation.json; `diff` holds the failure-inducing steps.
 */
export async function isolateCase(
  handle: CaseHandle,
  target: Target,
  opts: ShrinkOptions = {},
): Promise<Isolation> {
  const trace = await handle.read('trace.json', TraceSchema);
  const recipe = await handle.read('minimal.json', MinimalRecipeSchema).catch((error: unknown) => {
    throw new PinpointError(
      'E_NOT_SHRUNK',
      `case ${handle.id} has no minimal.json; shrink it first`,
      {
        cause: error,
      },
    );
  });
  const failing = recipe.stepIds;
  const passing = startingPassingRun(await readRuns(handle), failing);
  const tester = caseTester(trace, target, { ...opts, mode: shrinkMode(trace, opts) });
  const { pass, fail } = await isolate(passing, failing, (subset) => tester.test(subset));
  const passed = new Set(pass);
  const isolation: Isolation = { pass, fail, diff: fail.filter((id) => !passed.has(id)) };
  await handle.write('isolation.json', isolation);
  return isolation;
}

/**
 * The largest PASS run strictly inside the recipe that still has the recipe's last step (the request or
 * action that fails), so the difference is a cause and not the failing step itself; if no run has
 * it, the largest PASS run inside the recipe. Ties go to the run that matches the recipe longest
 * from the start (the difference is then the step nearest the failure), then to the earliest run.
 */
function startingPassingRun(runs: readonly RunRecord[], failing: readonly string[]): string[] {
  const inRecipe = new Set(failing);
  const last = failing.at(-1);
  // A strict subset: a PASS run with every recipe step can only come from value shrinking, which
  // replayed edited values, so its steps as recorded would not pass.
  const inside = runs.filter(
    (run) =>
      run.verdict === 'PASS' &&
      run.stepIds.length < failing.length &&
      run.stepIds.every((id) => inRecipe.has(id)),
  );
  const withLast = inside.filter((run) => last !== undefined && run.stepIds.includes(last));
  let best: { ids: string[]; prefix: number } | undefined;
  for (const run of withLast.length > 0 ? withLast : inside) {
    const prefix = commonPrefix(run.stepIds, failing);
    const longer = best === undefined || run.stepIds.length > best.ids.length;
    const tieWins =
      best !== undefined && run.stepIds.length === best.ids.length && prefix > best.prefix;
    if (longer || tieWins) best = { ids: run.stepIds, prefix };
  }
  return best?.ids ?? [];
}

function commonPrefix(a: readonly string[], b: readonly string[]): number {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n += 1;
  return n;
}
