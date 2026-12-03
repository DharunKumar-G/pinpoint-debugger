// The eight gates. A patch is applied in a throwaway worktree, the app is started from it, and
// each gate is a deterministic check; no model is involved anywhere here.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  type CaseHandle,
  type Clock,
  type FailureSignature,
  type GateReport,
  type GateResult,
  PinpointError,
  type ProjectConfig,
  TraceSchema,
} from '@pinpoint/core';
import type { RegistryClient } from '@pinpoint/guards';
import { launchApp } from '../workspace/launch';
import { type PatchInput, type Workspace, withWorkspace } from '../workspace/worktree';
import { firstLines, stableDetail } from './detail';
import { changedFiles, diffRulesGate, isCodeFile } from './diff-rules';
import { type ExecResult, execNode } from './exec';
import { guardGate } from './guards';
import { neighboursGate } from './neighbours';
import {
  baselineResponses,
  httpSteps,
  minimalSteps,
  type PassingRun,
  passesGate,
  passingRuns,
  type Responses,
  unchangedGate,
} from './replays';
import { testsGate } from './tests-gate';

export const GATE_NAMES = {
  1: 'applies and type-checks',
  2: 'minimal recipe passes',
  3: 'original recording passes',
  4: 'passing runs unchanged',
  5: 'existing tests pass',
  6: 'no new guard findings',
  7: 'no swallowed errors or large deletions',
  8: 'neighbouring inputs do not crash',
} as const;

export type GateContext = {
  /** The project root (the main checkout). */
  root: string;
  handle: CaseHandle;
  config: ProjectConfig;
  /** Per-request replay timeout (default 5 s). */
  timeoutMs?: number;
  /** Gate 6 checks imports too when both are given (inject fakes in tests). */
  registry?: RegistryClient;
  clock?: Clock;
  /** Filled on first use and reused for every patch of the same case. */
  baseline?: { runs?: Promise<Map<string, Responses | undefined>> };
};

export type GateDeps = {
  workspace: <T>(
    root: string,
    patch: PatchInput | undefined,
    fn: (ws: Workspace) => Promise<T>,
  ) => Promise<T>;
  launch: typeof launchApp;
  exec: (args: readonly string[], cwd: string, timeoutMs: number) => Promise<ExecResult>;
};

const realDeps: GateDeps = { workspace: withWorkspace, launch: launchApp, exec: execNode };
const TYPECHECK_TIMEOUT_MS = 300_000;

/** "p" + the first 8 hex chars of sha256 over the diff. */
export function patchIdOf(diff: string): string {
  return `p${createHash('sha256').update(diff).digest('hex').slice(0, 8)}`;
}

/** Runs every gate on a patch. A gate that cannot run because an earlier one failed is reported as such. */
export async function runGates(
  patch: PatchInput,
  ctx: GateContext,
  deps: GateDeps = realDeps,
): Promise<{ diff: string; report: GateReport }> {
  const trace = await ctx.handle.read('trace.json', TraceSchema);
  const expected = (await ctx.handle.meta()).signature ?? trace.failure;
  if (expected === undefined) {
    throw new PinpointError('E_NO_FAILURE', `case ${ctx.handle.id} has no failure signature`);
  }
  const timeoutMs = ctx.timeoutMs ?? 5_000;
  const runs = await passingRuns(ctx.handle, trace);
  ctx.baseline ??= {};
  const cache = ctx.baseline;
  /** The unpatched app's responses, computed once per case (only when gate 1 passes). */
  const baseline = () => {
    cache.runs ??= deps
      .workspace(ctx.root, undefined, async (ws) => {
        const app = await deps.launch(ctx.config.app, ws.dir);
        try {
          return await baselineResponses(runs, app.target, expected, timeoutMs);
        } finally {
          await app.stop();
        }
      })
      .catch((error: unknown) => {
        cache.runs = undefined; // a failed baseline is retried next time, not cached
        throw error;
      });
    return cache.runs;
  };

  let diff = '';
  let results: GateResult[];
  try {
    results = await deps.workspace(ctx.root, patch, async (ws) => {
      diff = await ws.diff();
      const stable = (text: string) => stableDetail(text, [ws.dir, ctx.root]);
      const gate1 = await typecheckGate(ctx.config, ws.dir, deps, stable);
      if (!gate1.pass) return [gate1, ...notRun(2, 8)];
      const minimal = await minimalSteps(ctx.handle);
      const app = await deps.launch(ctx.config.app, ws.dir);
      let running: GateResult[];
      try {
        const after = [
          await passesGate(2, GATE_NAMES[2], minimal, app.target, expected, timeoutMs),
          await passesGate(
            3,
            GATE_NAMES[3],
            httpSteps(trace.steps),
            app.target,
            expected,
            timeoutMs,
          ),
          await unchangedGate(runs, await baseline(), app.target, expected, timeoutMs),
        ];
        running = [...after, await neighboursGate(minimal, app.target, timeoutMs)];
      } finally {
        await app.stop();
      }
      const files = changedFiles(diff);
      const sources = new Map<string, readonly [string, string]>();
      for (const file of files.filter(isCodeFile)) {
        sources.set(file, [await textOf(join(ctx.root, file)), await textOf(join(ws.dir, file))]);
      }
      const [gate2, gate3, gate4, gate8] = running as [
        GateResult,
        GateResult,
        GateResult,
        GateResult,
      ];
      const rest = [
        gate2,
        gate3,
        gate4,
        await testsGate(ctx.config.tests, ws.dir, deps.exec, stable),
        await guardGate(files, ctx.root, ws.dir, {
          ...(ctx.registry === undefined ? {} : { registry: ctx.registry }),
          ...(ctx.clock === undefined ? {} : { clock: ctx.clock }),
        }),
        await diffRulesGate(diff, sources),
        gate8,
      ];
      return [gate1, ...rest.map((r) => withStableDetail(r, stable))];
    });
  } catch (error) {
    if (!isPatchError(error)) throw error;
    diff = '';
    results = [
      {
        gate: 1,
        name: GATE_NAMES[1],
        pass: false,
        detail: stableDetail(`${error.code}: ${error.message}`, [ctx.root]),
      },
      ...notRun(2, 8),
    ];
  }
  const patchId = patchIdOf(diff || JSON.stringify(patch));
  return { diff, report: { patchId, results, allGreen: results.every((r) => r.pass) } };
}

async function typecheckGate(
  config: ProjectConfig,
  dir: string,
  deps: GateDeps,
  stable: (text: string) => string,
): Promise<GateResult> {
  const name = GATE_NAMES[1];
  if (config.typecheck === undefined) {
    return {
      gate: 1,
      name,
      pass: true,
      detail: 'applies; no typecheck command in pinpoint.config.json',
    };
  }
  const result = await deps.exec(config.typecheck, dir, TYPECHECK_TIMEOUT_MS);
  if (result.code === 0) return { gate: 1, name, pass: true };
  const errors = stable(result.output)
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => /error TS\d+/.test(line));
  return {
    gate: 1,
    name,
    pass: false,
    detail: errors.length > 0 ? firstLines(errors, 10) : stable(result.output).trim().slice(-1_000),
  };
}

/** The report of a candidate that never reached the gates (its reply or edits were rejected). */
export function rejectedReport(patchId: string, detail: string): GateReport {
  return {
    patchId,
    allGreen: false,
    results: [{ gate: 1, name: GATE_NAMES[1], pass: false, detail }, ...notRun(2, 8)],
  };
}

/** A file's text, or "" when it does not exist (new or deleted in the patch). */
async function textOf(file: string): Promise<string> {
  return readFile(file, 'utf8').catch(() => '');
}

function notRun(from: number, to: number): GateResult[] {
  const out: GateResult[] = [];
  for (let gate = from; gate <= to; gate += 1) {
    out.push({
      gate: gate as GateResult['gate'],
      name: GATE_NAMES[gate as keyof typeof GATE_NAMES],
      pass: false,
      detail: 'not run: gate 1 failed',
    });
  }
  return out;
}

function withStableDetail(result: GateResult, stable: (text: string) => string): GateResult {
  return result.detail === undefined ? result : { ...result, detail: stable(result.detail) };
}

function isPatchError(error: unknown): error is Error & { code: string } {
  if (!(error instanceof Error) || !('code' in error) || typeof error.code !== 'string')
    return false;
  return error.code.startsWith('E_EDIT_') || error.code === 'E_PATCH_APPLY';
}

export type { FailureSignature, PassingRun };
