import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { type HttpStep, ProjectConfigSchema, parseTrace } from '@pinpoint/core';
import { launchApp } from '@pinpoint/repair';
import { runSteps } from '@pinpoint/replay';
import { describe, expect, it } from 'vitest';
import { readHttpTests, runHttpTests } from '../src/http-tests';
import { releaseFiles } from '../src/release';
import { crashBugs, tracePath, ZOO, type ZooBug } from '../src/zoo';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const APPS = ['tasks', 'booking', 'notes', 'polls'];
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8');
const traceOf = (bug: ZooBug) => parseTrace(JSON.parse(read(tracePath(bug))));

function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? filesUnder(path) : [path];
  });
}

describe('the zoo registry', () => {
  it('has eleven crash bugs, ShopZero bug 1 among them, each with a session and a trace', () => {
    const crashes = crashBugs();
    expect(crashes).toHaveLength(11);
    expect(crashes.map((b) => `${b.app}-${b.bug}`)).toContain('shopzero-qty-zero-checkout');
    for (const bug of crashes) {
      expect(existsSync(join(ROOT, bug.session ?? '-')), bug.bug).toBe(true);
      const trace = traceOf(bug);
      expect(trace.steps.length, bug.bug).toBeGreaterThanOrEqual(41);
      expect(trace.steps.length, bug.bug).toBeLessThanOrEqual(80);
      expect(trace.failure?.frames[0], bug.bug).toBe(bug.expected?.frame);
      expect(trace.failure, bug.bug).toMatchObject({
        type: bug.expected?.type,
        message: bug.expected?.message,
        route: bug.expected?.route,
        frames: expect.arrayContaining([bug.expected?.frame]),
      });
    }
  });

  it('lists every bug once, with an answer line in its file and in its BUGS.md', () => {
    const names = ZOO.map((b) => `${b.app}-${b.bug}`);
    expect(new Set(names).size).toBe(names.length);
    for (const bug of ZOO) {
      const lines = read(bug.answer.file).split('\n');
      for (const line of bug.answer.lines)
        expect(lines[line - 1], `${bug.bug}:${line}`).toBeTruthy();
      const key = bug.app === 'shopzero' ? 'demo/shopzero/BUGS.md' : `bench/zoo/${bug.app}/BUGS.md`;
      if (bug.app !== 'shopzero') expect(read(key)).toContain(`## ${bug.bug}`);
      expect(read(key)).toContain(bug.answer.file.split('/').at(-1));
    }
  });

  it('every app has a config, 5-10 tests, a BUGS.md and sessions', () => {
    for (const app of APPS) {
      const config = ProjectConfigSchema.parse(
        JSON.parse(read(`bench/zoo/${app}/pinpoint.config.json`)),
      );
      expect(config.app.command.join(' ')).toContain(`bench/zoo/${app}/src/main.ts`);
      const tests = JSON.parse(read(`bench/zoo/${app}/tests.json`)) as unknown[];
      expect(tests.length).toBeGreaterThanOrEqual(5);
      expect(tests.length).toBeLessThanOrEqual(10);
      expect(existsSync(join(ROOT, 'bench', 'zoo', app, 'BUGS.md'))).toBe(true);
    }
  });

  it('no line of a BUGS.md, and no hint word, appears in any src/ file', () => {
    const hint = /\b(bug|bugs|planted|seeded|intentional|deliberate)\b|TODO|FIXME/i;
    for (const app of APPS) {
      const key = read(`bench/zoo/${app}/BUGS.md`)
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.length >= 12);
      for (const file of filesUnder(join(ROOT, 'bench', 'zoo', app, 'src'))) {
        const source = readFileSync(file, 'utf8');
        for (const line of key) expect(source.includes(line), `${file}: ${line}`).toBe(false);
        expect(hint.exec(source)?.[0], file).toBeUndefined();
      }
    }
    for (const file of filesUnder(join(ROOT, 'bench', 'zoo', 'kit', 'src'))) {
      expect(hint.exec(readFileSync(file, 'utf8'))?.[0], file).toBeUndefined();
    }
  });
});

describe('release copies (bench/zoo-release)', () => {
  it('are up to date with their sources (node --import tsx bench/src/release.ts)', async () => {
    const files = await releaseFiles();
    expect(files.size).toBeGreaterThan(20);
    for (const [path, text] of files) expect(read(path), path).toBe(text);
  });
});

describe('each app tests.json passes, buggy and fixed', () => {
  for (const app of APPS) {
    it(app, async () => {
      const dir = join(ROOT, 'bench', 'zoo', app);
      const { startApp } = (await import(pathToFileURL(join(dir, 'src', 'app.ts')).href)) as {
        startApp(o: { testMode: boolean; fixed?: boolean }): Promise<{
          url: string;
          close(): Promise<void>;
        }>;
      };
      const tests = await readHttpTests(dir);
      for (const fixed of [false, true]) {
        const running = await startApp({ testMode: true, fixed });
        try {
          const failed = (await runHttpTests(running.url, tests)).filter((r) => !r.ok);
          expect(failed, `fixed=${fixed}`).toEqual([]);
        } finally {
          await running.close();
        }
      }
    });
  }
});

describe('committed traces replay', () => {
  const byConfig = new Map<string, ZooBug[]>();
  for (const bug of crashBugs())
    byConfig.set(bug.config, [...(byConfig.get(bug.config) ?? []), bug]);

  for (const [configPath, bugs] of byConfig) {
    it(`${bugs[0]?.app}: FAIL with the expected signature, and not with --fixed`, async () => {
      const config = ProjectConfigSchema.parse(JSON.parse(read(configPath)));
      for (const fixed of [false, true]) {
        const command = [...config.app.command, ...(fixed ? ['--fixed'] : [])];
        const app = await launchApp({ ...config.app, command }, ROOT);
        try {
          for (const bug of bugs) {
            const steps = traceOf(bug).steps.filter((s): s is HttpStep => s.kind === 'http');
            await app.target.reset();
            const outcome = await runSteps(steps, app.target, { timeoutMs: 10_000 });
            expect(outcome.completed, `${bug.bug} fixed=${fixed}`).toBe(true);
            if (fixed) {
              expect(outcome.failure, bug.bug).toBeUndefined();
              const last = steps.at(-1)?.id ?? '';
              expect(outcome.statuses[last], bug.bug).toBeLessThan(500);
            } else {
              expect(outcome.failure?.frames[0], bug.bug).toBe(bug.expected?.frame);
              expect(outcome.failure, bug.bug).toMatchObject({
                type: bug.expected?.type,
                message: bug.expected?.message,
                route: bug.expected?.route,
                frames: expect.arrayContaining([bug.expected?.frame]),
              });
            }
          }
        } finally {
          await app.stop();
        }
      }
    }, 120_000);
  }
});
