// Value shrinking after ddmin: smaller numbers, shorter strings and arrays in the minimal recipe,
// kept only while the recipe still fails the same way.
import { isSecretKey, type Step, type Verdict } from '@pinpoint/core';

export type ShrinkValuesOptions = {
  /** Stop after this many tests (default 200). */
  maxTests?: number;
};

export type ShrinkValuesResult = { steps: Step[]; tests: number };

const DEFAULT_MAX_TESTS = 200;
const NUMERIC = /^-?[0-9]+(\.[0-9]+)?$/;

class TestsSpent extends Error {}

/**
 * Shrinks the values in HTTP bodies and UI fill steps. Leaves are visited in step order, then in
 * sorted key-path order; for each, the candidates are tried in order and the first that still
 * FAILs is kept: integers 0, 1, then halvings toward 0; other numbers 0; strings '' then their
 * first half; UI fill values like numbers when numeric, like strings otherwise. Arrays first lose
 * one element at a time for as long as that still fails. Placeholders ({{var}}), values under
 * secret-looking keys, and a step's id, method, path, binds, uses and target are never edited.
 */
export async function shrinkValues(
  steps: readonly Step[],
  test: (steps: readonly Step[]) => Promise<Verdict>,
  opts: ShrinkValuesOptions = {},
): Promise<ShrinkValuesResult> {
  const maxTests = opts.maxTests ?? DEFAULT_MAX_TESTS;
  let current: Step[] = steps.map((step) => structuredClone(step));
  let tests = 0;

  async function fails(candidate: Step[]): Promise<boolean> {
    if (tests >= maxTests) throw new TestsSpent();
    tests += 1;
    return (await test(candidate)) === 'FAIL';
  }
  const withStep = (index: number, step: Step): Step[] =>
    current.map((existing, at) => (at === index ? step : existing));

  try {
    for (let index = 0; index < current.length; index += 1) {
      const step = current[index] as Step;
      if (step.kind === 'http' && step.body !== undefined) {
        const body = await shrinkValue(step.body, undefined, (value) =>
          fails(withStep(index, { ...step, body: value })),
        );
        current = withStep(index, { ...step, body });
      } else if (step.kind === 'ui' && step.action === 'fill' && step.value !== undefined) {
        const candidates = NUMERIC.test(step.value)
          ? numberCandidates(Number(step.value)).map(String)
          : stringCandidates(step.value);
        for (const value of candidates) {
          const edited = { ...step, value };
          if (await fails(withStep(index, edited))) {
            current = withStep(index, edited);
            break;
          }
        }
      }
    }
  } catch (error) {
    if (!(error instanceof TestsSpent)) throw error;
  }
  return { steps: current, tests };
}

/**
 * The smallest value found for one JSON value: `fails(v)` replays the recipe with `v` in its
 * place. `key` is the property the value sits under (array elements inherit it).
 */
async function shrinkValue(
  value: unknown,
  key: string | undefined,
  fails: (value: unknown) => Promise<boolean>,
): Promise<unknown> {
  if (key !== undefined && isSecretKey(key)) return value;
  if (Array.isArray(value)) {
    let items: unknown[] = value;
    let removed = true;
    while (removed) {
      removed = false;
      for (let at = 0; at < items.length; at += 1) {
        const shorter = items.filter((_, index) => index !== at);
        if (await fails(shorter)) {
          items = shorter;
          removed = true;
          break;
        }
      }
    }
    for (let at = 0; at < items.length; at += 1) {
      const before = items;
      const next = await shrinkValue(before[at], key, (v) => fails(replaceAt(before, at, v)));
      items = replaceAt(before, at, next);
    }
    return items;
  }
  if (typeof value === 'object' && value !== null) {
    let object = value as Record<string, unknown>;
    for (const property of Object.keys(object).sort()) {
      const before = object;
      const next = await shrinkValue(before[property], property, (v) =>
        fails({ ...before, [property]: v }),
      );
      object = { ...before, [property]: next };
    }
    return object;
  }
  const candidates =
    typeof value === 'number'
      ? numberCandidates(value)
      : typeof value === 'string'
        ? stringCandidates(value)
        : [];
  for (const candidate of candidates) {
    if (await fails(candidate)) return candidate;
  }
  return value;
}

/** 0, 1, then halvings toward 0 for integers; 0 for other numbers. Only smaller magnitudes. */
function numberCandidates(value: number): number[] {
  if (!Number.isInteger(value)) return value === 0 ? [] : [0];
  const candidates = [0, 1];
  for (let half = Math.trunc(value / 2); Math.abs(half) > 1; half = Math.trunc(half / 2)) {
    candidates.push(half);
  }
  return unique(candidates.filter((c) => Math.abs(c) < Math.abs(value)));
}

/** '' then the first half, for strings without placeholders. */
function stringCandidates(value: string): string[] {
  if (value === '' || value.includes('{{')) return [];
  return unique(['', value.slice(0, Math.floor(value.length / 2))].filter((c) => c !== value));
}

function unique<T>(values: readonly T[]): T[] {
  return [...new Set(values)];
}

function replaceAt(items: readonly unknown[], at: number, value: unknown): unknown[] {
  return items.map((item, index) => (index === at ? value : item));
}
