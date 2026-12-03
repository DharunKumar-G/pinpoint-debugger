import { glob } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { FindingSchema } from '@pinpoint/core';
import { describe, expect, it } from 'vitest';
import {
  analyzeRegex,
  checkRedos,
  classifyCurve,
  findRegexes,
  suggestRewrites,
  type TimingCurve,
  timeRegex,
  verifyRewrite,
} from '../src/index';

const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const BUGGY_EMAIL = '^([a-zA-Z0-9_.-]+)+@([a-zA-Z0-9-]+[.])+[a-zA-Z]{2,}$';
const FIXED_EMAIL = '^[a-zA-Z0-9_.-]+@([a-zA-Z0-9-]+[.])+[a-zA-Z]{2,}$';
const EMAIL_SAMPLES = [
  'demo@shopzero.test',
  'a.b-c_d@mail.example.org',
  'x@y.co',
  'not-an-email',
  'no-at-sign.example',
  'a@b',
  'a@b.c',
  '@shopzero.test',
  'two@@at.test',
  'space in@mail.test',
  'aaaaaaaaaa!',
  '',
];

async function shopZeroSources(): Promise<string[]> {
  const files: string[] = [];
  for await (const file of glob('demo/shopzero/src/**/*.ts', { cwd: REPO_ROOT })) files.push(file);
  return files;
}

describe('ReDoS guard', () => {
  it('finds the login regex in ShopZero', async () => {
    const sites = await findRegexes(await shopZeroSources(), REPO_ROOT);
    expect(sites).toContainEqual(
      expect.objectContaining({
        file: 'demo/shopzero/src/auth.ts',
        source: expect.stringContaining(')+@'),
      }),
    );
  });

  it('finds regex literals and new RegExp with string literals, with their lines', async () => {
    const sites = await findRegexes(['packages/guards/test/fixtures/regexes.ts'], REPO_ROOT);
    expect(sites).toEqual([
      { file: 'packages/guards/test/fixtures/regexes.ts', line: 1, source: 'ab+c', flags: 'gi' },
      { file: 'packages/guards/test/fixtures/regexes.ts', line: 2, source: '^(x|y)*$', flags: '' },
      { file: 'packages/guards/test/fixtures/regexes.ts', line: 3, source: 'a/b', flags: 'u' },
    ]);
  });

  it('recheck: (a+)+$ is exponential with an attack string; a+$ is safe', async () => {
    const vulnerable = await analyzeRegex('^(a+)+$', '');
    expect(vulnerable).toMatchObject({ status: 'vulnerable', complexity: 'exponential' });
    expect(vulnerable.attack?.pump).toBe('a');
    expect((await analyzeRegex('^a+$', '')).status).toBe('safe');
  });

  it('classifyCurve is pure', () => {
    expect(
      classifyCurve({
        points: [
          { n: 1000, ms: 10 },
          { n: 2000, ms: 20 },
        ],
        timedOut: false,
      }),
    ).toBe('linear');
    expect(
      classifyCurve({
        points: [
          { n: 20, ms: 10 },
          { n: 22, ms: 40 },
        ],
        timedOut: false,
      }),
    ).toBe('super-linear');
    expect(classifyCurve({ points: [], timedOut: true })).toBe('super-linear');
    // Below 5 ms, timings are noise.
    expect(
      classifyCurve({
        points: [
          { n: 10, ms: 0.1 },
          { n: 20, ms: 4 },
        ],
        timedOut: false,
      }),
    ).toBe('linear');
    // Quadratic growth is super-linear too.
    expect(
      classifyCurve({
        points: [
          { n: 1000, ms: 10 },
          { n: 2000, ms: 40 },
        ],
        timedOut: false,
      }),
    ).toBe('super-linear');
  });

  it('timeRegex: the timing curve of (a+)+$ grows super-linearly', async () => {
    const attack = { prefix: '', pump: 'a', suffix: '!' };
    const curve = await timeRegex('^(a+)+$', '', attack, {
      sizes: [16, 18, 20, 22],
      timeoutMs: 5000,
    });
    expect(classifyCurve(curve)).toBe('super-linear');
  });

  it('timeRegex: a catastrophic size times out and the worker is terminated', async () => {
    const curve = await timeRegex(
      '^(a+)+$',
      '',
      { prefix: '', pump: 'a', suffix: '!' },
      { sizes: [64], timeoutMs: 200 },
    );
    expect(curve).toEqual({ points: [], timedOut: true });
  });

  it('suggests the fixed login regex as a rewrite', () => {
    expect(suggestRewrites(BUGGY_EMAIL)).toContain(FIXED_EMAIL);
    expect(suggestRewrites('^(a+b?)+$')).toContain('^a+(ba+)*b?$');
    expect(suggestRewrites('^a+$')).toEqual([]);
  });

  it('verifies the fixed login regex as a rewrite', async () => {
    const check = await verifyRewrite(BUGGY_EMAIL, FIXED_EMAIL, '', EMAIL_SAMPLES);
    expect(check).toEqual({ linear: true, sameMatches: true, mismatches: [] });
  });

  it('rejects a rewrite that changes what matches', async () => {
    const check = await verifyRewrite(BUGGY_EMAIL, '^[a-z]+@[a-z]+[.]test$', '', EMAIL_SAMPLES);
    expect(check.sameMatches).toBe(false);
    expect(check.mismatches).toContain('a.b-c_d@mail.example.org');
  });

  it('checkRedos flags the login regex with a super-linear curve', async () => {
    const findings = await checkRedos(await shopZeroSources(), REPO_ROOT);
    expect(findings).toHaveLength(1);
    const [finding] = findings;
    expect(FindingSchema.parse(finding)).toMatchObject({
      guard: 'redos',
      file: 'demo/shopzero/src/auth.ts',
      severity: 'high',
    });
    expect(classifyCurve(finding?.proof?.curve as TimingCurve)).toBe('super-linear');
    expect(finding?.proof?.rewrites).toEqual([FIXED_EMAIL]);
  });
});
