import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type HttpStep, openCaseStore, parseTrace, type Trace } from '@pinpoint/core';
import { pinpointRecorder } from '@pinpoint/recorder';
import { startShopZero } from '../../../demo/shopzero/src/app';
import valid from '../../core/test/fixtures/trace.valid.json';
import { httpTarget, runSteps, type Target } from '../src/index';

const PROJECT_ROOT = fileURLToPath(new URL('../../../', import.meta.url));

/** The quantity-0 fixture from Task 1 (s0001 cart, s0002 add, s0003 qty 0, s0004 checkout). */
export const fixtureTrace: Trace = parseTrace(valid);

/** ShopZero in test mode with the recorder, its case store in a fresh temp folder. */
export async function startShopZeroTarget(): Promise<{ target: Target; stop(): Promise<void> }> {
  const dir = await mkdtemp(join(tmpdir(), 'pinpoint-replay-'));
  const recorder = pinpointRecorder({
    store: openCaseStore(dir),
    projectRoot: PROJECT_ROOT,
    appName: 'shopzero',
    testMode: true,
  });
  const app = await startShopZero({ testMode: true, port: 0, recorder });
  return {
    target: httpTarget(app.url),
    stop: async () => {
      await app.close();
      await rm(dir, { recursive: true, force: true, maxRetries: 3 });
    },
  };
}

export function stepsOf(trace: Trace, ids: readonly string[]): HttpStep[] {
  return ids.map((id) => {
    const step = trace.steps.find((candidate) => candidate.id === id);
    if (step?.kind !== 'http') throw new Error(`no http step ${id}`);
    return step;
  });
}

/** Replays the whole trace (up to `attempts` times) and keeps the first real failure as `failure`. */
export async function withRealFailure(trace: Trace, target: Target, attempts = 1): Promise<Trace> {
  const steps = stepsOf(
    trace,
    trace.steps.map((step) => step.id),
  );
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    await target.reset();
    const { failure } = await runSteps(steps, target, { timeoutMs: 5000 });
    if (failure !== undefined) return { ...trace, failure };
  }
  throw new Error(`${trace.sessionId} did not fail in ${attempts} attempt(s)`);
}
