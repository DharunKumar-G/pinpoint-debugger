import { glob } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { FindingSchema } from '@pinpoint/core';
import { describe, expect, it } from 'vitest';
import { checkApis } from '../src/index';

const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));

async function shopZeroSources(): Promise<string[]> {
  const files: string[] = [];
  for await (const file of glob('demo/shopzero/src/**/*.ts', { cwd: REPO_ROOT })) files.push(file);
  return files;
}

// Each test builds a TypeScript program over real files: seconds each, more when the suite runs in parallel.
describe('API guard', { timeout: 60_000 }, () => {
  it('flags the hallucinated Express option and method', async () => {
    const findings = await checkApis(['demo/shopzero/fixtures/ai-diff/orders.ts'], {
      root: REPO_ROOT,
    });
    expect(findings.map((f) => f.message)).toEqual([
      expect.stringContaining("'caseInsensitive'"),
      expect.stringContaining("'sendJson'"),
    ]);
    expect(findings[0]?.message).toContain("Did you mean to write 'caseSensitive'?");
    for (const finding of findings) {
      expect(FindingSchema.parse(finding)).toMatchObject({
        guard: 'api',
        severity: 'high',
        file: 'demo/shopzero/fixtures/ai-diff/orders.ts',
      });
    }
    expect(findings.map((f) => f.line)).toEqual([8, 16]);
  });

  it('reports nothing for ShopZero src', async () => {
    expect(await checkApis(await shopZeroSources(), { root: REPO_ROOT })).toEqual([]);
  });

  it("ignores errors in the project's own types", async () => {
    expect(
      await checkApis(['packages/guards/test/fixtures/local-types.ts'], { root: REPO_ROOT }),
    ).toEqual([]);
  });
});
