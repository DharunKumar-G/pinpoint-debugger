// pnpm bench [--only e1,e2,e3,e4] [--bug <app>/<bug>]... [--results <dir>] [--record]
// Model calls replay from bench/cassettes/; --record calls the model for answers not recorded yet.
import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { bugName, REPO_ROOT } from './apps';
import { type E1Result, e1Charts, e1Table, runE1 } from './experiments/e1';
import { type E2Result, e2Charts, e2Table, runE2 } from './experiments/e2';
import { type Experiment, readResult, writeReadme, writeResult } from './results';
import { crashBugs, type ZooBug } from './zoo';

type Runner = {
  exp: Experiment<unknown>;
  run(bugs: readonly ZooBug[], ctx: { record: boolean }): Promise<Record<string, unknown>>;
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

const E2: Experiment<E2Result> = {
  id: 'e2',
  title: 'E2: localization',
  about:
    'Where each variant ranks the faulty line of every crash (the rank counts tied lines against the ranking; EXAM is that rank over the app’s executable statement lines). a: the app’s own passing HTTP tests plus the recorded failing session, plain Ochiai. b: the shrink runs, plain Ochiai. c: Pinpoint’s ranking (crash stack, crash line, Ochiai, guards as a tie-break). d: claude-opus-5-5 given every source file and the failure signature, asked for five file:line suspects (cassette `bench/cassettes/e2.json`). The model sees the code as it runs without `--fixed`: the fixed-mode branches, flags and the lines they leave empty are cut, and its line numbers are mapped back to the files; a bare file name counts when one app file ends with it.',
  table: e2Table,
  charts: e2Charts,
};

export const RUNNERS: Runner[] = [
  { exp: E1 as Experiment<unknown>, run: (bugs) => runE1(bugs), bugs: crashBugs },
  {
    exp: E2 as Experiment<unknown>,
    run: (bugs, ctx) => runE2(bugs, { cassette: ctx.record ? 'auto' : 'replay' }),
    bugs: crashBugs,
  },
];

export async function main(argv: string[]): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    options: {
      only: { type: 'string' },
      bug: { type: 'string', multiple: true },
      results: { type: 'string', default: join(REPO_ROOT, 'bench', 'results') },
      record: { type: 'boolean', default: false },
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
    const fresh = await runner.run(bugs, { record: values.record });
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
