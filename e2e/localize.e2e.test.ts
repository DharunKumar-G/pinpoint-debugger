// Gate M2 (AI off): for the quantity-0 bug, recorded in a real tsx process, the faulty function
// ranks first and its crash line is rank 1 (Phase 4: it was 5th of 10 tied lines); the login regex is flagged with a super-linear
// timing curve; the hallucinated import and API calls are flagged. Nothing here uses @pinpoint/llm.
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type CaseHandle, fixedClock, openCaseStore, seededRng } from '@pinpoint/core';
import {
  checkApis,
  checkPackages,
  checkRedos,
  classifyCurve,
  loadPopularNpm,
  type Packument,
  type RegistryClient,
  type TimingCurve,
} from '@pinpoint/guards';
import { coverageProbe, localizeCase } from '@pinpoint/localize';
import { httpTarget } from '@pinpoint/replay';
import { shrinkCase } from '@pinpoint/shrink';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type ShopZeroProcess, startShopZeroProcess } from './helpers/app-process';
import { scriptedHttpSession } from './helpers/session';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));
const CHECKOUT = 'demo/shopzero/src/checkout.ts';
const REDUCE_LINE =
  readFileSync(join(REPO_ROOT, CHECKOUT), 'utf8')
    .split(/\r?\n/)
    .findIndex((line) => line.includes('billable.reduce((a, b)')) + 1;
const AI_DIFF = {
  files: ['demo/shopzero/fixtures/ai-diff/orders.ts', 'demo/shopzero/fixtures/ai-diff/slugs.ts'],
  manifests: ['demo/shopzero/fixtures/ai-diff/package.json'],
  root: REPO_ROOT,
};
const AT = Date.parse('2026-12-03T00:00:00.000Z');
const REGISTRY_FIXTURES = join(REPO_ROOT, 'packages', 'guards', 'test', 'fixtures', 'registry');

/** Registry answers recorded from npm (packages/guards/test/fixtures/registry); no network. */
const fixtureRegistry: RegistryClient = {
  packument: async (name) => recorded(name).packument ?? undefined,
  weeklyDownloads: async (name) => recorded(name).weeklyDownloads ?? undefined,
};

function recorded(name: string): { packument: Packument | null; weeklyDownloads: number | null } {
  return JSON.parse(
    readFileSync(join(REGISTRY_FIXTURES, `${name.replace('/', '__')}.json`), 'utf8'),
  );
}

async function shopZeroSources(): Promise<string[]> {
  const dir = join(REPO_ROOT, 'demo', 'shopzero', 'src');
  return (await readdir(dir))
    .filter((name) => name.endsWith('.ts'))
    .map((name) => `demo/shopzero/src/${name}`);
}

describe('gate M2: localize and guards', () => {
  let casesDir: string;
  let app: ShopZeroProcess;

  beforeEach(async () => {
    const tmp = join(REPO_ROOT, '.pinpoint', 'e2e-tmp');
    await mkdir(tmp, { recursive: true });
    casesDir = await mkdtemp(join(tmp, 'localize-'));
    app = await startShopZeroProcess({ casesDir });
  });
  afterEach(async () => {
    await app.stop();
    await rm(casesDir, { recursive: true, force: true, maxRetries: 3 });
  });

  async function onlyCase(): Promise<CaseHandle> {
    const store = openCaseStore(casesDir);
    const list = await store.list();
    expect(list).toHaveLength(1);
    return store.get(list[0]?.id ?? '');
  }

  it('M2 (localize): the faulty function ranks first and the faulty line is rank 1 in it', async () => {
    const requests = await scriptedHttpSession(app.url, 'e2e-localize', seededRng(7), 60);
    const handle = await onlyCase();
    const target = httpTarget(app.url);
    await shrinkCase(handle, target, { coverage: coverageProbe(target) });
    const ranked = await localizeCase(handle, { root: REPO_ROOT, target });
    expect(ranked[0]).toMatchObject({ file: CHECKOUT, fn: 'checkout', line: REDUCE_LINE });
    const top5 = ranked.slice(0, 5);
    expect(top5.some((r) => r.file === CHECKOUT && r.line === REDUCE_LINE)).toBe(true);
    const reduceRank = ranked.findIndex((r) => r.file === CHECKOUT && r.line === REDUCE_LINE) + 1;
    console.info(
      `M2 localize: ${requests} requests -> top ${ranked[0]?.fn} (${ranked[0]?.file}:${ranked[0]?.line}), reduce line at rank ${reduceRank}`,
    );
  });

  it('M2 (guards): the login regex is super-linear; the hallucinated import and API call are flagged', async () => {
    const [redos, ...moreRedos] = await checkRedos(await shopZeroSources(), REPO_ROOT);
    expect(moreRedos).toEqual([]);
    expect(redos).toMatchObject({
      guard: 'redos',
      file: 'demo/shopzero/src/auth.ts',
      severity: 'high',
    });
    expect(classifyCurve(redos?.proof?.curve as TimingCurve)).toBe('super-linear');
    const packages = await checkPackages(AI_DIFF, fixtureRegistry, {
      clock: fixedClock(AT),
      popular: await loadPopularNpm(),
    });
    expect(packages).toContainEqual(
      expect.objectContaining({
        severity: 'high',
        file: 'demo/shopzero/fixtures/ai-diff/slugs.ts',
      }),
    );
    expect(packages).toContainEqual(
      expect.objectContaining({
        severity: 'high',
        file: 'demo/shopzero/fixtures/ai-diff/package.json',
      }),
    );
    const apis = await checkApis(AI_DIFF.files, { root: REPO_ROOT });
    expect(apis.map((finding) => [finding.file, finding.line])).toEqual([
      ['demo/shopzero/fixtures/ai-diff/orders.ts', 8],
      ['demo/shopzero/fixtures/ai-diff/orders.ts', 16],
    ]);
    console.info(`M2 guards: redos curve ${JSON.stringify(redos?.proof?.curve)}`);
  });

  it('AI stays off: no package on this path depends on @pinpoint/llm', () => {
    for (const name of [
      'core',
      'recorder',
      'replay',
      'shrink',
      'localize',
      'guards',
      'cli',
      'vscode',
      'dashboard',
    ]) {
      const manifest = readFileSync(join(REPO_ROOT, 'packages', name, 'package.json'), 'utf8');
      expect(manifest, name).not.toContain('@pinpoint/llm');
    }
  });
});
