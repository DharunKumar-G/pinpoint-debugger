// E4: precision, recall and false-positive rate of two guards on labelled data.
//   package guard: bench/data/packages.json, judged against the registry answers recorded in
//     bench/data/registry/ (never the network); a finding of severity medium or high counts as
//     flagged, and "hallucinated" is the positive label.
//   ReDoS guard: bench/data/redos.json (real advisory expressions, their fixes, OWASP's examples
//     and constructed shapes; labels checked by bench/src/redos-oracle.ts); a `redos` finding
//     counts as flagged, and "vulnerable" is the positive label.
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fixedClock, PinpointError } from '@pinpoint/core';
import {
  checkPackages,
  checkRedos,
  loadPopularNpm,
  type Packument,
  type RegistryClient,
} from '@pinpoint/guards';
import { z } from 'zod';
import { REPO_ROOT, removeDir } from '../apps';
import { barChart } from '../chart';
import { PACKAGES_FILE, REGISTRY_DIR, registryFile } from '../e4-data';

/** The day the registry answers were recorded: package ages are measured from it. */
export const RECORDED_AT = Date.parse('2026-12-04T12:00:00Z');
export const REDOS_FILE = join(REPO_ROOT, 'bench', 'data', 'redos.json');

const PackageItemSchema = z.object({
  name: z.string(),
  source: z.enum(['popular-list', 'model']),
  label: z.enum(['real', 'hallucinated']),
});
const RedosItemSchema = z.object({
  id: z.string(),
  pattern: z.string(),
  flags: z.string(),
  label: z.enum(['vulnerable', 'safe']),
  source: z.string(),
});
export type PackageItem = z.infer<typeof PackageItemSchema>;
export type RedosItem = z.infer<typeof RedosItemSchema>;

export type Metrics = {
  tp: number;
  fp: number;
  tn: number;
  fn: number;
  precision: number;
  recall: number;
  fpr: number;
};
export type GuardResult = {
  metrics: Metrics;
  flagged: string[];
  missed: string[];
  falseAlarms: string[];
};
export type E4Result = { package: GuardResult; redos: GuardResult };

/** Metrics from (positive?, flagged?) pairs; an empty denominator gives 0. */
export function metrics(items: readonly { positive: boolean; flagged: boolean }[]): Metrics {
  const tp = items.filter((i) => i.positive && i.flagged).length;
  const fp = items.filter((i) => !i.positive && i.flagged).length;
  const tn = items.filter((i) => !i.positive && !i.flagged).length;
  const fn = items.filter((i) => i.positive && !i.flagged).length;
  const ratio = (a: number, b: number) => (b === 0 ? 0 : a / b);
  return {
    tp,
    fp,
    tn,
    fn,
    precision: ratio(tp, tp + fp),
    recall: ratio(tp, tp + fn),
    fpr: ratio(fp, fp + tn),
  };
}

const RecordedSchema = z
  .object({
    packument: z.object({
      name: z.string(),
      created: z.string(),
      latest: z.string(),
      repository: z.string().optional(),
      installScripts: z.boolean(),
    }),
    weeklyDownloads: z.number().optional(),
  })
  .nullable();

/** A registry client that only reads recorded answers; a name with no file is an error. */
export function recordedRegistry(fileOf: (name: string) => string = registryFile): RegistryClient {
  const read = async (name: string) => {
    let text: string;
    try {
      text = await readFile(fileOf(name), 'utf8');
    } catch {
      throw new PinpointError(
        'E_REGISTRY_MISS',
        `no recorded registry answer for ${name} in ${REGISTRY_DIR}`,
      );
    }
    return RecordedSchema.parse(JSON.parse(text));
  };
  return {
    packument: async (name) =>
      ((await read(name))?.packument as Packument | undefined) ?? undefined,
    weeklyDownloads: async (name) => (await read(name))?.weeklyDownloads,
  };
}

function guardResult(
  items: readonly { id: string; positive: boolean; flagged: boolean }[],
): GuardResult {
  return {
    metrics: metrics(items),
    flagged: items.filter((i) => i.flagged).map((i) => i.id),
    missed: items.filter((i) => i.positive && !i.flagged).map((i) => i.id),
    falseAlarms: items.filter((i) => !i.positive && i.flagged).map((i) => i.id),
  };
}

/** Runs the package guard over every item as a dependency of one throwaway package.json. */
export async function runPackageGuard(
  items: readonly PackageItem[],
  client: RegistryClient = recordedRegistry(),
): Promise<GuardResult> {
  const dir = await mkdtemp(join(tmpdir(), 'pinpoint-e4-'));
  try {
    const dependencies = Object.fromEntries(items.map((i) => [i.name, '*']));
    await writeFile(
      join(dir, 'package.json'),
      JSON.stringify({ name: 'e4', dependencies }),
      'utf8',
    );
    const findings = await checkPackages(
      { files: [], manifests: ['package.json'], root: dir },
      client,
      {
        clock: fixedClock(RECORDED_AT),
        popular: await loadPopularNpm(),
      },
    );
    const flagged = new Set(
      findings
        .filter((f) => f.severity === 'medium' || f.severity === 'high')
        .map((f) => String((f.proof as { package?: unknown }).package)),
    );
    return guardResult(
      items.map((i) => ({
        id: i.name,
        positive: i.label === 'hallucinated',
        flagged: flagged.has(i.name),
      })),
    );
  } finally {
    await removeDir(dir);
  }
}

/** Runs the ReDoS guard over one file holding every expression as a literal, one per line. */
export async function runRedosGuard(items: readonly RedosItem[]): Promise<GuardResult> {
  const dir = await mkdtemp(join(tmpdir(), 'pinpoint-e4-'));
  try {
    const lines = items.map(
      (i, n) =>
        `export const r${n} = new RegExp(${JSON.stringify(i.pattern)}, ${JSON.stringify(i.flags)});`,
    );
    await writeFile(join(dir, 'regexes.ts'), `${lines.join('\n')}\n`, 'utf8');
    const findings = await checkRedos(['regexes.ts'], dir);
    const flaggedLines = new Set(findings.filter((f) => f.guard === 'redos').map((f) => f.line));
    return guardResult(
      items.map((i, n) => ({
        id: i.id,
        positive: i.label === 'vulnerable',
        flagged: flaggedLines.has(n + 1),
      })),
    );
  } finally {
    await removeDir(dir);
  }
}

export async function readE4Data(): Promise<{ packages: PackageItem[]; redos: RedosItem[] }> {
  return {
    packages: z.array(PackageItemSchema).parse(JSON.parse(await readFile(PACKAGES_FILE, 'utf8'))),
    redos: z.array(RedosItemSchema).parse(JSON.parse(await readFile(REDOS_FILE, 'utf8'))),
  };
}

export async function runE4(): Promise<E4Result> {
  const data = await readE4Data();
  return { package: await runPackageGuard(data.packages), redos: await runRedosGuard(data.redos) };
}

const pct = (x: number) => Math.round(x * 1000) / 10;

export function e4Charts(result: E4Result): Record<string, string> {
  const guards = [
    { label: 'package guard', m: result.package.metrics },
    { label: 'ReDoS guard', m: result.redos.metrics },
  ];
  return {
    'e4-guards.svg': barChart({
      title: 'E4: guard precision, recall and false-positive rate on labelled data',
      unit: '%',
      series: [
        {
          name: 'precision',
          values: guards.map((g) => ({ label: g.label, value: pct(g.m.precision) })),
        },
        { name: 'recall', values: guards.map((g) => ({ label: g.label, value: pct(g.m.recall) })) },
        {
          name: 'false-positive rate',
          values: guards.map((g) => ({ label: g.label, value: pct(g.m.fpr) })),
        },
      ],
    }),
  };
}

export function e4Table(result: E4Result): string {
  const row = (name: string, g: GuardResult) => {
    const m = g.metrics;
    return `| ${name} | ${m.tp} | ${m.fp} | ${m.tn} | ${m.fn} | ${pct(m.precision)} % | ${pct(m.recall)} % | ${pct(m.fpr)} % |`;
  };
  const list = (xs: string[]) => (xs.length === 0 ? 'none' : xs.map((x) => `\`${x}\``).join(', '));
  return [
    '| Guard | TP | FP | TN | FN | Precision | Recall | FPR |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
    row('package (medium or high)', result.package),
    row('ReDoS', result.redos),
    '',
    `Package guard: missed ${list(result.package.missed)}; false alarms ${list(result.package.falseAlarms)}.`,
    '',
    `ReDoS guard: missed ${list(result.redos.missed)}; false alarms ${list(result.redos.falseAlarms)}.`,
  ].join('\n');
}
