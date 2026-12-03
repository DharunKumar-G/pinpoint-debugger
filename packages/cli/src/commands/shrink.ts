import type { CaseStore } from '@pinpoint/core';
import { httpTarget } from '@pinpoint/replay';
import { shrinkCase } from '@pinpoint/shrink';
import type { CliIO } from '../main';

/** Shrinks a case against a running app: `shrunk <id>: <k> steps (from <n>) in <replays> replays`. */
export async function shrinkCommand(
  store: CaseStore,
  id: string,
  io: CliIO,
  opts: { baseUrl: string; repeats?: number | undefined; budgetMs?: number | undefined },
): Promise<number> {
  const handle = await store.get(id);
  const { recipe, replays } = await shrinkCase(handle, httpTarget(opts.baseUrl), {
    repeats: opts.repeats,
    budgetMs: opts.budgetMs,
  });
  io.stdout.write(
    `shrunk ${id}: ${recipe.steps.length} steps (from ${recipe.from}) in ${replays} replays\n`,
  );
  if (recipe.partial) {
    io.stdout.write(
      'partial: the time budget ran out; this is the smallest failing subset found\n',
    );
  }
  return 0;
}
