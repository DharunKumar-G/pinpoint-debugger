import { type FailureSignature, sameFailure, type Verdict } from '@pinpoint/core';
import type { RunOutcome } from './http-runner';

/** Did this run reproduce `expected`? Pure: the same outcome always gets the same verdict. */
export function judge(outcome: RunOutcome, expected: FailureSignature): Verdict {
  if (outcome.timedOut) return expected.kind === 'timeout' ? 'FAIL' : 'UNRESOLVED';
  if (outcome.unboundVar !== undefined || !outcome.completed) return 'UNRESOLVED';
  if (outcome.failure !== undefined) {
    return sameFailure(outcome.failure, expected) ? 'FAIL' : 'UNRESOLVED';
  }
  return 'PASS';
}

/** Why a run was UNRESOLVED, in RunRecord.reason form; undefined for PASS and FAIL. */
export function unresolvedReason(outcome: RunOutcome, verdict: Verdict): string | undefined {
  if (verdict !== 'UNRESOLVED') return undefined;
  if (outcome.timedOut) return 'timeout';
  if (outcome.unboundVar !== undefined) return `unbound:${outcome.unboundVar}`;
  if (outcome.missingLocator !== undefined) return `locator:${outcome.missingLocator}`;
  if (outcome.failure !== undefined) return `other-failure:${outcome.failure.hash}`;
  return 'incomplete';
}
