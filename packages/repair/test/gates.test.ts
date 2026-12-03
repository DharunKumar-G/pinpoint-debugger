// Gates 1-4 against in-process ShopZero: the "patched" app is ShopZero with --fixed (the planted
// fix), the baseline is buggy ShopZero. The workspace and launcher are fakes, so no worktree or
// child process is needed here; the real ones run in the M3 e2e test.

import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  type CaseHandle,
  type CaseStore,
  GateReportSchema,
  openCaseStore,
  PatchSchema,
  type ProjectConfig,
} from '@pinpoint/core';
import { httpTarget } from '@pinpoint/replay';
import { shrinkCase } from '@pinpoint/shrink';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RunningApp } from '../../../demo/shopzero/src/app';
import { recordPaddedSession, startRecorded } from '../../shrink/test/helpers';
import { type GateDeps, patchIdOf, runGates, stableDetail, writePatch } from '../src/gates/index';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const CONFIG: ProjectConfig = {
  app: { command: ['unused'], ready: 'unused' },
  typecheck: ['tsc'],
};

let dir: string;
let store: CaseStore;
let handle: CaseHandle;
let buggy: RunningApp;
let fixed: RunningApp;
let tampered: Server;
let tamperedUrl: string;

/** Fakes: the workspace dir names which app runs ("patched" or "base"); type checks pass unless told. */
function deps(patched: { url: string }, typecheckCode = 0): GateDeps {
  return {
    workspace: async (_root, patch, fn) =>
      fn({
        dir: patch === undefined ? 'base' : 'patched',
        diff: async () => 'diff --git a/x b/x\n',
      }),
    launch: async (_app, cwd) => {
      const url = cwd === 'patched' ? patched.url : buggy.url;
      return { url, target: httpTarget(url), stop: async () => {} };
    },
    exec: async () => ({
      code: typecheckCode,
      output: 'src/x.ts(3,5): error TS2304: Cannot find name y.',
    }),
  };
}

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'repair-gates-'));
  store = openCaseStore(join(dir, 'store'));
  buggy = await startRecorded(store);
  fixed = await startRecorded(openCaseStore(join(dir, 'fixed-store')), true);
  handle = await recordPaddedSession(buggy, store);
  await shrinkCase(handle, httpTarget(buggy.url));
  // Like fixed ShopZero, but every product listing gains a field: a patch that changes responses.
  tampered = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const upstream = await fetch(`${fixed.url}${req.url}`, {
      method: req.method ?? 'GET',
      headers: req.headers as Record<string, string>,
      ...(chunks.length > 0 ? { body: Buffer.concat(chunks) } : {}),
    });
    let text = await upstream.text();
    if (req.url === '/api/products')
      text = JSON.stringify({ changed: true, items: JSON.parse(text) });
    res.statusCode = upstream.status;
    res.setHeader('content-type', upstream.headers.get('content-type') ?? 'text/plain');
    res.end(upstream.status === 204 ? undefined : text);
  });
  await new Promise<void>((resolve) => tampered.listen(0, '127.0.0.1', resolve));
  tamperedUrl = `http://127.0.0.1:${(tampered.address() as AddressInfo).port}`;
}, 120_000);
afterAll(async () => {
  tampered.closeAllConnections();
  await new Promise((resolve) => tampered.close(resolve));
  await Promise.all([buggy.close(), fixed.close()]);
  await rm(dir, { recursive: true, force: true, maxRetries: 3 });
});

// Each runGates call replays the case's runs several times against ShopZero.
describe('gates 1-4', { timeout: 60_000 }, () => {
  it('runGates: the planted fix passes gates 1 to 4', async () => {
    const { report, diff } = await runGates(
      { edits: [] },
      { root: ROOT, handle, config: CONFIG },
      deps(fixed),
    );
    expect(diff).toBe('diff --git a/x b/x\n');
    expect(report.patchId).toBe(patchIdOf(diff));
    const first = report.results.filter((r) => r.gate <= 4);
    expect(first.map((r) => [r.gate, r.pass])).toEqual([
      [1, true],
      [2, true],
      [3, true],
      [4, true],
    ]);
  });

  it('runGates: the buggy app fails gates 2 and 3, and a failed type check stops the rest', async () => {
    const buggyReport = (
      await runGates({ edits: [] }, { root: ROOT, handle, config: CONFIG }, deps(buggy))
    ).report;
    expect(buggyReport.results.find((r) => r.gate === 2)).toMatchObject({
      pass: false,
      detail: expect.stringContaining('TypeError'),
    });
    expect(buggyReport.allGreen).toBe(false);
    const red = (
      await runGates({ edits: [] }, { root: ROOT, handle, config: CONFIG }, deps(fixed, 2))
    ).report;
    expect(red.results[0]).toMatchObject({
      gate: 1,
      pass: false,
      detail: expect.stringContaining('TS2304'),
    });
    expect(
      red.results.slice(1).every((r) => !r.pass && r.detail === 'not run: gate 1 failed'),
    ).toBe(true);
  });

  it('runGates: an edit that does not apply fails gate 1 with the reason', async () => {
    const { report } = await runGates(
      { edits: [{ file: 'demo/shopzero/src/checkout.ts', search: 'zzz', replace: '' }] },
      { root: ROOT, handle, config: CONFIG },
      {
        ...deps(fixed),
        workspace: async () => {
          throw Object.assign(
            new Error('the search text is not in demo/shopzero/src/checkout.ts'),
            {
              code: 'E_EDIT_NOT_FOUND',
            },
          );
        },
      },
    );
    expect(report.results[0]).toMatchObject({
      gate: 1,
      pass: false,
      detail: 'E_EDIT_NOT_FOUND: the search text is not in demo/shopzero/src/checkout.ts',
    });
    expect(report.allGreen).toBe(false);
  });

  it('gate 4: a changed response body fails', async () => {
    const { report } = await runGates(
      { edits: [] },
      { root: ROOT, handle, config: CONFIG },
      deps({ url: tamperedUrl }),
    );
    expect(report.results.find((r) => r.gate === 2)?.pass).toBe(true);
    expect(report.results.find((r) => r.gate === 4)).toMatchObject({
      pass: false,
      detail: expect.stringMatching(/run r\d{4}: step s\d{4} GET \/api\/products: body differs/),
    });
  });

  it('gate details hold no port, absolute path or duration', () => {
    const text = stableDetail(
      `fetch http://127.0.0.1:53211/api/x failed after 1234 ms in ${join(tmpdir(), 'pinpoint-wt-abc', 'src', 'a.ts')} and ${ROOT}src/b.ts`,
      [join(tmpdir(), 'pinpoint-wt-abc'), ROOT],
    );
    expect(text).toBe('fetch http://<host>/api/x failed after <n> ms in src/a.ts and src/b.ts');
  });

  it('writePatch: patch files are written twice byte for byte the same', async () => {
    const { report, diff } = await runGates(
      { edits: [] },
      { root: ROOT, handle, config: CONFIG },
      deps(fixed),
    );
    const patch = { id: report.patchId, diff, origin: 'single' as const };
    await writePatch(handle, patch, report);
    const first = await readFile(join(handle.dir, 'patches', `${patch.id}.gates.json`), 'utf8');
    await writePatch(handle, patch, report);
    expect(await readFile(join(handle.dir, 'patches', `${patch.id}.gates.json`), 'utf8')).toBe(
      first,
    );
    expect(await readFile(join(handle.dir, 'patches', `${patch.id}.diff`), 'utf8')).toBe(diff);
    expect(
      PatchSchema.parse(
        JSON.parse(await readFile(join(handle.dir, 'patches', `${patch.id}.json`), 'utf8')),
      ).id,
    ).toBe(patch.id);
    expect(GateReportSchema.parse(JSON.parse(first)).patchId).toBe(patch.id);
  });
});
