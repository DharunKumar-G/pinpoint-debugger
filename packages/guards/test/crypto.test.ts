import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { FindingSchema, stableStringify } from '@pinpoint/core';
import { describe, expect, it } from 'vitest';
import { CRYPTO_RULES, cryptoRules, scanSecrets } from '../src/index';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const INSECURE = 'packages/guards/test/fixtures/crypto/insecure.ts';
const SECURE = 'packages/guards/test/fixtures/crypto/secure.ts';

/** `line -> rule` from the fixture's `// expect: <rule>` markers. */
async function expected(file: string): Promise<string[]> {
  const text = await readFile(`${ROOT}${file}`, 'utf8');
  return text
    .split('\n')
    .flatMap((line, index) => {
      const match = /\/\/ expect: ([a-z-]+)/.exec(line);
      return match ? [`${index + 1} ${match[1]}`] : [];
    })
    .filter((entry) => !entry.startsWith('1 ')); // the header comment explains the markers
}

describe('cryptoRules', () => {
  it('fires each rule exactly on its marked line, with the rule severity', async () => {
    const findings = await cryptoRules([INSECURE], { root: ROOT });
    for (const finding of findings) FindingSchema.parse(finding);
    expect(findings.map((f) => `${f.line} ${f.proof?.rule}`)).toEqual(await expected(INSECURE));
    for (const finding of findings) {
      const rule = finding.proof?.rule as keyof typeof CRYPTO_RULES;
      expect(finding).toMatchObject({
        guard: 'crypto',
        file: INSECURE,
        severity: CRYPTO_RULES[rule].severity,
      });
      expect(finding.id).toBe(`crypto:${rule}:${INSECURE}:${finding.line}`);
    }
  });

  it('gives no finding for the safe versions of the same code', async () => {
    expect(await cryptoRules([SECURE], { root: ROOT })).toEqual([]);
  });

  it('rates the rules as the plan does', () => {
    expect(
      Object.fromEntries(Object.entries(CRYPTO_RULES).map(([id, rule]) => [id, rule.severity])),
    ).toEqual({
      'ecb-mode': 'high',
      'jwt-literal-secret': 'high',
      'math-random-token': 'high',
      'rsa-key-size': 'high',
      'static-iv': 'medium',
      'tls-verify-off': 'high',
      'weak-hash': 'low',
      'weak-password-hash': 'high',
    });
  });

  it('is sorted and byte-identical over two runs', async () => {
    const first = await cryptoRules([SECURE, INSECURE], { root: ROOT });
    const second = await cryptoRules([INSECURE, SECURE], { root: ROOT });
    expect(stableStringify(second)).toBe(stableStringify(first));
    const keys = first.map((f) => `${f.file}:${String(f.line).padStart(5, '0')}`);
    expect(keys).toEqual([...keys].sort());
  });
});

describe('ShopZero', () => {
  const SOURCES = [
    'app.ts',
    'account.ts',
    'auth.ts',
    'catalog.ts',
    'checkout.ts',
    'errors.ts',
    'main.ts',
    'shipping.ts',
    'store.ts',
  ].map((name) => `demo/shopzero/src/${name}`);

  it('has one crypto finding: the Math.random reset token', async () => {
    const findings = await cryptoRules(SOURCES, { root: ROOT });
    expect(findings.map((f) => [f.file, f.proof?.rule, f.severity])).toEqual([
      ['demo/shopzero/src/account.ts', 'math-random-token', 'high'],
    ]);
  });

  it('has no hard-coded secrets', async () => {
    expect(await scanSecrets(SOURCES, { root: ROOT })).toEqual([]);
  });
});
