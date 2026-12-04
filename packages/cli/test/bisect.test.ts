import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type BisectResult, type CaseStore, openCaseStore } from '@pinpoint/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { bisectCommand } from '../src/commands/bisect';
import { main } from '../src/main';

const RESULT: BisectResult = {
  good: 'a'.repeat(40),
  bad: 'e'.repeat(40),
  firstBad: 'd'.repeat(40),
  commitsTested: [
    { sha: 'a'.repeat(40), verdict: 'PASS' },
    { sha: 'e'.repeat(40), verdict: 'FAIL' },
    { sha: 'c'.repeat(40), verdict: 'PASS' },
    { sha: 'd'.repeat(40), verdict: 'FAIL' },
  ],
  hunks: [{ file: 'math.mjs', header: '@@ -1,3 +1,3 @@' }],
  failing: [{ file: 'math.mjs', header: '@@ -1,3 +1,3 @@' }],
  diff: 'diff --git a/math.mjs b/math.mjs\n--- a/math.mjs\n+++ b/math.mjs\n@@ -1,3 +1,3 @@\n-x\n+y\n',
  tests: 7,
};

let dir: string;
let store: CaseStore;
const out: string[] = [];
const err: string[] = [];
const io = () => ({
  cwd: dir,
  stdout: { write: (s: string) => out.push(s) },
  stderr: { write: (s: string) => err.push(s) },
});
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'pinpoint-cli-bisect-'));
  store = openCaseStore(join(dir, '.pinpoint'));
  out.length = 0;
  err.length = 0;
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('pinpoint bisect', () => {
  it('prints the first bad commit, the culprit hunks and the replay counts', async () => {
    const handle = await store.create({
      schemaVersion: 1,
      sessionId: 's',
      app: { name: 'a', baseUrl: 'http://127.0.0.1' },
      steps: [],
      deps: {},
    });
    const calls: unknown[] = [];
    const code = await bisectCommand(
      store,
      handle.id,
      io(),
      { good: 'v1', bad: 'main' },
      {
        config: { app: { command: ['app.mjs'], ready: 'x' } },
        bisect: async (h, opts) => {
          calls.push([h.id, opts.good, opts.bad, opts.root]);
          return RESULT;
        },
      },
    );
    expect(code).toBe(0);
    expect(calls).toEqual([[handle.id, 'v1', 'main', dir]]);
    expect(out.join('')).toBe(
      [
        `first bad commit: ${'d'.repeat(12)}`,
        'commits tested: 4, hunk replays: 7',
        'culprit hunks (1 of 1 in the smallest failing set):',
        '  math.mjs @@ -1,3 +1,3 @@',
        '',
        RESULT.diff,
      ].join('\n'),
    );
  });

  it('needs --good', async () => {
    expect(await main(['bisect', 'c1'], io())).toBe(2);
    expect(err.join('')).toContain('--good');
  });
});
