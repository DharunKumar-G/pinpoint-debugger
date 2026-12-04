import { describe, expect, it } from 'vitest';
import { type E1Result, runE1 } from '../src/experiments/e1';
import { ZOO } from '../src/zoo';

const pickBugs = (...names: string[]) => ZOO.filter((b) => names.includes(`${b.app}/${b.bug}`));
const withoutDurations = (result: E1Result) =>
  JSON.stringify(
    Object.fromEntries(Object.entries(result).map(([k, { durationMs: _, ...row }]) => [k, row])),
  );

describe('E1 shrinking', () => {
  it('shrinks two zoo crashes to at most 5 steps that keep the trigger', async () => {
    const result = await runE1(pickBugs('tasks/page-size-zero', 'polls/results-no-votes'));
    expect(Object.keys(result).sort()).toEqual(['polls/results-no-votes', 'tasks/page-size-zero']);
    for (const row of Object.values(result)) {
      expect(row.stepsAfter).toBeLessThanOrEqual(5);
      expect(row.stepsAfter).toBeLessThan(row.stepsBefore);
      expect(row.keepsTrigger).toBe(true);
      expect(row.replays).toBeGreaterThan(0);
    }
  }, 180_000);

  it('gives byte-identical results apart from the durations (Review Focus 5)', async () => {
    const bugs = pickBugs('booking/double-cancel');
    const first = await runE1(bugs);
    const second = await runE1(bugs);
    expect(withoutDurations(second)).toBe(withoutDurations(first));
  }, 180_000);
});
