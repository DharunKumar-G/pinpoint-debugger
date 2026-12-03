import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import {
  type FailureSignature,
  type MinimalRecipe,
  openCaseStore,
  parseTrace,
} from '@pinpoint/core';
import { describe, expect, it } from 'vitest';
import { startShopZero } from '../../../demo/shopzero/src/app';
import valid from '../../core/test/fixtures/trace.valid.json';
import { exportHttpTest, writeRepro } from '../src/index';
import { REPO_ROOT, runExported } from './helpers';

const trace = parseTrace(valid);
const signature: FailureSignature = {
  kind: 'exception',
  type: 'TypeError',
  message: 'Reduce of empty array with no initial value',
  frames: ['demo/shopzero/src/checkout.ts:checkout', 'demo/shopzero/src/app.ts:<anonymous>'],
  route: 'POST /api/checkout',
  status: 500,
  hash: 'be668d3c58de04e4',
};
const qty0Recipe: MinimalRecipe = {
  stepIds: trace.steps.map((step) => step.id),
  steps: trace.steps,
  from: 13,
};
const loginRecipe: MinimalRecipe = {
  stepIds: ['s0001'],
  steps: [
    {
      id: 's0001',
      kind: 'http',
      t: 0,
      method: 'POST',
      path: '/api/login?apiKey=k-123',
      body: { email: 'a@b.c', password: 'hunter2' },
    },
  ],
  from: 1,
};

describe('exportHttpTest', () => {
  it('matches the snapshot for the quantity-0 recipe', async () => {
    await expect(exportHttpTest(qty0Recipe, { caseId: 'c-test', signature })).toMatchFileSnapshot(
      './__snapshots__/repro.qty0.test.ts.snap',
    );
  });

  it('exportHttpTest: secret fields become env lookups', () => {
    const code = exportHttpTest(loginRecipe, { caseId: 'c-login', signature });
    expect(code).not.toContain('hunter2');
    expect(code).toContain("secret('PINPOINT_SECRET_PASSWORD')");
    expect(code).not.toContain('k-123');
    expect(code).toContain("secret('PINPOINT_SECRET_API_KEY')");
  });

  it('keeps a multi-line failure message inside its comment', () => {
    const code = exportHttpTest(qty0Recipe, {
      caseId: 'c-test',
      signature: { ...signature, message: 'boom\nprocess.exit(1)' },
    });
    expect(code.split('\n')[1]).toBe(
      '// TypeError: boom process.exit(1) at demo/shopzero/src/checkout.ts:checkout (POST /api/checkout)',
    );
  });

  it('writes string literals that evaluate back to the recorded text', () => {
    // it's "x" \ y — built from char codes: ' (39), " (34) and \ (92)
    const c = String.fromCharCode;
    const tricky = `it${c(39)}s ${c(34)}x${c(34)} ${c(92)} y`;
    const code = exportHttpTest(
      {
        stepIds: ['s0001'],
        steps: [
          { id: 's0001', kind: 'http', t: 0, method: 'POST', path: '/x', body: { note: tricky } },
        ],
        from: 1,
      },
      { caseId: 'c-quote', signature },
    );
    const line = code.split('\n').find((text) => text.includes('{ note: ')) ?? '';
    const literal = line.slice(
      line.indexOf('{ note: ') + '{ note: '.length,
      line.lastIndexOf(' })'),
    );
    expect(new Function(`return ${literal};`)()).toBe(tricky);
  });

  it('refuses a recipe that uses a variable no step binds', () => {
    const [, ...withoutCart] = trace.steps;
    expect(() =>
      exportHttpTest(
        { stepIds: withoutCart.map((step) => step.id), steps: withoutCart, from: 4 },
        { caseId: 'c-test', signature },
      ),
    ).toThrow(expect.objectContaining({ code: 'E_UNBOUND_VAR' }));
  });

  it('the exported test fails on the buggy app and passes on the fixed one', async () => {
    const tmp = join(REPO_ROOT, '.pinpoint', 'test-tmp');
    await mkdir(tmp, { recursive: true });
    const root = await mkdtemp(join(tmp, 'report-'));
    const buggy = await startShopZero({ testMode: true, port: 0 });
    const fixed = await startShopZero({ testMode: true, fixed: true, port: 0 });
    try {
      const handle = await openCaseStore(root).create({ ...trace, failure: signature }, signature);
      await handle.write('minimal.json', qty0Recipe);
      expect(await writeRepro(handle, 'http')).toBe(join(handle.dir, 'repro.test.ts'));
      expect(await runExported(handle.dir, buggy.url)).not.toBe(0);
      expect(await runExported(handle.dir, fixed.url)).toBe(0);
    } finally {
      await Promise.all([buggy.close(), fixed.close()]);
      await rm(root, { recursive: true, force: true, maxRetries: 3 });
    }
  }, 60_000);
});
