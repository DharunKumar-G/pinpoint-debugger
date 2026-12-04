import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { REPO_ROOT } from '../src/apps';
import { E2_CASSETTE, e2Prompt, ochiaiRanking } from '../src/experiments/e2';
import { executableLines, parseSuspects, type Ranking, score } from '../src/scoring';
import { crashBugs, ZOO } from '../src/zoo';

const ANSWER = { file: 'src/a.ts', fn: 'f', lines: [10, 11] };
const at = (line: number, file = 'src/a.ts') => ({ file, line });

describe('E2 scoring', () => {
  it('rank, top-k and EXAM on a hand-built ranking; ties count against the ranking', () => {
    const ranking: Ranking = [[at(3)], [at(4), at(5)], [at(9), at(11), at(12)], [at(10)]];
    // 3 lines before the tied group of 3, one of which is an answer line: worst place is 3 + 3.
    expect(score(ranking, ANSWER, 60)).toEqual({ rank: 6, top1: false, top5: false, exam: 0.1 });
    expect(score([[at(10)], [at(3)]], ANSWER, 50)).toEqual({
      rank: 1,
      top1: true,
      top5: true,
      exam: 0.02,
    });
    expect(score([[at(1)], [at(2)], [at(11)]], ANSWER, 30)).toMatchObject({ rank: 3, top5: true });
    expect(score([[at(10, 'src/b.ts')]], ANSWER, 30)).toEqual({
      rank: null,
      top1: false,
      top5: false,
      exam: 1,
    });
  });

  it('plain Ochiai groups equal scores', () => {
    const ranking = ochiaiRanking([
      { file: 'x.ts', line: 2, ochiai: 0.5 },
      { file: 'x.ts', line: 1, ochiai: 1 },
      { file: 'x.ts', line: 3, ochiai: 0.5 },
    ]);
    expect(ranking).toEqual([[at(1, 'x.ts')], [at(2, 'x.ts'), at(3, 'x.ts')]]);
  });

  it('variant d: parses file:line suspects in order, without repeats', () => {
    const reply = 'src/a.ts:11\n- ./src/b.ts:4 (the guard)\nsrc/a.ts:11\nsrc/a.ts:7';
    expect(parseSuspects(reply)).toEqual([at(11), at(4, 'src/b.ts'), at(7)]);
    const ranking = parseSuspects(reply).map((l) => [l]);
    expect(score(ranking, ANSWER, 40)).toMatchObject({ rank: 1, top1: true });
  });

  it('variant d: an unparsable reply scores as not found', () => {
    const ranking = parseSuspects('The bug is probably in the overlap check.').map((l) => [l]);
    expect(ranking).toEqual([]);
    expect(score(ranking, ANSWER, 40)).toEqual({ rank: null, top1: false, top5: false, exam: 1 });
  });

  it('counts executable statement lines, not types, imports or blank lines', () => {
    const source = [
      "import { x } from './x';",
      'type T = { a: number };',
      '',
      'export function f(n: number): number {',
      '  const m = n + 1; // one',
      '  if (m > 2) {',
      '    return m;',
      '  }',
      '  return 0;',
      '}',
    ].join('\n');
    expect(executableLines(source)).toBe(4);
  });
});

describe('E2 model prompt and cassette', () => {
  const keyLines = (app: string) =>
    readFileSync(
      join(REPO_ROOT, app === 'shopzero' ? 'demo/shopzero/BUGS.md' : `bench/zoo/${app}/BUGS.md`),
      'utf8',
    )
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length >= 12);

  it('the prompt holds the source and the failure, and no answer-key line', async () => {
    const bug = crashBugs().find((b) => b.bug === 'double-cancel');
    expect(bug).toBeDefined();
    if (bug === undefined) return;
    const prompt = await e2Prompt(bug, {
      kind: 'exception',
      type: 'TypeError',
      message: 'boom',
      frames: ['bench/zoo/booking/src/bookings.ts:BookingStore.cancel'],
      route: 'POST /api/bookings/:id/cancel',
      status: 500,
      hash: '0',
    });
    expect(prompt).toContain('=== bench/zoo/booking/src/bookings.ts ===');
    expect(prompt).toContain('TypeError: boom');
    for (const line of keyLines('booking')) expect(prompt.includes(line), line).toBe(false);
  });

  it('no BUGS.md line is in bench/cassettes/e2.json', () => {
    const cassette = readFileSync(E2_CASSETTE, 'utf8');
    for (const app of new Set(ZOO.map((b) => b.app))) {
      for (const line of keyLines(app))
        expect(cassette.includes(line), `${app}: ${line}`).toBe(false);
    }
  });
});
