import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  type CaseStore,
  fixedClock,
  LineHitsSchema,
  MinimalRecipeSchema,
  openCaseStore,
  RunRecordSchema,
  readRunSteps,
} from '@pinpoint/core';
import { type CoverageProbe, httpTarget } from '@pinpoint/replay';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { RunningApp } from '../../../demo/shopzero/src/app';
import { shrinkCase } from '../src/index';
import { recordPaddedSession, startRecorded } from './helpers';

let dir: string;
let store: CaseStore;
let app: RunningApp;
const extraApps: RunningApp[] = [];

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'pinpoint-shrink-'));
  store = openCaseStore(join(dir, 'store'));
  app = await startRecorded(store);
});
afterEach(async () => {
  await Promise.all([app, ...extraApps.splice(0)].map((running) => running.close()));
  await rm(dir, { recursive: true, force: true, maxRetries: 3 });
});

describe('shrinkCase', () => {
  it('shrinks the padded session to the four bug steps', async () => {
    const handle = await recordPaddedSession(app, store);
    const result = await shrinkCase(handle, httpTarget(app.url));
    const lines = result.recipe.steps.map((s) =>
      s.kind === 'http' ? `${s.method} ${s.path}` : s.id,
    );
    expect(lines).toEqual([
      'POST /api/cart',
      'POST /api/cart/{{cartId_2}}/items',
      'PATCH /api/cart/{{cartId_2}}/items/p1',
      'POST /api/checkout',
    ]);
    expect(result.recipe.from).toBe(13);
    expect(result.replays).toBeLessThan(result.requested);
    expect((await handle.meta()).status).toBe('shrunk');
    expect(await handle.read('minimal.json', MinimalRecipeSchema)).toEqual(result.recipe);
    const firstRun = result.runs[0];
    expect(await handle.read(`runs/${firstRun?.id}.json`, RunRecordSchema)).toEqual(firstRun);
    // Value-shrinking runs keep the steps they sent; their records list the same ids.
    const replayed = await readRunSteps(handle);
    expect(replayed.size).toBeGreaterThan(0);
    for (const [id, steps] of replayed) {
      expect(steps.map((step) => step.id)).toEqual(
        result.runs.find((run) => run.id === id)?.stepIds,
      );
    }
  });

  it('is deterministic', async () => {
    const first = await recordPaddedSession(app, store, 'padded-a');
    await fetch(`${app.url}/__pinpoint/reset`, { method: 'POST' });
    const second = await recordPaddedSession(app, store, 'padded-b');
    await shrinkCase(first, httpTarget(app.url));
    await shrinkCase(second, httpTarget(app.url));
    expect(await readFile(join(first.dir, 'minimal.json'))).toEqual(
      await readFile(join(second.dir, 'minimal.json')),
    );
  });

  it('returns a partial recipe when the budget runs out', async () => {
    const handle = await recordPaddedSession(app, store);
    const result = await shrinkCase(handle, httpTarget(app.url), {
      budgetMs: 1,
      clock: fixedClock(0, 10),
    });
    expect(result.recipe.partial).toBe(true);
    expect(result.recipe.steps).toHaveLength(13);
  });

  it('refuses a case that no longer fails', async () => {
    const handle = await recordPaddedSession(app, store);
    const fixedApp = await startRecorded(openCaseStore(join(dir, 'fixed-store')), true);
    extraApps.push(fixedApp);
    await expect(shrinkCase(handle, httpTarget(fixedApp.url))).rejects.toMatchObject({
      code: 'E_NOT_REPRODUCED',
    });
  });

  it('writes per-run coverage when given a probe', async () => {
    const handle = await recordPaddedSession(app, store);
    let takes = 0;
    const coverage: CoverageProbe = {
      start: async () => undefined,
      take: async () => {
        takes += 1;
        return { 'demo/shopzero/src/checkout.ts': { '17': takes } };
      },
    };
    const result = await shrinkCase(handle, httpTarget(app.url), { coverage });
    const replayed = result.runs.filter((run) => !run.reason?.startsWith('deps:'));
    const skipped = result.runs.filter((run) => run.reason?.startsWith('deps:'));
    expect(replayed.length).toBeGreaterThan(0);
    expect(skipped.length).toBeGreaterThan(0);
    for (const run of replayed) {
      expect(run.coverageFile).toBe(`runs/${run.id}.coverage.json`);
      const hits = await handle.read(run.coverageFile ?? '', LineHitsSchema);
      expect(Object.keys(hits)).toEqual(['demo/shopzero/src/checkout.ts']);
      expect(await handle.read(`runs/${run.id}.json`, RunRecordSchema)).toEqual(run);
    }
    expect(skipped.every((run) => run.coverageFile === undefined)).toBe(true);
    expect(takes).toBe(replayed.length);
  });
});
