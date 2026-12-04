import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  type CaseHandle,
  fixedClock,
  openCaseStore,
  type ProjectConfig,
  ProjectConfigSchema,
  parseTrace,
  readJson,
  seededRng,
  type Trace,
} from '@pinpoint/core';
import { launchApp, type RunningAppProcess } from '@pinpoint/repair';
import { tracePath, type ZooBug } from './zoo';

export const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));

export const bugName = (bug: ZooBug): string => `${bug.app}/${bug.bug}`;

export async function zooConfig(bug: ZooBug): Promise<ProjectConfig> {
  return readJson(join(REPO_ROOT, bug.config), ProjectConfigSchema);
}

export async function committedTrace(bug: ZooBug): Promise<Trace> {
  return parseTrace(JSON.parse(await readFile(join(REPO_ROOT, tracePath(bug)), 'utf8')));
}

/** Runs `fn` with the bug's app started from its config (repo root as working directory). */
export async function withApp<T>(
  bug: ZooBug,
  fn: (app: RunningAppProcess) => Promise<T>,
  opts: { fixed?: boolean } = {},
): Promise<T> {
  const config = await zooConfig(bug);
  const command = [...config.app.command, ...(opts.fixed ? ['--fixed'] : [])];
  const app = await launchApp({ ...config.app, command }, REPO_ROOT);
  try {
    return await fn(app);
  } finally {
    await app.stop();
  }
}

/**
 * A scratch case store holding the bug's committed trace as a fresh case (fixed clock and seed, so
 * the case id is the same every run). The caller removes `dir`.
 */
export async function scratchCase(bug: ZooBug): Promise<{ dir: string; handle: CaseHandle }> {
  const dir = await mkdtemp(join(tmpdir(), 'pinpoint-bench-'));
  const store = openCaseStore(dir, {
    clock: fixedClock(Date.parse('2026-12-04T00:00:00Z'), 0),
    rng: seededRng(7),
  });
  const trace = await committedTrace(bug);
  if (trace.failure === undefined) throw new Error(`${bugName(bug)}: the trace has no failure`);
  return { dir, handle: await store.create(trace, trace.failure) };
}

export async function removeDir(dir: string): Promise<void> {
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
