// E1: how far shrinking takes each zoo crash, and at what cost in replays.
import { performance } from 'node:perf_hooks';
import { shrinkCase } from '@pinpoint/shrink';
import { bugName, committedTrace, removeDir, scratchCase, withApp } from '../apps';
import { barChart } from '../chart';
import type { ZooBug } from '../zoo';

export type E1Row = {
  stepsBefore: number;
  stepsAfter: number;
  replays: number;
  requested: number;
  /** Wall-clock time of the shrink; the only field that differs between runs. */
  durationMs: number;
  /** The trace's last step (the trigger) is in the minimal recipe. */
  keepsTrigger: boolean;
};
export type E1Result = Record<string, E1Row>;

export async function shrinkBug(bug: ZooBug): Promise<E1Row> {
  const trace = await committedTrace(bug);
  const { dir, handle } = await scratchCase(bug);
  try {
    return await withApp(bug, async (app) => {
      const started = performance.now();
      const result = await shrinkCase(handle, app.target, { mode: 'http', timeoutMs: 10_000 });
      const trigger = trace.steps.at(-1)?.id;
      return {
        stepsBefore: trace.steps.length,
        stepsAfter: result.recipe.steps.length,
        replays: result.replays,
        requested: result.requested,
        durationMs: Math.round(performance.now() - started),
        keepsTrigger: trigger !== undefined && result.recipe.stepIds.includes(trigger),
      };
    });
  } finally {
    await removeDir(dir);
  }
}

export async function runE1(bugs: readonly ZooBug[]): Promise<E1Result> {
  const result: E1Result = {};
  for (const bug of bugs) result[bugName(bug)] = await shrinkBug(bug);
  return result;
}

export function e1Charts(result: E1Result): Record<string, string> {
  const names = Object.keys(result).sort();
  const values = (pick: (row: E1Row) => number) =>
    names.map((label) => ({ label, value: pick(result[label] as E1Row) }));
  return {
    'e1-steps.svg': barChart({
      title: 'E1: recorded steps and minimal recipe per bug',
      unit: 'steps',
      series: [
        { name: 'recorded session', values: values((r) => r.stepsBefore) },
        { name: 'minimal recipe', values: values((r) => r.stepsAfter) },
      ],
    }),
    'e1-replays.svg': barChart({
      title: 'E1: replays needed to shrink each bug',
      unit: 'replays',
      series: [{ name: 'replays', values: values((r) => r.replays) }],
    }),
  };
}

export function e1Table(result: E1Result): string {
  const rows = Object.keys(result)
    .sort()
    .map((name) => {
      const r = result[name] as E1Row;
      return `| ${name} | ${r.stepsBefore} | ${r.stepsAfter} | ${r.keepsTrigger ? 'yes' : 'no'} | ${r.replays} | ${r.requested} | ${(r.durationMs / 1000).toFixed(1)} s |`;
    });
  return [
    '| Bug | Recorded steps | Minimal recipe | Keeps the trigger | Replays | Subsets asked | Time |',
    '| --- | ---: | ---: | --- | ---: | ---: | ---: |',
    ...rows,
  ].join('\n');
}
