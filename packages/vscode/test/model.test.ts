import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { serve } from '@pinpoint/cli';
import type { Finding, RankedLine } from '@pinpoint/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { rpcClient } from '../src/client';
import { findingDiagnostics } from '../src/model/diagnostics';
import { fixItems } from '../src/model/fixes';
import { heatColor } from '../src/model/heat';
import { suspectItems } from '../src/model/suspects';

const ranked: RankedLine[] = [
  {
    file: 'demo/shopzero/src/checkout.ts',
    line: 17,
    fn: 'checkout',
    score: 0.926,
    reasons: ['on the crash stack (frame 1: checkout)', 'ochiai 0.926 (failing 6/6, passing 1/6)'],
  },
  {
    file: 'demo/shopzero/src/app.ts',
    line: 140,
    score: 1,
    reasons: ['ochiai 1.000 (failing 6/6, passing 0/6)'],
  },
];

function finding(severity: Finding['severity'], file: string, line: number): Finding {
  return {
    id: `${severity}-${line}`,
    guard: 'redos',
    file,
    line,
    severity,
    message: `${severity} finding`,
  };
}

describe('VS Code model', () => {
  it('heatColor maps scores to five buckets', () => {
    expect(new Set([0, 0.2, 0.4, 0.6, 0.8, 1].map(heatColor)).size).toBe(5);
    expect(heatColor(1)).toBe(heatColor(0.95));
    expect(heatColor(-1)).toBe(heatColor(0));
    expect(heatColor(2)).toBe(heatColor(1));
  });

  it('suspectItems keeps the ranking and the reasons', () => {
    const items = suspectItems(ranked);
    expect(items.map((item) => item.label)).toEqual(['checkout · checkout.ts:17', 'app.ts:140']);
    expect(items[0]).toMatchObject({
      file: 'demo/shopzero/src/checkout.ts',
      line: 17,
      description: '0.926',
    });
    expect(items[0]?.tooltip).toContain('on the crash stack (frame 1: checkout)');
    expect(items[0]?.tooltip).toContain('ochiai 0.926');
    expect(suspectItems(ranked, 1)).toHaveLength(1);
  });

  it('findingDiagnostics maps severities', () => {
    const diagnostics = findingDiagnostics([
      finding('high', 'a.ts', 3),
      finding('medium', 'a.ts', 1),
      finding('low', 'b.ts', 9),
    ]);
    expect([...diagnostics.keys()]).toEqual(['a.ts', 'b.ts']);
    expect(diagnostics.get('a.ts')?.map((d) => [d.line, d.severity])).toEqual([
      [3, 'error'],
      [1, 'warning'],
    ]);
    expect(diagnostics.get('b.ts')).toEqual([
      { line: 9, message: 'low finding', severity: 'information' },
    ]);
  });
});

describe('RPC client', () => {
  let cwd: string;
  beforeAll(async () => {
    cwd = await mkdtemp(join(tmpdir(), 'pinpoint-vscode-'));
  });
  afterAll(async () => {
    await rm(cwd, { recursive: true, force: true, maxRetries: 3 });
  });

  it('the RPC client matches replies to requests', async () => {
    const toServer = new PassThrough();
    const fromServer = new PassThrough();
    const quiet = { write: () => undefined };
    const done = serve(toServer, fromServer, { stdout: quiet, stderr: quiet, cwd });
    const client = rpcClient(toServer, fromServer);
    const [cases, missing, unknown] = await Promise.allSettled([
      client.request<unknown[]>('cases.list'),
      client.request('case.get', { id: 'nope' }),
      client.request('nope.method'),
    ]);
    expect(cases).toEqual({ status: 'fulfilled', value: [] });
    expect(missing).toMatchObject({ status: 'rejected', reason: { code: 'E_CASE_NOT_FOUND' } });
    expect(unknown).toMatchObject({ status: 'rejected', reason: { rpcCode: -32601 } });
    client.dispose();
    toServer.end();
    await done;
  });

  it('rejects pending requests when the server goes away', async () => {
    const toServer = new PassThrough();
    const fromServer = new PassThrough();
    const client = rpcClient(toServer, fromServer);
    const pending = client.request('cases.list');
    fromServer.end();
    await expect(pending).rejects.toThrow(/closed/);
  });
});

describe('verified fixes', () => {
  const report = (patchId: string, pass: boolean) => ({
    patchId,
    allGreen: pass,
    results: [1, 2, 3, 4, 5, 6, 7, 8].map((gate) => ({
      gate: gate as 1,
      name: `gate ${gate}`,
      pass: pass || gate !== 4,
    })),
  });
  const diff = [
    'diff --git a/src/x.ts b/src/x.ts',
    '--- a/src/x.ts',
    '+++ b/src/x.ts',
    '@@ -1 +1 @@',
    '-a',
    '+b',
    '',
  ].join(String.fromCharCode(10));

  it('offers only all-green patches, with their 8-gate checklist and changed files', () => {
    const items = fixItems([
      { patch: { id: 'pgreen', diff, origin: 'rsa', round: 1 }, report: report('pgreen', true) },
      { patch: { id: 'pred', diff, origin: 'single' }, report: report('pred', false) },
    ]);
    expect(items).toEqual([
      {
        patchId: 'pgreen',
        label: 'pgreen',
        description: 'rsa round 1 · src/x.ts',
        detail: '✓1 ✓2 ✓3 ✓4 ✓5 ✓6 ✓7 ✓8',
      },
    ]);
  });
});
