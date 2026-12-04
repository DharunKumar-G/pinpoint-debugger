// E2: how well each variant points at the faulty line of every zoo crash.
//   a: the app's own tests (all passing) plus the recorded failing session, plain Ochiai
//   b: the shrink runs, plain Ochiai
//   c: Pinpoint's full ranking (crash stack, crash line, Ochiai, guards as a tie-break)
//   d: a model given every source file and the failure signature, asked for five file:line suspects
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  type FailureSignature,
  type HttpStep,
  type LineHits,
  type RunRecord,
  SpectrumRowSchema,
} from '@pinpoint/core';
import {
  buildSpectrum,
  coverageProbe,
  localizeCase,
  startCoverage,
  takeCoverage,
} from '@pinpoint/localize';
import {
  type CassetteMode,
  type ModelProvider,
  providerFromSpec,
  withCassette,
} from '@pinpoint/repair';
import { runSteps } from '@pinpoint/replay';
import { shrinkCase } from '@pinpoint/shrink';
import { z } from 'zod';
import { bugName, committedTrace, REPO_ROOT, removeDir, scratchCase, withApp } from '../apps';
import { barChart } from '../chart';
import { readHttpTests, runHttpTests } from '../http-tests';
import { compactView } from '../model-view';
import {
  appExecutableLines,
  appSources,
  groupBy,
  parseSuspects,
  type Ranking,
  type Score,
  score,
} from '../scoring';
import type { ZooBug } from '../zoo';

export const VARIANTS = ['a', 'b', 'c', 'd'] as const;
export type Variant = (typeof VARIANTS)[number];
export const VARIANT_NAMES: Record<Variant, string> = {
  a: 'a: app tests + session, Ochiai',
  b: 'b: shrink runs, Ochiai',
  c: 'c: Pinpoint',
  d: 'd: model, source only',
};
export type E2Row = { executable: number } & Record<Variant, Score>;
export type E2Result = Record<string, E2Row>;

export const E2_CASSETTE = join(REPO_ROOT, 'bench', 'cassettes', 'e2.json');
export const E2_MODEL = 'claude-code:claude-opus-5-5';

export type E2Options = { provider?: ModelProvider; cassette?: CassetteMode };

/** Plain Ochiai: highest score first, equal scores tied. */
export function ochiaiRanking(
  rows: readonly { file: string; line: number; ochiai: number }[],
): Ranking {
  const sorted = [...rows].sort(
    (x, y) => y.ochiai - x.ochiai || x.file.localeCompare(y.file) || x.line - y.line,
  );
  return groupBy(sorted, (r) => r.ochiai.toFixed(12)).map((g) =>
    g.map(({ file, line }) => ({ file, line })),
  );
}

async function variantA(
  bug: ZooBug,
  target: Parameters<typeof startCoverage>[0],
): Promise<Ranking> {
  const dir = bug.app === 'shopzero' ? 'bench/zoo/shopzero' : `bench/zoo/${bug.app}`;
  const tests = await readHttpTests(join(REPO_ROOT, dir));
  const runs: RunRecord[] = [];
  const hits = new Map<string, LineHits>();
  for (const [i, test] of tests.entries()) {
    await startCoverage(target);
    const [result] = await runHttpTests(target.baseUrl, [test]);
    const id = `t${String(i + 1).padStart(2, '0')}`;
    hits.set(id, await takeCoverage(target));
    runs.push({ id, stepIds: [], verdict: result?.ok ? 'PASS' : 'FAIL', durationMs: 0 });
  }
  const steps = (await committedTrace(bug)).steps.filter((s): s is HttpStep => s.kind === 'http');
  await target.reset();
  await startCoverage(target);
  const outcome = await runSteps(steps, target, { timeoutMs: 10_000 });
  hits.set('session', await takeCoverage(target));
  runs.push({
    id: 'session',
    stepIds: steps.map((s) => s.id),
    verdict: outcome.failure === undefined ? 'PASS' : 'FAIL',
    durationMs: 0,
  });
  return ochiaiRanking(buildSpectrum(runs, hits));
}

async function variantsBC(
  bug: ZooBug,
  target: Parameters<typeof startCoverage>[0],
): Promise<{ b: Ranking; c: Ranking }> {
  const { dir, handle } = await scratchCase(bug);
  try {
    await shrinkCase(handle, target, {
      mode: 'http',
      timeoutMs: 10_000,
      coverage: coverageProbe(target),
    });
    const ranked = await localizeCase(handle, { root: REPO_ROOT, target });
    const rows = await handle.read('spectrum.json', z.array(SpectrumRowSchema));
    // Lines Pinpoint cannot order (same stack place, crash place and score) count as tied.
    const key = (r: (typeof ranked)[number]) =>
      [
        r.score.toFixed(12),
        ...r.reasons.filter(
          (x) => x.startsWith('on the crash stack') || x.startsWith('crash line'),
        ),
      ].join('|');
    return {
      b: ochiaiRanking(rows),
      c: groupBy(ranked, key).map((g) => g.map(({ file, line }) => ({ file, line }))),
    };
  } finally {
    await removeDir(dir);
  }
}

export const E2_SYSTEM =
  'You are an experienced engineer debugging a Node.js web app. You read code carefully and answer only in the format asked for.';

/** The app's files as the model sees them (`compactView`), with each view line's file line. */
async function e2Views(bug: ZooBug): Promise<Map<string, { lines: string[]; original: number[] }>> {
  const views = new Map<string, { lines: string[]; original: number[] }>();
  for (const file of await appSources(bug)) {
    views.set(file, compactView(await readFile(join(REPO_ROOT, file), 'utf8'), file));
  }
  return views;
}

/**
 * Variant d's prompt: the app's source files as they run without --fixed (`compactView`), with
 * line numbers, and the failure signature.
 */
export async function e2Prompt(bug: ZooBug, failure: FailureSignature): Promise<string> {
  const parts = ['These are all the source files of a web app, with line numbers.', ''];
  for (const [file, { lines }] of await e2Views(bug)) {
    parts.push(`=== ${file} ===`, ...lines.map((l, i) => `${String(i + 1).padStart(4)}| ${l}`), '');
  }
  parts.push(
    'A request to the app failed with this error on the server:',
    `${failure.type ?? failure.kind}: ${failure.message}`,
    `route: ${failure.route}`,
    `stack (innermost first): ${failure.frames.join(' <- ') || '(none)'}`,
    '',
    'Which lines most likely hold the fault that has to be fixed? Answer with exactly five lines, most likely first, each written as path:line with a path from above, and nothing else.',
  );
  return parts.join('\n');
}

async function variantD(bug: ZooBug, provider: ModelProvider): Promise<Ranking> {
  const failure = (await committedTrace(bug)).failure;
  if (failure === undefined) return [];
  const reply = await provider.complete({
    system: E2_SYSTEM,
    messages: [{ role: 'user', content: await e2Prompt(bug, failure) }],
    maxTokens: 400,
  });
  const views = await e2Views(bug);
  // A bare or partial path ("polls.ts") counts when exactly one app file ends with it. View lines
  // go back to file lines; anything else stays as given and does not match.
  const files = [...views.keys()];
  const resolve = (file: string) => {
    if (views.has(file)) return file;
    const matches = files.filter((f) => f.endsWith(`/${file}`));
    return matches.length === 1 ? (matches[0] as string) : file;
  };
  return parseSuspects(reply)
    .slice(0, 5)
    .map((l) => {
      const file = resolve(l.file);
      return [{ file, line: views.get(file)?.original[l.line - 1] ?? -l.line }];
    });
}

export async function runE2(bugs: readonly ZooBug[], opts: E2Options = {}): Promise<E2Result> {
  const provider =
    opts.provider ??
    withCassette(providerFromSpec(E2_MODEL), E2_CASSETTE, opts.cassette ?? 'replay');
  const result: E2Result = {};
  for (const bug of bugs) {
    const executable = await appExecutableLines(bug);
    const rankings = await withApp(bug, async (app) => ({
      a: await variantA(bug, app.target),
      ...(await variantsBC(bug, app.target)),
    }));
    const d = await variantD(bug, provider);
    const all: Record<Variant, Ranking> = { ...rankings, d };
    result[bugName(bug)] = {
      executable,
      ...(Object.fromEntries(
        VARIANTS.map((v) => [v, score(all[v], bug.answer, executable)]),
      ) as Record<Variant, Score>),
    };
  }
  return result;
}

export function e2Summary(
  result: E2Result,
): Record<Variant, { top1: number; top5: number; meanExam: number }> {
  const rows = Object.values(result);
  return Object.fromEntries(
    VARIANTS.map((v) => [
      v,
      {
        top1: rows.filter((r) => r[v].top1).length,
        top5: rows.filter((r) => r[v].top5).length,
        meanExam: rows.length === 0 ? 0 : rows.reduce((sum, r) => sum + r[v].exam, 0) / rows.length,
      },
    ]),
  ) as Record<Variant, { top1: number; top5: number; meanExam: number }>;
}

export function e2Charts(result: E2Result): Record<string, string> {
  const summary = e2Summary(result);
  const names = Object.keys(result).sort();
  return {
    'e2-hits.svg': barChart({
      title: `E2: crashes with the faulty line ranked first and in the top 5 (of ${names.length})`,
      unit: 'bugs',
      series: [
        {
          name: 'top 1',
          values: VARIANTS.map((v) => ({ label: VARIANT_NAMES[v], value: summary[v].top1 })),
        },
        {
          name: 'top 5',
          values: VARIANTS.map((v) => ({ label: VARIANT_NAMES[v], value: summary[v].top5 })),
        },
      ],
    }),
    'e2-exam.svg': barChart({
      title:
        'E2: EXAM per bug, share of executable lines read before the faulty one (lower is better)',
      unit: '% of executable lines',
      series: VARIANTS.map((v) => ({
        name: VARIANT_NAMES[v],
        values: names.map((label) => ({
          label,
          value: Math.round((result[label] as E2Row)[v].exam * 1000) / 10,
        })),
      })),
    }),
  };
}

export function e2Table(result: E2Result): string {
  const cell = (s: Score) => (s.rank === null ? 'not found' : String(s.rank));
  const rows = Object.keys(result)
    .sort()
    .map((name) => {
      const r = result[name] as E2Row;
      return `| ${name} | ${r.executable} | ${VARIANTS.map((v) => cell(r[v])).join(' | ')} |`;
    });
  const summary = e2Summary(result);
  const line = (label: string, f: (v: Variant) => string) =>
    `| **${label}** | | ${VARIANTS.map(f).join(' | ')} |`;
  return [
    `| Bug | Executable lines | ${VARIANTS.map((v) => VARIANT_NAMES[v]).join(' | ')} |`,
    `| --- | ---: | ${VARIANTS.map(() => '---:').join(' | ')} |`,
    ...rows,
    line('Top 1', (v) => String(summary[v].top1)),
    line('Top 5', (v) => String(summary[v].top5)),
    line('Mean EXAM', (v) => `${(summary[v].meanExam * 100).toFixed(1)} %`),
  ].join('\n');
}
