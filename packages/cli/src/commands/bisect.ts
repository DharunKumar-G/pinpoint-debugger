import type { BisectResult, CaseHandle, CaseStore, ProjectConfig } from '@pinpoint/core';
import { type BisectOptions, bisectCase, loadProjectConfig } from '@pinpoint/repair/workspace';
import type { CliIO } from '../main';

export type BisectRun = { good: string; bad?: string | undefined };
/** Injection points for tests. */
export type BisectDeps = {
  config?: ProjectConfig;
  bisect?: (handle: CaseHandle, opts: BisectOptions) => Promise<BisectResult>;
};

/**
 * `pinpoint bisect`: finds the commit between --good and --bad (default HEAD) that breaks the
 * case's minimal recipe, then the hunks inside it that do. Each version runs in a throwaway
 * worktree, started from pinpoint.config.json. Writes bisect.json.
 */
export async function bisectCommand(
  store: CaseStore,
  id: string,
  io: CliIO,
  run: BisectRun,
  deps: BisectDeps = {},
): Promise<number> {
  const handle = await store.get(id);
  const config = deps.config ?? (await loadProjectConfig(io.cwd));
  const result = await (deps.bisect ?? bisectCase)(handle, {
    root: io.cwd,
    good: run.good,
    ...(run.bad === undefined ? {} : { bad: run.bad }),
    config,
  });
  io.stdout.write(
    [
      `first bad commit: ${result.firstBad.slice(0, 12)}`,
      `commits tested: ${result.commitsTested.length}, hunk replays: ${result.tests}`,
      `culprit hunks (${result.hunks.length} of ${result.failing.length} in the smallest failing set):`,
      ...result.hunks.map((hunk) => `  ${hunk.file} ${hunk.header}`),
      '',
      result.diff,
    ].join('\n'),
  );
  return 0;
}
