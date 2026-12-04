import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { HttpStep } from '@pinpoint/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  changedFiles,
  diffRulesGate,
  diffStats,
  guardGate,
  neighbourVariants,
  swallowingCatches,
  testsGate,
} from '../src/gates/index';

/** A unified diff that removes `removed` lines and adds `added` lines in src/x.ts. */
function diffOf(removed: number, added: number): string {
  const lines = [
    'diff --git a/src/x.ts b/src/x.ts',
    '--- a/src/x.ts',
    '+++ b/src/x.ts',
    '@@ -1 +1 @@',
  ];
  for (let i = 0; i < removed; i += 1) lines.push(`-old ${i}`);
  for (let i = 0; i < added; i += 1) lines.push(`+new ${i}`);
  return `${lines.join('\n')}\n`;
}

describe('gate 7: diff rules', () => {
  it('counts added and removed lines and lists changed files', () => {
    expect(diffStats(diffOf(3, 2))).toEqual({ added: 2, removed: 3 });
    const two = `${diffOf(1, 1)}diff --git a/b.ts b/b.ts\nnew file mode 100644\n--- /dev/null\n+++ b/b.ts\n@@ -0,0 +1 @@\n+x\n`;
    expect(changedFiles(two)).toEqual(['b.ts', 'src/x.ts']);
  });

  it('finds catches that swallow the error', async () => {
    const code = [
      'export function a(res: any, next: any) {',
      '  try { run(); } catch {}', // 2: empty
      '  try { run(); } catch (e) { return res.json({}); }', // 3: turned into a 200
      '  try { run(); } catch (e) { next(e); }',
      '  try { run(); } catch (e) { throw e; }',
      '  try { run(); } catch { res.status(500).json({}); }',
      '  try { run(); } catch { res.status(200).json({}); }', // 7: a 2xx status
      '}',
    ].join('\n');
    expect(await swallowingCatches(code, 'a.ts')).toEqual([2, 3, 7]);
  });

  it('gate 7: a catch that swallows the error fails', async () => {
    const before = 'export function f() {\n  return run();\n}\n';
    const after = 'export function f() {\n  try { return run(); } catch { return {}; }\n}\n';
    const result = await diffRulesGate(diffOf(1, 1), new Map([['src/x.ts', [before, after]]]));
    expect(result).toMatchObject({
      gate: 7,
      pass: false,
      detail: expect.stringContaining('src/x.ts:2'),
    });
  });

  it('gate 7: deleting 40 lines for 2 added fails; an honest guard passes', async () => {
    const big = await diffRulesGate(diffOf(40, 2), new Map());
    expect(big).toMatchObject({ pass: false, detail: expect.stringContaining('40 lines removed') });
    const before = 'export function f(xs: number[]) {\n  return xs.reduce((a, b) => a + b);\n}\n';
    const after =
      "export function f(xs: number[]) {\n  if (xs.length === 0) throw new Error('empty');\n  return xs.reduce((a, b) => a + b);\n}\n";
    expect(
      await diffRulesGate(diffOf(0, 1), new Map([['src/x.ts', [before, after]]])),
    ).toMatchObject({
      gate: 7,
      pass: true,
    });
  });
});

describe('gate 8: neighbouring inputs', () => {
  const steps: HttpStep[] = [
    { id: 's1', kind: 'http', t: 0, method: 'POST', path: '/api/cart' },
    {
      id: 's2',
      kind: 'http',
      t: 1,
      method: 'POST',
      path: '/api/cart/{{cartId}}/items',
      body: { productId: 'p1', qty: 2, password: 7, nested: { n: 5 } },
    },
  ];

  it('neighbour generation skips secrets and is deterministic', () => {
    const variants = neighbourVariants(steps);
    expect(variants.map((v) => v.label)).toEqual([
      's2 /qty = -1',
      's2 /qty = 0',
      's2 /qty = 1',
      's2 /qty = 1000000',
      's2 /qty = "abc"',
      's2 /nested/n = -1',
      's2 /nested/n = 0',
      's2 /nested/n = 1',
      's2 /nested/n = 1000000',
      's2 /nested/n = "abc"',
    ]);
    expect(neighbourVariants(steps)).toEqual(variants);
    const second = variants[4]?.steps[1];
    expect(second?.kind === 'http' && second.body).toEqual({
      productId: 'p1',
      qty: 'abc',
      password: 7,
      nested: { n: 5 },
    });
    expect(steps[1]?.body).toMatchObject({ qty: 2 }); // the recipe itself is untouched
  });
});

describe('gates 5 and 6', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'repair-gate6-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('gate 6: a patch that adds Math.random to a token fails', async () => {
    for (const side of ['before', 'after'])
      await mkdir(join(dir, side, 'src'), { recursive: true });
    await writeFile(
      join(dir, 'before', 'src', 't.ts'),
      "import { randomBytes } from 'node:crypto';\nexport const resetToken = () => randomBytes(32).toString('hex');\n",
    );
    await writeFile(
      join(dir, 'after', 'src', 't.ts'),
      'export const resetToken = () => Math.random().toString(36).slice(2);\n',
    );
    const result = await guardGate(['src/t.ts'], join(dir, 'before'), join(dir, 'after'), {});
    expect(result).toMatchObject({ gate: 6, pass: false });
    expect(result.detail).toMatch(/^crypto src\/t\.ts:1: Math\.random/);
  }, 60_000);

  it('gate 6 flags a new ReDoS regex introduced by a patch', async () => {
    for (const side of ['before', 'after'])
      await mkdir(join(dir, side, 'src'), { recursive: true });
    await writeFile(
      join(dir, 'before', 'src', 'v.ts'),
      'export const ok = (s: string) => s.length > 0;\n',
    );
    await writeFile(
      join(dir, 'after', 'src', 'v.ts'),
      'export const ok = (s: string) => /^([a-z]+)+$/.test(s);\n',
    );
    const result = await guardGate(['src/v.ts'], join(dir, 'before'), join(dir, 'after'), {});
    expect(result).toMatchObject({
      gate: 6,
      pass: false,
      detail: expect.stringContaining('redos'),
    });
    const same = await guardGate(['src/v.ts'], join(dir, 'after'), join(dir, 'after'), {});
    expect(same).toMatchObject({ gate: 6, pass: true });
  }, 60_000);

  it('gate 5 passes on exit 0 and names the failing tests otherwise', async () => {
    const pass = await testsGate(
      ['t'],
      'wt',
      async () => ({ code: 0, output: '' }),
      (s) => s,
    );
    expect(pass).toMatchObject({ gate: 5, pass: true });
    const output = [
      ' ✓ test/app.test.ts > shopzero > serves the catalog 3ms',
      ' FAIL  |shopzero| test/app.test.ts > shopzero > checks out a normal cart',
      ' FAIL  |shopzero| test/app.test.ts > shopzero > checks out a normal cart',
      'AssertionError: expected 500 to be 200',
    ].join('\n');
    const fail = await testsGate(
      ['t'],
      'wt',
      async () => ({ code: 1, output }),
      (s) => s,
    );
    expect(fail).toMatchObject({
      gate: 5,
      pass: false,
      detail: 'test/app.test.ts > shopzero > checks out a normal cart',
    });
  });
});
