// pnpm bench [--only e1,e2,e3,e4] [--bug <app>/<bug>]... [--results <dir>] [--record]
// Model calls replay from bench/cassettes/; --record calls the model for answers not recorded yet.
import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { bugName, REPO_ROOT } from './apps';
import { type E1Result, e1Charts, e1Table, runE1 } from './experiments/e1';
import { type E2Result, e2Charts, e2Table, runE2 } from './experiments/e2';
import { type E3Result, e3Charts, e3Table, runE3 } from './experiments/e3';
import { type E4Result, e4Charts, e4Table, runE4 } from './experiments/e4';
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

const E3: Experiment<E3Result> = {
  id: 'e3',
  title: 'E3: repair',
  about:
    'Whether a model finds a fix that passes all eight gates, per crash, model (claude-haiku-5-5, claude-opus-5-5) and setting. raw: one call with the app’s source files and the server log of the failing session, no case evidence. single: one call with Pinpoint’s evidence (minimal recipe, ranked lines with code, values, findings). best-of-n: up to 4 more drafts. rsa: then Verified RSA (N = 4, K = 2, T = 2). The ladder stops at the first all-green patch, so a cell shows the calls it took. The apps are release copies without the fixed-mode branches (`bench/zoo-release`). Model replies replay from `bench/cassettes/e3.json`, gate reports from `bench/cassettes/e3-gates.json`; each recording run allows up to 200 model calls. Model credit ran out during recording. The denominator for each model counts only its completed cases.',
  table: e3Table,
  charts: e3Charts,
};

const E4: Experiment<E4Result> = {
  id: 'e4',
  title: 'E4: guards',
  about:
    'Precision, recall and false-positive rate of two guards on labelled data. Package guard: 103 npm names, 40 from the popular list (every 25th) and 63 that claude-haiku-5-5 suggested for 20 niche Node.js tasks (`bench/src/e4-data.ts`, cassette `bench/cassettes/e4.json`); a name is hallucinated when the npm registry had no installable package of that name on 2026-12-04 (answers recorded in `bench/data/registry/`; the run never touches the network). A finding of severity medium or high counts as flagged. With 4 hallucinated names, recall rests on very few cases. ReDoS guard: 30 vulnerable and 32 safe expressions (`bench/data/redos.json`): the vulnerable and fixed releases of 10 npm packages with ReDoS advisories, OWASP’s examples, and constructed shapes; every label agrees with an independent timing check (`bench/src/redos-oracle.ts`). Its verdicts rest on timing, so a much slower machine may differ.',
  table: e4Table,
  charts: e4Charts,
};

export const RUNNERS: Runner[] = [
  { exp: E1 as Experiment<unknown>, run: (bugs) => runE1(bugs), bugs: crashBugs },
  {
    exp: E2 as Experiment<unknown>,
    run: (bugs, ctx) => runE2(bugs, { cassette: ctx.record ? 'auto' : 'replay' }),
    bugs: crashBugs,
  },
  {
    exp: E3 as Experiment<unknown>,
    run: (bugs, ctx) => runE3(bugs, { cassette: ctx.record ? 'auto' : 'replay' }),
    bugs: crashBugs,
  },
  // Not per bug: --bug leaves it as it is.
  { exp: E4 as Experiment<unknown>, run: () => runE4(), bugs: () => [] },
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
    if (values.bug !== undefined && bugs.length === 0) continue;
    console.log(`${runner.exp.id}${bugs.length > 0 ? `: ${bugs.length} bugs` : ''}`);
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
