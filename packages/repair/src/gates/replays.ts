// Gates 2-4: replays against the patched app.
import {
  type CaseHandle,
  type FailureSignature,
  type GateResult,
  type HttpStep,
  MinimalRecipeSchema,
  readRuns,
  type Step,
  stableStringify,
  type Trace,
} from '@pinpoint/core';
import { judge, type RunOutcome, runSteps, type Target } from '@pinpoint/replay';

export type Responses = Record<string, { status: number; body: unknown }>;
/** Run id -> the steps a run that passed during shrinking replays, in its order. */
export type PassingRun = { runId: string; steps: HttpStep[] };

/** One fresh replay: reset the app, run the steps, keep every response. */
export async function replay(
  steps: readonly HttpStep[],
  target: Target,
  timeoutMs: number,
): Promise<RunOutcome> {
  await target.reset();
  return runSteps(steps, target, { timeoutMs, keepResponses: true });
}

/** "PASS", or what went wrong: the failure, a timeout, an unbound variable. */
export function describeOutcome(outcome: RunOutcome, expected: FailureSignature): string {
  const verdict = judge(outcome, expected);
  if (verdict === 'PASS') return 'PASS';
  if (outcome.failure !== undefined) {
    const f = outcome.failure;
    const what = [f.kind, f.type && `${f.type}:`, f.message].filter(Boolean).join(' ');
    return `${verdict}: ${what}${f.route ? ` at ${f.route}` : ''}`;
  }
  if (outcome.timedOut) return `${verdict}: a request timed out`;
  if (outcome.unboundVar !== undefined) return `${verdict}: unbound variable ${outcome.unboundVar}`;
  return `${verdict}: the run did not complete`;
}

export function httpSteps(steps: readonly Step[]): HttpStep[] {
  return steps.filter((step): step is HttpStep => step.kind === 'http');
}

export async function minimalSteps(handle: CaseHandle): Promise<HttpStep[] | undefined> {
  try {
    return httpSteps((await handle.read('minimal.json', MinimalRecipeSchema)).steps);
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined;
    throw error;
  }
}

/** Gate 2 or 3: the steps replay to the end without the failure (or any other). */
export async function passesGate(
  gate: 2 | 3,
  name: string,
  steps: readonly HttpStep[] | undefined,
  target: Target,
  expected: FailureSignature,
  timeoutMs: number,
): Promise<GateResult> {
  if (steps === undefined || steps.length === 0) {
    return { gate, name, pass: false, detail: 'no steps to replay (run pinpoint shrink first)' };
  }
  const outcome = await replay(steps, target, timeoutMs);
  const described = describeOutcome(outcome, expected);
  const pass = described === 'PASS' && outcome.failure === undefined;
  return { gate, name, pass, ...(pass ? {} : { detail: described }) };
}

/** The distinct runs that passed while the case was shrunk, as HTTP steps in run order. */
export async function passingRuns(handle: CaseHandle, trace: Trace): Promise<PassingRun[]> {
  const byId = new Map(trace.steps.map((step) => [step.id, step]));
  const seen = new Set<string>();
  const runs: PassingRun[] = [];
  for (const run of await readRuns(handle)) {
    if (run.verdict !== 'PASS') continue;
    const key = run.stepIds.join(',');
    if (seen.has(key)) continue;
    seen.add(key);
    const steps = httpSteps(run.stepIds.flatMap((id) => byId.get(id) ?? []));
    if (steps.length > 0) runs.push({ runId: run.id, steps });
  }
  return runs;
}

/** Gate 4: every passing run still passes, with the same statuses and bodies as the baseline. */
export async function unchangedGate(
  runs: readonly PassingRun[],
  baseline: ReadonlyMap<string, Responses | undefined>,
  target: Target,
  expected: FailureSignature,
  timeoutMs: number,
): Promise<GateResult> {
  const name = 'passing runs unchanged';
  const problems: string[] = [];
  let compared = 0;
  for (const run of runs) {
    const before = baseline.get(run.runId);
    if (before === undefined) continue; // it did not pass on the unpatched app either
    compared += 1;
    const outcome = await replay(run.steps, target, timeoutMs);
    const described = describeOutcome(outcome, expected);
    if (described !== 'PASS') {
      problems.push(`run ${run.runId}: ${described}`);
      continue;
    }
    for (const step of run.steps) {
      const a = before[step.id];
      const b = outcome.responses?.[step.id];
      const where = `run ${run.runId}: step ${step.id} ${step.method} ${step.path}`;
      if (a?.status !== b?.status) {
        problems.push(`${where}: status ${a?.status} -> ${b?.status}`);
        break;
      }
      if (stableStringify(a?.body ?? null) !== stableStringify(b?.body ?? null)) {
        problems.push(`${where}: body differs`);
        break;
      }
    }
  }
  if (problems.length > 0) {
    return { gate: 4, name, pass: false, detail: problems.slice(0, 5).join('\n') };
  }
  return { gate: 4, name, pass: true, detail: `${compared} passing run(s) unchanged` };
}

/** Responses of each passing run on the unpatched app; runs that do not pass there are left out. */
export async function baselineResponses(
  runs: readonly PassingRun[],
  target: Target,
  expected: FailureSignature,
  timeoutMs: number,
): Promise<Map<string, Responses | undefined>> {
  const out = new Map<string, Responses | undefined>();
  for (const run of runs) {
    const outcome = await replay(run.steps, target, timeoutMs);
    out.set(
      run.runId,
      describeOutcome(outcome, expected) === 'PASS' ? outcome.responses : undefined,
    );
  }
  return out;
}
