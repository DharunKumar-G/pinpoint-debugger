import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { writeJson } from '@pinpoint/core';

/** One experiment as the harness and the README see it. */
export type Experiment<R> = {
  id: string;
  title: string;
  /** What it measures and how, in a sentence or two. */
  about: string;
  table(result: R): string;
  charts(result: R): Record<string, string>;
};

export async function readResult<R>(dir: string, id: string): Promise<R | undefined> {
  try {
    return JSON.parse(await readFile(join(dir, `${id}.json`), 'utf8')) as R;
  } catch {
    return undefined;
  }
}

/** Writes `<id>.json` (sorted keys) and the experiment's charts. */
export async function writeResult<R>(dir: string, exp: Experiment<R>, result: R): Promise<void> {
  await writeJson(join(dir, `${exp.id}.json`), result);
  for (const [name, svg] of Object.entries(exp.charts(result))) {
    await writeFile(join(dir, name), svg, 'utf8');
  }
}

/** README.md for the results folder: one section per experiment that has a result. */
export async function writeReadme(
  dir: string,
  experiments: readonly Experiment<unknown>[],
): Promise<void> {
  const parts = [
    '# Benchmark results',
    '',
    'Written by `pnpm bench` from the bug zoo (`bench/zoo/`, `bench/src/zoo.ts`). Every number below is also in the JSON file next to it; the charts show the same numbers.',
  ];
  for (const exp of experiments) {
    const result = await readResult(dir, exp.id);
    if (result === undefined) continue;
    parts.push('', `## ${exp.title}`, '', exp.about, '', exp.table(result));
    for (const name of Object.keys(exp.charts(result))) {
      parts.push('', `![${exp.title}: ${name.replace(/\.svg$/, '')}](${name})`);
    }
  }
  await writeFile(join(dir, 'README.md'), `${parts.join('\n')}\n`, 'utf8');
}
