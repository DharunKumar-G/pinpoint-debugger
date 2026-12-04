// E3: does case evidence help a model repair the zoo crashes? Per bug, model and setting:
//   raw        one call; the prompt holds the app's source files and the server log of the failing
//              session, and nothing from the case (no recipe, no ranking, no values)
//   single     Pinpoint's evidence, one call
//   best-of-n  then up to N = 4 more drafts
//   rsa        then Verified RSA (N = 4, K = 2, T = 2) seeded with the drafts
// Every candidate goes through the eight gates. The apps are the release copies
// (bench/zoo-release), so no fixed-mode branch gives the fix away.
import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  type CaseHandle,
  type FailureSignature,
  fixedClock,
  type GateReport,
  type HttpStep,
  openCaseStore,
  PinpointError,
  ProjectConfigSchema,
  readJson,
  seededRng,
  stableStringify,
  type Trace,
} from '@pinpoint/core';
import { coverageProbe, fetchCrashSites, localizeCase } from '@pinpoint/localize';
import {
  buildContext,
  type Candidate,
  type CassetteMode,
  type GateFn,
  launchApp,
  type ModelProvider,
  parseEdits,
  providerFromSpec,
  REPAIR_SYSTEM,
  repairLadder,
  withCassette,
} from '@pinpoint/repair';
import { type GateContext, runGates } from '@pinpoint/repair/gates';
import { runSteps, type Target } from '@pinpoint/replay';
import { shrinkCase } from '@pinpoint/shrink';
import { bugName, committedTrace, REPO_ROOT, removeDir } from '../apps';
import { barChart } from '../chart';
import { releaseDir } from '../release';
import type { ZooBug } from '../zoo';

export const E3_MODELS = {
  haiku: 'claude-code:claude-haiku-5-5',
  opus: 'claude-code:claude-opus-5-5',
} as const;
export type E3Model = keyof typeof E3_MODELS;
export const SETTINGS = ['raw', 'single', 'best-of-n', 'rsa'] as const;
export type Setting = (typeof SETTINGS)[number];
export type E3Cell = { allGreen: boolean; calls: number; firstGreenRound?: number };
export type E3Result = Record<string, Partial<Record<E3Model, Record<Setting, E3Cell>>>>;

export const E3_CASSETTE = join(REPO_ROOT, 'bench', 'cassettes', 'e3.json');
export const E3_GATES = join(REPO_ROOT, 'bench', 'cassettes', 'e3-gates.json');
export const CALL_BUDGET = 200;
const LADDER = { N: 4, K: 2, T: 2 };

export type E3Options = {
  models?: readonly E3Model[];
  cassette?: CassetteMode;
  /** Model calls allowed in this run (cassette hits are free). */
  budget?: number;
  /** Tests inject providers and gates. */
  providerFor?: (model: E3Model) => ModelProvider;
  gatesFor?: (bug: ZooBug, handle: CaseHandle) => GateFn;
  log?: (line: string) => void;
};

/** A provider that refuses calls past the shared budget (E_CALL_BUDGET). */
export function budgeted(provider: ModelProvider, budget: { left: number }): ModelProvider {
  return {
    id: provider.id,
    model: provider.model,
    async complete(req) {
      if (budget.left <= 0) {
        throw new PinpointError('E_CALL_BUDGET', `the model call budget of this run is spent`);
      }
      budget.left -= 1;
      return provider.complete(req);
    },
  };
}

/** The release app of a bug: its config and source folder. */
export function releaseOf(bug: ZooBug): { config: string; src: string } {
  return {
    config: `bench/zoo-release/${bug.app}/pinpoint.config.json`,
    src: releaseDir(bug.app),
  };
}

async function releaseSources(bug: ZooBug): Promise<string[]> {
  const dirs = [releaseDir(bug.app), ...(bug.app === 'shopzero' ? [] : [releaseDir('kit')])];
  const files: string[] = [];
  for (const dir of dirs) {
    for (const name of (await readdir(join(REPO_ROOT, dir))).sort()) {
      if (name.endsWith('.ts')) files.push(`${dir}/${name}`);
    }
  }
  return files;
}

/** The session as the server would have logged it: one line per request, then the stack. */
export function serverLog(
  trace: Trace,
  failure: FailureSignature,
  sites: readonly { file: string; line: number; fn?: string }[],
): string {
  const vars = new Map<string, unknown>();
  const fill = (text: string) =>
    text.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(vars.get(name) ?? `{{${name}}}`));
  const lines: string[] = [];
  for (const step of trace.steps) {
    if (step.kind !== 'http') continue;
    lines.push(`${step.method} ${fill(step.path)} ${step.response?.status ?? '-'}`);
    for (const [name, pointer] of Object.entries(step.binds ?? {})) {
      const value = pointer
        .split('/')
        .slice(1)
        .reduce<unknown>(
          (at, key) => (at as Record<string, unknown> | undefined)?.[key],
          step.response?.body,
        );
      if (value !== undefined) vars.set(name, value);
    }
  }
  lines.push(`${failure.type ?? 'Error'}: ${failure.message}`);
  for (const site of sites)
    lines.push(`    at ${site.fn ?? '<anonymous>'} (${site.file}:${site.line})`);
  return lines.join('\n');
}

type ModelRequest = Parameters<ModelProvider['complete']>[0];

const RAW_SYSTEM = [
  'You fix bugs in web applications. You are given the source files of an app and its server log',
  'from a session in which a request failed.',
  '',
  REPAIR_SYSTEM.slice(REPAIR_SYSTEM.indexOf('Reply with JSON only')).replace(
    '<path from the evidence>',
    '<path of a source file>',
  ),
].join('\n');

/** The raw setting's prompt: source files and the server log, no case evidence. */
export async function rawPrompt(bug: ZooBug, log: string): Promise<ModelRequest> {
  const parts: string[] = [];
  for (const file of await releaseSources(bug)) {
    parts.push(`=== ${file} ===`, (await readFile(join(REPO_ROOT, file), 'utf8')).trimEnd(), '');
  }
  parts.push('Server log:', '```', log, '```', '', 'Propose your best fix.');
  return { system: RAW_SYSTEM, messages: [{ role: 'user', content: parts.join('\n') }] };
}

/** Gate reports keyed by the bug and the exact edits, so a replay need not rerun the gates. */
export function cachedGates(gates: GateFn, bug: ZooBug, file: string): GateFn {
  return async (edits) => {
    const key = createHash('sha256')
      .update(stableStringify({ bug: bugName(bug), edits }))
      .digest('hex')
      .slice(0, 16);
    const cache = await readGateCache(file);
    const hit = cache[key];
    if (hit !== undefined) return hit;
    const result = await gates(edits);
    const now = await readGateCache(file);
    now[key] = result;
    await writeFile(file, stableStringify({ version: 1, entries: now }), 'utf8');
    return result;
  };
}

type GateCache = Record<string, { diff: string; report: GateReport }>;
async function readGateCache(file: string): Promise<GateCache> {
  try {
    return (JSON.parse(await readFile(file, 'utf8')) as { entries: GateCache }).entries;
  } catch {
    return {};
  }
}

/** The ladder's candidates, in order, read as where each rung would have stopped. */
export function ladderCells(
  candidates: readonly Candidate[],
): Record<'single' | 'best-of-n' | 'rsa', E3Cell> {
  const firstGreen = (upTo: number) =>
    candidates.slice(0, upTo).findIndex((c) => c.report.allGreen);
  const cell = (upTo: number, withRound: boolean): E3Cell => {
    const at = firstGreen(upTo);
    const seen = Math.min(upTo, candidates.length);
    if (at === -1) return { allGreen: false, calls: seen };
    const green = candidates[at] as Candidate;
    return {
      allGreen: true,
      calls: at + 1,
      ...(withRound
        ? { firstGreenRound: green.patch.origin === 'rsa' ? (green.patch.round ?? 0) : 0 }
        : {}),
    };
  };
  return {
    single: cell(1, false),
    'best-of-n': cell(1 + LADDER.N, false),
    rsa: cell(Number.MAX_SAFE_INTEGER, true),
  };
}

/** Shrinks and localizes the committed trace against the release app; the case the ladder needs. */
async function prepare(
  bug: ZooBug,
  target: Target,
  dir: string,
): Promise<{ handle: CaseHandle; log: string }> {
  const trace = await committedTrace(bug);
  const steps = trace.steps.filter((s): s is HttpStep => s.kind === 'http');
  await target.reset();
  const outcome = await runSteps(steps, target, { timeoutMs: 10_000 });
  const failure = outcome.failure;
  if (failure === undefined) throw new Error(`${bugName(bug)} does not fail on its release app`);
  const sites = await fetchCrashSites(target, failure.hash);
  const store = openCaseStore(dir, {
    clock: fixedClock(Date.parse('2026-12-04T00:00:00Z'), 0),
    rng: seededRng(7),
  });
  const handle = await store.create({ ...trace, failure }, failure);
  await shrinkCase(handle, target, {
    mode: 'http',
    timeoutMs: 10_000,
    coverage: coverageProbe(target),
  });
  await localizeCase(handle, { root: REPO_ROOT, target });
  return { handle, log: serverLog(trace, failure, sites) };
}

export async function repairBug(
  bug: ZooBug,
  handle: CaseHandle,
  log: string,
  provider: ModelProvider,
  gates: GateFn,
): Promise<Record<Setting, E3Cell>> {
  // raw: one call from the source and the log.
  const reply = await provider.complete(await rawPrompt(bug, log));
  let rawGreen = false;
  try {
    rawGreen = (await gates(parseEdits(reply))).report.allGreen;
  } catch (error) {
    if (!(error instanceof PinpointError) || !/^E_(REPLY|EDIT)_/.test(error.code)) throw error;
  }
  const ctx = await buildContext(handle, REPO_ROOT);
  const result = await repairLadder(ctx, provider, gates, {
    strategy: 'rsa',
    ...LADDER,
    rng: seededRng(1),
  });
  return { raw: { allGreen: rawGreen, calls: 1 }, ...ladderCells(result.candidates) };
}

export async function runE3(bugs: readonly ZooBug[], opts: E3Options = {}): Promise<E3Result> {
  const budget = { left: opts.budget ?? CALL_BUDGET };
  const log = opts.log ?? ((line: string) => console.log(line));
  const providerFor =
    opts.providerFor ??
    ((model: E3Model) =>
      withCassette(
        budgeted(providerFromSpec(E3_MODELS[model]), budget),
        E3_CASSETTE,
        opts.cassette ?? 'replay',
      ));
  const result: E3Result = {};
  // Haiku first for every bug, then Opus: a spent budget leaves the costlier model's cells out.
  for (const model of opts.models ?? (Object.keys(E3_MODELS) as E3Model[])) {
    for (const bug of bugs) {
      const name = bugName(bug);
      const release = releaseOf(bug);
      const config = await readJson(join(REPO_ROOT, release.config), ProjectConfigSchema);
      const app = await launchApp(config.app, REPO_ROOT);
      const { mkdtemp } = await import('node:fs/promises');
      const { tmpdir } = await import('node:os');
      const dir = await mkdtemp(join(tmpdir(), 'pinpoint-e3-'));
      try {
        const { handle, log: serverLines } = await prepare(bug, app.target, dir);
        await app.stop();
        const gateCtx: GateContext = { root: REPO_ROOT, handle, config };
        const gates =
          opts.gatesFor?.(bug, handle) ??
          cachedGates((edits) => runGates({ edits }, gateCtx), bug, E3_GATES);
        const cells = await repairBug(bug, handle, serverLines, providerFor(model), gates);
        result[name] = { ...result[name], [model]: cells };
        log(
          `e3 ${model} ${name}: ${SETTINGS.map((s) => `${s} ${cells[s].allGreen ? 'green' : 'no'}/${cells[s].calls}`).join(', ')}`,
        );
      } catch (error) {
        const code = (error as { code?: string }).code;
        if (code !== 'E_CALL_BUDGET' && code !== 'E_CASSETTE_MISS') throw error;
        log(`e3 ${model} ${name}: not run (${code})`);
      } finally {
        await app.stop().catch(() => {});
        await removeDir(dir);
      }
    }
  }
  return result;
}

export function e3Summary(
  result: E3Result,
): Record<E3Model, Record<Setting, { green: number; ran: number }>> {
  const out = {} as Record<E3Model, Record<Setting, { green: number; ran: number }>>;
  for (const model of Object.keys(E3_MODELS) as E3Model[]) {
    out[model] = {} as Record<Setting, { green: number; ran: number }>;
    for (const setting of SETTINGS) {
      const cells = Object.values(result)
        .map((r) => r[model]?.[setting])
        .filter((c): c is E3Cell => c !== undefined);
      out[model][setting] = { green: cells.filter((c) => c.allGreen).length, ran: cells.length };
    }
  }
  return out;
}

export function e3Charts(result: E3Result): Record<string, string> {
  const summary = e3Summary(result);
  return {
    'e3-green.svg': barChart({
      title: 'E3: crashes with an all-green fix, by setting and model',
      unit: 'bugs fixed',
      series: (Object.keys(E3_MODELS) as E3Model[]).map((model) => {
        const count = summary[model].raw.ran;
        return {
          name: `${E3_MODELS[model].split(':')[1]} (${count} ${count === 1 ? 'case' : 'cases'})`,
          values: SETTINGS.map((s) => ({ label: s, value: summary[model][s].green })),
        };
      }),
    }),
  };
}

export function e3Table(result: E3Result): string {
  const cell = (c: E3Cell | undefined) =>
    c === undefined
      ? 'not run'
      : c.allGreen
        ? `green in ${c.calls}${c.firstGreenRound ? ` (round ${c.firstGreenRound})` : ''}`
        : `no (${c.calls})`;
  const head = (Object.keys(E3_MODELS) as E3Model[]).flatMap((m) =>
    SETTINGS.map((s) => `${m} ${s}`),
  );
  const rows = Object.keys(result)
    .sort()
    .map((name) => {
      const r = result[name] ?? {};
      return `| ${name} | ${(Object.keys(E3_MODELS) as E3Model[]).flatMap((m) => SETTINGS.map((s) => cell(r[m]?.[s]))).join(' | ')} |`;
    });
  const summary = e3Summary(result);
  return [
    `| Bug | ${head.join(' | ')} |`,
    `| --- | ${head.map(() => '---').join(' | ')} |`,
    ...rows,
    `| **All green** | ${(Object.keys(E3_MODELS) as E3Model[]).flatMap((m) => SETTINGS.map((s) => `${summary[m][s].green} of ${summary[m][s].ran}`)).join(' | ')} |`,
  ].join('\n');
}
