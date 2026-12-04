import {
  type Clock,
  type FailureSignature,
  type HttpStep,
  type LineHits,
  PinpointError,
  type RunRecord,
  type Step,
  systemClock,
  type Trace,
  type UiStep,
  type Verdict,
} from '@pinpoint/core';
import { type RunOutcome, runSteps } from './http-runner';
import { judge, unresolvedReason } from './oracle';
import type { Target } from './target';
import { runUiSteps, type UiTarget } from './ui-runner';

/** Per-run line coverage of the app (the recorder's test-mode coverage routes, over HTTP). */
export type CoverageProbe = {
  /** Called after each reset: drops the counts so far. */
  start(): Promise<void>;
  /** Called after each replay: the lines it ran. */
  take(): Promise<LineHits>;
};

export type TesterOptions = {
  repeats?: number;
  timeoutMs?: number;
  clock?: Clock;
  /** 'http' replays the trace's HTTP steps; 'ui' replays its UI steps in a browser (default 'http'). */
  mode?: 'http' | 'ui';
  /** Returns a reason to skip a subset without replaying it (it is then UNRESOLVED). */
  skip?: (stepIds: readonly string[]) => string | undefined;
  /** Takes each replayed run's line coverage; repeats keep the first attempt's. */
  coverage?: CoverageProbe;
};

export interface Tester {
  test(stepIds: readonly string[]): Promise<Verdict>;
  /**
   * Like test(), but replays the given steps as they are (values may be edited), in the given
   * order; the run record lists their ids. Never skipped.
   */
  testSteps(steps: readonly Step[]): Promise<Verdict>;
  readonly runs: RunRecord[];
  /** Run id -> line hits, for replayed runs when a coverage probe is set. */
  readonly coverage: ReadonlyMap<string, LineHits>;
  /** Run id -> the steps a testSteps() run replayed (their values may differ from the trace's). */
  readonly replayed: ReadonlyMap<string, readonly Step[]>;
  /** Calls to test() and testSteps(). */
  readonly requested: number;
  /** Runs actually replayed, repeats included. */
  readonly replays: number;
}

/**
 * Answers "does this subset of the trace's steps still fail the same way?". Each test resets the
 * target, replays the subset in the trace's order and judges it, `repeats` times; runs that disagree
 * make the verdict UNRESOLVED and the run `flaky`.
 */
export function makeTester(trace: Trace, target: Target, opts: TesterOptions = {}): Tester {
  if (trace.failure === undefined) {
    throw new PinpointError('E_NO_FAILURE', `trace ${trace.sessionId} has no failure to reproduce`);
  }
  const expected: FailureSignature = trace.failure;
  const repeats = opts.repeats ?? 1;
  const timeoutMs = opts.timeoutMs ?? 5000;
  const clock = opts.clock ?? systemClock;
  const mode = opts.mode ?? 'http';
  if (mode === 'ui' && !isUiTarget(target)) {
    throw new PinpointError(
      'E_TARGET',
      'UI mode needs a UI target: create one with uiTarget(baseUrl, browser)',
    );
  }
  const position = new Map(trace.steps.map((step, index) => [step.id, index]));
  const runs: RunRecord[] = [];
  const coverage = new Map<string, LineHits>();
  const replayed = new Map<string, readonly Step[]>();
  let requested = 0;
  let replays = 0;

  function inTraceOrder(stepIds: readonly string[]): string[] {
    for (const id of stepIds) {
      if (!position.has(id))
        throw new PinpointError('E_UNKNOWN_STEP', `no step ${id} in the trace`);
    }
    return [...new Set(stepIds)].sort((a, b) => (position.get(a) ?? 0) - (position.get(b) ?? 0));
  }

  function stepsOf<K extends Step['kind']>(
    kind: K,
    stepIds: readonly string[],
  ): Extract<Step, { kind: K }>[] {
    return stepIds.map((id) => {
      const step = trace.steps[position.get(id) ?? -1];
      if (step?.kind !== kind) {
        throw new PinpointError(
          'E_STEP_KIND',
          `step ${id} is not a${kind === 'ui' ? ' UI' : 'n HTTP'} step`,
        );
      }
      return step as Extract<Step, { kind: K }>;
    });
  }

  /** The steps as the tester's mode needs them; throws on a step of the other kind. */
  function ofMode(steps: readonly Step[]): HttpStep[] | UiStep[] {
    for (const step of steps) {
      if (step.kind !== mode) {
        throw new PinpointError(
          'E_STEP_KIND',
          `step ${step.id} is not a${mode === 'ui' ? ' UI' : 'n HTTP'} step`,
        );
      }
    }
    return steps as HttpStep[] | UiStep[];
  }

  /** One replay of the steps in the tester's mode. */
  function replay(steps: HttpStep[] | UiStep[]): Promise<RunOutcome> {
    const runOptions = { timeoutMs, clock };
    return mode === 'ui'
      ? runUiSteps(steps as UiStep[], target as UiTarget, runOptions)
      : runSteps(steps as HttpStep[], target, runOptions);
  }

  function record(run: Omit<RunRecord, 'id'>, hits?: LineHits): Verdict {
    const id = `r${String(runs.length + 1).padStart(4, '0')}`;
    runs.push({ id, ...run });
    if (hits !== undefined) coverage.set(id, hits);
    return run.verdict;
  }

  async function test(stepIds: readonly string[]): Promise<Verdict> {
    requested += 1;
    const ids = inTraceOrder(stepIds);
    const skipReason = opts.skip?.(ids);
    if (skipReason !== undefined) {
      return record({ stepIds: ids, verdict: 'UNRESOLVED', durationMs: 0, reason: skipReason });
    }

    return replayAndRecord(ofMode(stepsOf(mode, ids)));
  }

  async function testSteps(steps: readonly Step[]): Promise<Verdict> {
    requested += 1;
    const verdict = await replayAndRecord(ofMode(steps));
    const run = runs.at(-1);
    if (run !== undefined)
      replayed.set(
        run.id,
        steps.map((step) => structuredClone(step)),
      );
    return verdict;
  }

  /** Replays the steps `repeats` times and records one run. */
  async function replayAndRecord(steps: HttpStep[] | UiStep[]): Promise<Verdict> {
    const ids = steps.map((step) => step.id);
    const verdicts: Verdict[] = [];
    let durationMs = 0;
    let signature: FailureSignature | undefined;
    let reason: string | undefined;
    let hits: LineHits | undefined;
    for (let attempt = 0; attempt < repeats; attempt += 1) {
      await target.reset();
      await opts.coverage?.start();
      const outcome = await replay(steps);
      replays += 1;
      const taken = await opts.coverage?.take();
      hits ??= taken;
      const verdict = judge(outcome, expected);
      verdicts.push(verdict);
      durationMs += outcome.durationMs;
      signature ??= outcome.failure;
      reason ??= unresolvedReason(outcome, verdict);
    }

    const flaky = new Set(verdicts).size > 1;
    const verdict: Verdict = flaky ? 'UNRESOLVED' : (verdicts[0] ?? 'UNRESOLVED');
    return record(
      {
        stepIds: ids,
        verdict,
        durationMs,
        ...(signature === undefined ? {} : { signature }),
        ...(flaky ? { flaky: true, reason: 'flaky' } : {}),
        ...(!flaky && verdict === 'UNRESOLVED' && reason !== undefined ? { reason } : {}),
      },
      hits,
    );
  }

  return {
    test,
    testSteps,
    runs,
    coverage,
    replayed,
    get requested() {
      return requested;
    },
    get replays() {
      return replays;
    },
  };
}

function isUiTarget(target: Target): target is UiTarget {
  return typeof (target as Partial<UiTarget>).newPage === 'function';
}
