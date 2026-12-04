import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type GateReport, stableStringify } from '@pinpoint/core';
import type { Candidate, GateFn, ModelProvider } from '@pinpoint/repair';
import { describe, expect, it } from 'vitest';
import { REPO_ROOT } from '../src/apps';
import {
  budgeted,
  e3Charts,
  ladderCells,
  rawPrompt,
  runE3,
  serverLog,
} from '../src/experiments/e3';
import { ZOO } from '../src/zoo';

const BUG = ZOO.find((b) => b.app === 'polls' && b.bug === 'results-no-votes');
if (BUG === undefined) throw new Error('zoo bug missing');

const report = (allGreen: boolean): GateReport => ({
  patchId: 'p0',
  allGreen,
  results: [{ gate: 1, name: 'applies and type-checks', pass: allGreen }],
});
const REPLY = JSON.stringify({
  edits: [{ file: 'bench/zoo-release/polls/src/polls.ts', search: 'a', replace: 'b' }],
  rationale: 'r',
});
function fakeProvider(): ModelProvider & { calls: number } {
  return {
    id: 'fake',
    model: 'fake',
    calls: 0,
    async complete() {
      this.calls += 1;
      return REPLY;
    },
  };
}
/** Gates that pass on the `green`-th call (1-based), never when 0. */
const fakeGates = (green: number): GateFn => {
  let n = 0;
  return async () => {
    n += 1;
    return { diff: '', report: report(n === green) };
  };
};
const candidate = (
  allGreen: boolean,
  origin: 'single' | 'best-of-n' | 'rsa',
  round?: number,
): Candidate => ({
  patch: { id: 'p', diff: '', origin, ...(round === undefined ? {} : { round }) },
  report: report(allGreen),
});

describe('E3 ladder cells', () => {
  it('reads where each rung would have stopped', () => {
    const cands = [
      candidate(false, 'single'),
      candidate(false, 'best-of-n'),
      candidate(false, 'best-of-n'),
      candidate(false, 'best-of-n'),
      candidate(false, 'best-of-n'),
      candidate(false, 'rsa', 1),
      candidate(true, 'rsa', 2),
    ];
    expect(ladderCells(cands)).toEqual({
      single: { allGreen: false, calls: 1 },
      'best-of-n': { allGreen: false, calls: 5 },
      rsa: { allGreen: true, calls: 7, firstGreenRound: 2 },
    });
    expect(ladderCells([candidate(true, 'single')])).toEqual({
      single: { allGreen: true, calls: 1 },
      'best-of-n': { allGreen: true, calls: 1 },
      rsa: { allGreen: true, calls: 1, firstGreenRound: 0 },
    });
  });
});

describe('E3 raw prompt', () => {
  it('holds the release source and the server log, and no case evidence or answer key', async () => {
    const log = serverLog(
      {
        schemaVersion: 1,
        sessionId: 's',
        app: { name: 'polls', baseUrl: 'http://127.0.0.1:1' },
        steps: [
          {
            id: 's0001',
            kind: 'http',
            t: 0,
            method: 'POST',
            path: '/api/polls',
            response: { status: 201, body: { id: 'poll1' } },
            binds: { id: '/id' },
          },
          {
            id: 's0002',
            kind: 'http',
            t: 1,
            method: 'GET',
            path: '/api/polls/{{id}}/results',
            uses: ['id'],
          },
        ],
        deps: {},
      },
      {
        kind: 'exception',
        type: 'TypeError',
        message: 'boom',
        frames: [],
        route: 'GET /x',
        status: 500,
        hash: '0',
      },
      [{ file: 'bench/zoo-release/polls/src/polls.ts', line: 80, fn: 'results' }],
    );
    expect(log).toBe(
      'POST /api/polls 201\nGET /api/polls/poll1/results -\nTypeError: boom\n    at results (bench/zoo-release/polls/src/polls.ts:80)',
    );
    const req = await rawPrompt(BUG, log);
    const content = req.messages.map((m) => m.content).join('\n');
    expect(content).toContain('=== bench/zoo-release/polls/src/polls.ts ===');
    expect(content).toContain('=== bench/zoo-release/kit/src/serve.ts ===');
    expect(content).toContain('Server log:');
    for (const evidence of ['Evidence (JSON)', '"recipe"', '"suspects"', 'ochiai']) {
      expect(content).not.toContain(evidence);
    }
    // The flag in code (`fixed`, `opts.fixed`, `fixed &&`, `--fixed`), not the English word.
    expect(content).not.toMatch(/--fixed|\.fixed\b|\bfixed\??:|\bfixed\s*(&&|\?|\)|,)/);
    const key = readFileSync(join(REPO_ROOT, 'bench/zoo/polls/BUGS.md'), 'utf8')
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length >= 12);
    for (const line of key) expect(content.includes(line), line).toBe(false);
  });
});

describe('E3 runs', () => {
  it('labels each chart series with its own number of recorded cases', () => {
    const failed = { allGreen: false, calls: 1 };
    const cells = { raw: failed, single: failed, 'best-of-n': failed, rsa: failed };
    const svg = e3Charts({ first: { haiku: cells, opus: cells }, second: { haiku: cells } });
    expect(svg['e3-green.svg']).toContain('claude-haiku-5-5 (2 cases)');
    expect(svg['e3-green.svg']).toContain('claude-opus-5-5 (1 case)');
  });

  it('stops recording when the call budget is spent; that model is not run', async () => {
    const fake = fakeProvider();
    const budget = { left: 3 };
    const result = await runE3([BUG], {
      models: ['haiku'],
      providerFor: () => budgeted(fake, budget),
      gatesFor: () => fakeGates(0),
      log: () => {},
    });
    expect(fake.calls).toBe(3);
    expect(result).toEqual({});
  }, 120_000);

  it('gives sorted, deterministic results', async () => {
    const run = () =>
      runE3([BUG], {
        models: ['haiku', 'opus'],
        providerFor: () => fakeProvider(),
        gatesFor: () => fakeGates(4),
        log: () => {},
      });
    const first = await run();
    expect(first['polls/results-no-votes']?.haiku).toEqual({
      raw: { allGreen: false, calls: 1 },
      single: { allGreen: false, calls: 1 },
      'best-of-n': { allGreen: true, calls: 3 },
      rsa: { allGreen: true, calls: 3, firstGreenRound: 0 },
    });
    expect(stableStringify(await run())).toBe(stableStringify(first));
  }, 240_000);
});
