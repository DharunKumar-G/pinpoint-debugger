// pnpm bench [--only e1,e2,e3,e4] [--bug <app>/<bug>]... [--results <dir>]
import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { bugName, REPO_ROOT } from './apps';
import { type E1Result, e1Charts, e1Table, runE1 } from './experiments/e1';
import { type Experiment, readResult, writeReadme, writeResult } from './results';
import { crashBugs, type ZooBug } from './zoo';

type Runner = {
  exp: Experiment<unknown>;
  run(bugs: readonly ZooBug[]): Promise<Record<string, unknown>>;
  bugs(): ZooBug[];
};

const E1: Experiment<E1Result> = {
  id: 'e1',
  title: 'E1: shrinking',
  about:
    'Each crash bug’s recorded session is replayed against its app and shrunk (delta debugging over the HTTP steps, then the values). Recorded steps against the minimal recipe, and the replays it took.',
  table: e1Table,
  charts: e1Charts,
};

export const RUNNERS: Runner[] = [{ exp: E1 as Experiment<unknown>, run: runE1, bugs: crashBugs }];

export async function main(argv: string[]): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    options: {
      only: { type: 'string' },
      bug: { type: 'string', multiple: true },
      results: { type: 'string', default: join(REPO_ROOT, 'bench', 'results') },
    },
  });
  const only = values.only?.split(',').map((s) => s.trim()) ?? RUNNERS.map((r) => r.exp.id);
  const unknown = only.filter((id) => !RUNNERS.some((r) => r.exp.id === id));
  if (unknown.length > 0) {
    console.error(
      `unknown experiment ${unknown.join(', ')}; choose from ${RUNNERS.map((r) => r.exp.id).join(', ')}`,
    );
    return 2;
  }
  const dir = resolve(values.results);
  await mkdir(dir, { recursive: true });
  for (const runner of RUNNERS.filter((r) => only.includes(r.exp.id))) {
    const bugs = runner
      .bugs()
      .filter((b) => values.bug === undefined || values.bug.includes(bugName(b)));
    console.log(`${runner.exp.id}: ${bugs.length} bugs`);
    const fresh = await runner.run(bugs);
    // A run on some bugs updates their rows and keeps the others.
    const merged =
      values.bug === undefined
        ? fresh
        : { ...((await readResult<Record<string, unknown>>(dir, runner.exp.id)) ?? {}), ...fresh };
    await writeResult(dir, runner.exp, merged);
  }
  await writeReadme(
    dir,
    RUNNERS.map((r) => r.exp),
  );
  console.log(`results in ${dir}`);
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.exitCode = await main(process.argv.slice(2));
}
