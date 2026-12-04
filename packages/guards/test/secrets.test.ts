import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FindingSchema, stableStringify } from '@pinpoint/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { scanSecrets } from '../src/index';

// Secret-shaped values are built at run time, so the repository never holds a literal token.
const GITHUB_TOKEN = `ghp_${'wWPw5k4aXcaT4fNP0UcnZwJUVFk6LO0pINUx'}`;
const ANTHROPIC_KEY = `sk-ant-api03-${'A'.repeat(93)}AA`;

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'pinpoint-secrets-'));
  await writeFile(
    join(root, 'config.ts'),
    [
      'export const port = 3000;',
      `export const githubToken = '${GITHUB_TOKEN}';`,
      '',
      `export const anthropicKey = "${ANTHROPIC_KEY}";`,
      '',
    ].join('\n'),
  );
  await writeFile(join(root, 'clean.ts'), 'export const greeting = "hello";\n');
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('scanSecrets', () => {
  it('finds hard-coded keys with their file and line', async () => {
    const findings = await scanSecrets(['config.ts', 'clean.ts'], { root });
    for (const finding of findings) FindingSchema.parse(finding);
    expect(findings.map((f) => [f.guard, f.file, f.line, f.severity])).toEqual([
      ['secret', 'config.ts', 2, 'high'],
      ['secret', 'config.ts', 4, 'high'],
    ]);
    expect(findings[0]?.message).toMatch(/^github: ghp_\*+$/);
    expect(findings[1]?.message).toMatch(/^anthropic: sk-a\*+$/);
  });

  it('holds a masked value in the message and proof, never the secret', async () => {
    const findings = await scanSecrets(['config.ts'], { root });
    const text = JSON.stringify(findings);
    expect(text).not.toContain(GITHUB_TOKEN);
    expect(text).not.toContain(GITHUB_TOKEN.slice(4, 20));
    expect(text).not.toContain(ANTHROPIC_KEY.slice(4, 30));
  });

  it('is byte-identical over two runs', async () => {
    const first = await scanSecrets(['config.ts', 'clean.ts'], { root });
    const second = await scanSecrets(['clean.ts', 'config.ts'], { root });
    expect(stableStringify(second)).toBe(stableStringify(first));
  });
});
