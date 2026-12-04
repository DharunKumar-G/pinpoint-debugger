import { readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fixedClock } from '@pinpoint/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import popularList from '../data/popular-npm.json';
import {
  checkPackages,
  importedPackages,
  npmRegistryClient,
  type Packument,
  type RegistryClient,
} from '../src/index';

const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const FIXTURES = fileURLToPath(new URL('./fixtures/registry/', import.meta.url));
const AT = Date.parse('2026-12-03T00:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;
const popular = popularList.names;

type Recorded = { packument: Packument | null; weeklyDownloads: number | null };

/** Registry answers recorded from registry.npmjs.org (see fixtures/registry/README.md). */
const fixtureRegistry: RegistryClient = {
  async packument(name) {
    return recorded(name).packument ?? undefined;
  },
  async weeklyDownloads(name) {
    return recorded(name).weeklyDownloads ?? undefined;
  },
};

function recorded(name: string): Recorded {
  const file = join(FIXTURES, `${name.replace('/', '__')}.json`);
  return JSON.parse(readFileSync(file, 'utf8')) as Recorded;
}

const aiDiff = {
  files: ['demo/shopzero/fixtures/ai-diff/slugs.ts'],
  manifests: ['demo/shopzero/fixtures/ai-diff/package.json'],
  root: REPO_ROOT,
};

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'pinpoint-packages-'));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true, maxRetries: 3 });
});

async function sourceFile(name: string, text: string): Promise<string> {
  await writeFile(join(dir, name), text);
  return name;
}

describe('package guard', () => {
  it('flags the hallucinated import and manifest entry', async () => {
    const findings = await checkPackages(aiDiff, fixtureRegistry, {
      clock: fixedClock(AT),
      popular,
    });
    expect(findings.filter((f) => f.severity === 'high').map((f) => [f.file, f.message])).toEqual([
      [
        'demo/shopzero/fixtures/ai-diff/package.json',
        expect.stringMatching(/express-slugify-utils.*never install it$/),
      ],
      [
        'demo/shopzero/fixtures/ai-diff/slugs.ts',
        expect.stringMatching(/express-slugify-utils.*never install it$/),
      ],
    ]);
    const slugs = findings.find((f) => f.file.endsWith('slugs.ts'));
    expect(slugs).toMatchObject({ guard: 'package', line: 1 });
    expect(findings.find((f) => f.file.endsWith('package.json'))?.line).toBe(7);
  });

  it('passes express and zod', async () => {
    const files = ['app.ts', 'auth.ts', 'catalog.ts', 'checkout.ts', 'main.ts'].map(
      (name) => `demo/shopzero/src/${name}`,
    );
    const input = { files, manifests: ['demo/shopzero/package.json'], root: REPO_ROOT };
    expect(await checkPackages(input, fixtureRegistry, { clock: fixedClock(AT), popular })).toEqual(
      [],
    );
    const zod = {
      files: [await sourceFile('schema.ts', "import { z } from 'zod';\n")],
      manifests: [],
      root: dir,
    };
    expect(await checkPackages(zod, fixtureRegistry, { clock: fixedClock(AT), popular })).toEqual(
      [],
    );
  });

  it('suggests the popular name for a typo', async () => {
    const file = await sourceFile('typo.ts', "import express from 'expresss';\n");
    const findings = await checkPackages(
      { files: [file], manifests: [], root: dir },
      fixtureRegistry,
      { clock: fixedClock(AT), popular },
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ severity: 'medium', file: 'typo.ts', line: 1 });
    expect(findings[0]?.message).toContain('did you mean express?');
  });

  it('flags a package created last week', async () => {
    const fresh: RegistryClient = {
      packument: async (name) => ({
        name,
        created: new Date(AT - 7 * DAY).toISOString(),
        latest: '1.0.0',
        repository: 'https://github.com/someone/cart-totals',
        installScripts: false,
      }),
      weeklyDownloads: async () => 5000,
    };
    const file = await sourceFile('fresh.ts', "import { total } from 'cart-totals';\n");
    const findings = await checkPackages({ files: [file], manifests: [], root: dir }, fresh, {
      clock: fixedClock(AT),
      popular,
    });
    expect(findings).toMatchObject([{ severity: 'medium', file: 'fresh.ts' }]);
    expect(findings[0]?.message).toContain('7 days ago');
  });

  it('flags install scripts, few downloads and no repository', async () => {
    const shady: RegistryClient = {
      packument: async (name) => ({
        name,
        created: '2020-01-01T00:00:00.000Z',
        latest: '2.0.0',
        installScripts: true,
      }),
      weeklyDownloads: async () => 12,
    };
    const file = await sourceFile('shady.ts', "import thing from 'left-padder';\n");
    const [finding] = await checkPackages({ files: [file], manifests: [], root: dir }, shady, {
      clock: fixedClock(AT),
      popular,
    });
    expect(finding?.severity).toBe('medium');
    expect(finding?.message).toContain('install script');
    expect(finding?.message).toContain('12 downloads last week');
    expect(finding?.message).toContain('no repository');
  });

  it('caches registry answers for 24 hours', async () => {
    const urls: string[] = [];
    const fakeFetch = (async (url: string | URL | Request) => {
      urls.push(String(url));
      if (String(url).includes('api.npmjs.org')) return Response.json({ downloads: 4321 });
      return Response.json({
        name: 'zod',
        time: { created: '2020-03-07T21:00:00.000Z' },
        'dist-tags': { latest: '4.6.7' },
        repository: { type: 'git', url: 'git+https://github.com/colinhacks/zod.git' },
        versions: { '4.6.7': { scripts: { test: 'vitest' } } },
      });
    }) as typeof fetch;
    const cacheDir = join(dir, 'cache');
    const first = npmRegistryClient({ cacheDir, clock: fixedClock(AT), fetch: fakeFetch });
    expect(await first.packument('zod')).toEqual({
      name: 'zod',
      created: '2020-03-07T21:00:00.000Z',
      latest: '4.6.7',
      repository: 'git+https://github.com/colinhacks/zod.git',
      installScripts: false,
    });
    expect(await first.weeklyDownloads('zod')).toBe(4321);
    await first.packument('zod');
    const later = npmRegistryClient({
      cacheDir,
      clock: fixedClock(AT + 23 * 60 * 60 * 1000),
      fetch: fakeFetch,
    });
    await later.packument('zod');
    expect(urls).toHaveLength(2);
    const expired = npmRegistryClient({
      cacheDir,
      clock: fixedClock(AT + 25 * 60 * 60 * 1000),
      fetch: fakeFetch,
    });
    await expired.packument('zod');
    expect(urls).toHaveLength(3);
    expect(urls[0]).toBe('https://registry.npmjs.org/zod');
  });

  it('treats an unpublished package as missing (its time.unpublished is an object)', async () => {
    const unpublished = (async () =>
      Response.json({
        name: 'gone-pkg',
        time: {
          created: '2019-01-01T00:00:00.000Z',
          modified: '2020-01-01T00:00:00.000Z',
          unpublished: { time: '2020-01-01T00:00:00.000Z', versions: ['1.0.0'] },
        },
      })) as typeof fetch;
    const client = npmRegistryClient({
      cacheDir: join(dir, 'cache-unpublished'),
      clock: fixedClock(AT),
      fetch: unpublished,
    });
    expect(await client.packument('gone-pkg')).toBeUndefined();
  });

  it('remembers that a package does not exist', async () => {
    let calls = 0;
    const notFound = (async () => {
      calls += 1;
      return new Response('{"error":"Not found"}', { status: 404 });
    }) as typeof fetch;
    const client = npmRegistryClient({
      cacheDir: join(dir, 'cache-404'),
      clock: fixedClock(AT),
      fetch: notFound,
    });
    expect(await client.packument('@made-up/thing')).toBeUndefined();
    expect(await client.packument('@made-up/thing')).toBeUndefined();
    expect(calls).toBe(1);
  });

  it('reads package names from imports, skipping built-ins, relative paths and Pinpoint', async () => {
    const file = await sourceFile(
      'imports.ts',
      [
        "import fs from 'node:fs';",
        "import path from 'path';",
        "import { a } from './local';",
        "import { core } from '@pinpoint/core';",
        "import { thing } from '@scope/pkg/sub/path';",
        "export { x } from 'lodash/fp';",
        "const lazy = await import('dayjs');",
        "const old = require('left-pad');",
        "import type { Foo } from 'some-types';",
      ].join('\n'),
    );
    expect(await importedPackages([file], dir)).toEqual([
      { name: '@scope/pkg', file: 'imports.ts', line: 5 },
      { name: 'lodash', file: 'imports.ts', line: 6 },
      { name: 'dayjs', file: 'imports.ts', line: 7 },
      { name: 'left-pad', file: 'imports.ts', line: 8 },
      { name: 'some-types', file: 'imports.ts', line: 9 },
    ]);
  });
});
