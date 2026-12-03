import { type CaseStore, TraceSchema } from '@pinpoint/core';
import { httpTarget, uiTarget } from '@pinpoint/replay';
import { type ShrinkOptions, type ShrinkResult, shrinkCase } from '@pinpoint/shrink';
import type { CliIO } from '../main';

/**
 * Shrinks a case against a running app: `shrunk <id>: <k> steps (from <n>) in <replays> replays`.
 * UI mode (the default for a case with UI steps) drives a headless Chromium through Playwright.
 */
export async function shrinkCommand(
  store: CaseStore,
  id: string,
  io: CliIO,
  opts: {
    baseUrl: string;
    mode?: 'http' | 'ui' | undefined;
    repeats?: number | undefined;
    budgetMs?: number | undefined;
  },
): Promise<number> {
  const handle = await store.get(id);
  const trace = await handle.read('trace.json', TraceSchema);
  const mode = opts.mode ?? (trace.steps.some((step) => step.kind === 'ui') ? 'ui' : 'http');
  const shrinkOptions: ShrinkOptions = { mode, repeats: opts.repeats, budgetMs: opts.budgetMs };

  let result: ShrinkResult;
  if (mode === 'ui') {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch();
    try {
      result = await shrinkCase(handle, uiTarget(opts.baseUrl, browser), shrinkOptions);
    } finally {
      await browser.close();
    }
  } else {
    result = await shrinkCase(handle, httpTarget(opts.baseUrl), shrinkOptions);
  }

  const { recipe, replays } = result;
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
