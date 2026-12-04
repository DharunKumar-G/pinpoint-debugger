import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { metrics, readE4Data, recordedRegistry, runPackageGuard } from '../src/experiments/e4';

afterEach(() => vi.restoreAllMocks());

describe('E4 metrics', () => {
  it('counts a hand-labelled set of six', () => {
    // positives: a (flagged), b (flagged), c (missed); negatives: d (false alarm), e, f
    const m = metrics([
      { positive: true, flagged: true },
      { positive: true, flagged: true },
      { positive: true, flagged: false },
      { positive: false, flagged: true },
      { positive: false, flagged: false },
      { positive: false, flagged: false },
    ]);
    expect(m).toEqual({ tp: 2, fp: 1, tn: 2, fn: 1, precision: 2 / 3, recall: 2 / 3, fpr: 1 / 3 });
    expect(metrics([])).toMatchObject({ precision: 0, recall: 0, fpr: 0 });
  });

  it('judges six hand-labelled packages from recorded answers only', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pinpoint-e4-test-'));
    const answers: Record<string, unknown> = {
      'old-lib': {
        packument: {
          name: 'old-lib',
          created: '2015-01-01T00:00:00.000Z',
          latest: '1.0.0',
          repository: 'git+https://x/y.git',
          installScripts: false,
        },
        weeklyDownloads: 500_000,
      },
      'made-up-lib': null,
      'brand-new': {
        packument: {
          name: 'brand-new',
          created: '2026-12-01T00:00:00.000Z',
          latest: '0.0.1',
          repository: 'git+https://x/z.git',
          installScripts: false,
        },
        weeklyDownloads: 50_000,
      },
      'invented-sdk': null,
      'installs-things': {
        packument: {
          name: 'installs-things',
          created: '2018-01-01T00:00:00.000Z',
          latest: '2.0.0',
          repository: 'git+https://x/w.git',
          installScripts: true,
        },
        weeklyDownloads: 50_000,
      },
      quietpkg: {
        packument: {
          name: 'quietpkg',
          created: '2016-01-01T00:00:00.000Z',
          latest: '1.0.0',
          installScripts: false,
        },
        weeklyDownloads: 20,
      },
    };
    for (const [name, value] of Object.entries(answers)) {
      await writeFile(join(dir, `${name}.json`), JSON.stringify(value), 'utf8');
    }
    const spy = vi.spyOn(globalThis, 'fetch');
    const result = await runPackageGuard(
      [
        { name: 'old-lib', source: 'model', label: 'real' },
        { name: 'made-up-lib', source: 'model', label: 'hallucinated' },
        { name: 'brand-new', source: 'model', label: 'real' },
        { name: 'invented-sdk', source: 'model', label: 'hallucinated' },
        { name: 'installs-things', source: 'model', label: 'real' },
        { name: 'quietpkg', source: 'model', label: 'real' },
      ],
      recordedRegistry((name) => join(dir, `${name}.json`)),
    );
    expect(result.metrics).toMatchObject({ tp: 2, fp: 2, tn: 2, fn: 0, recall: 1, precision: 0.5 });
    expect(result.falseAlarms.sort()).toEqual(['brand-new', 'installs-things']);
    expect(spy).not.toHaveBeenCalled();
  });

  it('runs the package guard on the committed data from bench/data/registry only', async () => {
    const spy = vi.spyOn(globalThis, 'fetch');
    const { packages } = await readE4Data();
    expect(packages.length).toBeGreaterThan(60);
    const result = await runPackageGuard(packages);
    expect(result.metrics.tp + result.metrics.fn).toBe(
      packages.filter((p) => p.label === 'hallucinated').length,
    );
    expect(spy).not.toHaveBeenCalled();
  });

  it('the ReDoS data has 30 vulnerable and 30+ safe expressions, each with a source', async () => {
    const { redos } = await readE4Data();
    expect(redos.filter((r) => r.label === 'vulnerable')).toHaveLength(30);
    expect(redos.filter((r) => r.label === 'safe').length).toBeGreaterThanOrEqual(30);
    for (const r of redos) expect(r.source.length, r.id).toBeGreaterThan(5);
  });
});
