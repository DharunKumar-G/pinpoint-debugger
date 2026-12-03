import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { CaseHandle } from './case-store';
import { type RunRecord, RunRecordSchema } from './schema';

const RUN_FILE = /^r[0-9]+\.json$/;

/** The case's run records (runs/r0001.json, ...) in run order; none before a shrink. */
export async function readRuns(handle: CaseHandle): Promise<RunRecord[]> {
  const names = await readdir(join(handle.dir, 'runs')).catch(() => [] as string[]);
  const runFiles = names
    .filter((name) => RUN_FILE.test(name))
    .sort((a, b) => Number(a.slice(1, -5)) - Number(b.slice(1, -5)));
  return Promise.all(runFiles.map((name) => handle.read(`runs/${name}`, RunRecordSchema)));
}
