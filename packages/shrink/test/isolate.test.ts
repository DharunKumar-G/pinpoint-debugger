import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  type CaseHandle,
  type CaseStore,
  IsolationSchema,
  openCaseStore,
  TraceSchema,
  type Verdict,
} from '@pinpoint/core';
import { httpTarget } from '@pinpoint/replay';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import vectors from '../../../bench/parity/dd-isolate/vectors.json';
import type { RunningApp } from '../../../demo/shopzero/src/app';
import { isolate, isolateCase, shrinkCase } from '../src/index';
import { recordPaddedSession, startRecorded } from './helpers';

type Vector = (typeof vectors.vectors)[number] & { requires?: number[] };

function range(n: number): number[] {
  return Array.from({ length: n }, (_, i) => i + 1);
}

/** The vector's declarative test: UNRESOLVED without `requires`, FAIL with all of `all`. */
function makeTest(v: Vector, calls: { n: number }) {
  return async (subset: readonly number[]): Promise<Verdict> => {
    calls.n += 1;
    const present = new Set(subset);
    if (!(v.requires ?? []).every((item) => present.has(item))) return 'UNRESOLVED';
    return v.all.every((item) => present.has(item)) ? 'FAIL' : 'PASS';
  };
}

describe('isolate (debuggingbook parity)', () => {
  for (const v of vectors.vectors as Vector[]) {
    it(`${v.name}: same pass, fail and test count as debuggingbook with the cache off`, async () => {
      const calls = { n: 0 };
      const out = await isolate(v.passing, range(v.n), makeTest(v, calls), { cache: false });
      expect([out.pass, out.fail]).toEqual([v.pass, v.fail]);
      expect(out.tests).toBe(v.tests);
      expect(calls.n).toBe(v.tests);
    });
  }

  it('with the cache on, finds the same answer in no more tests', async () => {
    for (const v of vectors.vectors as Vector[]) {
      const calls = { n: 0 };
      const out = await isolate(v.passing, range(v.n), makeTest(v, calls));
      expect([out.pass, out.fail]).toEqual([v.pass, v.fail]);
      expect(calls.n).toBeLessThanOrEqual(v.tests);
      expect(out.tests + out.cacheHits).toBe(v.tests);
    }
  });

  it('rejects a passing input that is not a subset of the failing one', async () => {
    await expect(
      isolate([9], [1, 2], async (s) => (s.length === 2 ? 'FAIL' : 'PASS')),
    ).rejects.toMatchObject({ code: 'E_ISOLATE_INPUT' });
  });

  it('rejects inputs that do not pass and fail', async () => {
    await expect(isolate([1], [1, 2], async () => 'FAIL')).rejects.toMatchObject({
      code: 'E_ISOLATE_INPUT',
    });
    await expect(isolate([], [1, 2], async () => 'PASS')).rejects.toMatchObject({
      code: 'E_ISOLATE_INPUT',
    });
  });
});

describe('isolateCase', () => {
  let dir: string;
  let store: CaseStore;
  let app: RunningApp;
  let handle: CaseHandle;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'pinpoint-isolate-'));
    store = openCaseStore(join(dir, 'store'));
    app = await startRecorded(store);
    handle = await recordPaddedSession(app, store);
    await shrinkCase(handle, httpTarget(app.url));
  });
  afterAll(async () => {
    await app?.close();
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  });

  async function stepLine(id: string): Promise<string> {
    const step = (await handle.read('trace.json', TraceSchema)).steps.find((s) => s.id === id);
    return step?.kind === 'http' ? `${step.method} ${step.path}` : String(step?.id);
  }

  it('isolates the quantity change in the shrunk ShopZero case', async () => {
    const { pass, fail, diff } = await isolateCase(handle, httpTarget(app.url));
    expect(await Promise.all(diff.map(stepLine))).toEqual([
      'PATCH /api/cart/{{cartId_2}}/items/p1',
    ]);
    expect(fail).toHaveLength(4);
    expect(pass).toEqual(fail.filter((id) => !diff.includes(id)));
    expect(await handle.read('isolation.json', IsolationSchema)).toEqual({ pass, fail, diff });
  });
});
