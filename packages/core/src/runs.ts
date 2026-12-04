import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { CaseHandle } from './case-store';
import { type RunRecord, RunRecordSchema, type Step, StepSchema } from './schema';

const RUN_FILE = /^r[0-9]+\.json$/;

/** The case's run records (runs/r0001.json, ...) in run order; none before a shrink. */
export async function readRuns(handle: CaseHandle): Promise<RunRecord[]> {
  const names = await readdir(join(handle.dir, 'runs')).catch(() => [] as string[]);
  const runFiles = names
    .filter((name) => RUN_FILE.test(name))
    .sort((a, b) => Number(a.slice(1, -5)) - Number(b.slice(1, -5)));
  return Promise.all(runFiles.map((name) => handle.read(`runs/${name}`, RunRecordSchema)));
}

const STEPS_FILE = /^(r[0-9]+)\.steps\.json$/;

/**
 * Run id -> the steps that run replayed (runs/r0001.steps.json), for runs whose values differ from
 * the trace's (value shrinking). Other runs replayed the trace's own steps.
 */
export async function readRunSteps(handle: CaseHandle): Promise<Map<string, Step[]>> {
  const names = await readdir(join(handle.dir, 'runs')).catch(() => [] as string[]);
  const entries = await Promise.all(
    names.flatMap((name) => {
      const id = STEPS_FILE.exec(name)?.[1];
      if (id === undefined) return [];
      return [
        handle.read(`runs/${name}`, StepSchema.array()).then((steps) => [id, steps] as const),
      ];
    }),
  );
  return new Map(entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}
