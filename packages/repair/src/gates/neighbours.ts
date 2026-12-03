// Gate 8: neighbouring inputs do not crash. Each number in the recipe's request bodies is tried
// at -1, 0, 1, 1,000,000 and "abc", so a patch that only special-cases the recorded value fails.
import { type GateResult, type HttpStep, isSecretKey } from '@pinpoint/core';
import type { Target } from '@pinpoint/replay';
import { describeOutcome, replay } from './replays';

export const NEIGHBOUR_VALUES: readonly unknown[] = [-1, 0, 1, 1_000_000, 'abc'];
const MAX_VARIANTS = 40;

export type Variant = { label: string; steps: HttpStep[] };

/** One variant per numeric body leaf (secrets skipped) and neighbour value, in recipe order. */
export function neighbourVariants(steps: readonly HttpStep[]): Variant[] {
  const variants: Variant[] = [];
  steps.forEach((step, index) => {
    for (const pointer of numericLeaves(step.body, '')) {
      for (const value of NEIGHBOUR_VALUES) {
        const changed = { ...step, body: setAt(step.body, pointer, value) };
        variants.push({
          label: `${step.id} ${pointer} = ${JSON.stringify(value)}`,
          steps: steps.map((s, i) => (i === index ? changed : s)),
        });
      }
    }
  });
  return variants.slice(0, MAX_VARIANTS);
}

function numericLeaves(value: unknown, pointer: string): string[] {
  if (typeof value === 'number') return [pointer];
  if (value === null || typeof value !== 'object') return [];
  const entries = Array.isArray(value)
    ? value.map((v, i) => [String(i), v] as const)
    : Object.entries(value);
  return entries.flatMap(([key, inner]) =>
    isSecretKey(key)
      ? []
      : numericLeaves(inner, `${pointer}/${key.replaceAll('~', '~0').replaceAll('/', '~1')}`),
  );
}

function setAt(value: unknown, pointer: string, replacement: unknown): unknown {
  if (pointer === '') return replacement;
  const [, head = '', ...rest] = pointer.split('/');
  const key = head.replaceAll('~1', '/').replaceAll('~0', '~');
  const tail = rest.length > 0 ? `/${rest.join('/')}` : '';
  if (Array.isArray(value)) {
    return value.map((item, i) => (String(i) === key ? setAt(item, tail, replacement) : item));
  }
  const record = value as Record<string, unknown>;
  return { ...record, [key]: setAt(record[key], tail, replacement) };
}

/** Gate 8 on a running patched app: no variant may end in any failure or a timeout. */
export async function neighboursGate(
  steps: readonly HttpStep[] | undefined,
  target: Target,
  timeoutMs: number,
): Promise<GateResult> {
  const name = 'neighbouring inputs do not crash';
  const variants = neighbourVariants(steps ?? []);
  const crashes: string[] = [];
  for (const variant of variants) {
    const outcome = await replay(variant.steps, target, timeoutMs);
    if (outcome.failure === undefined && !outcome.timedOut) continue;
    const what = outcome.failure
      ? describeOutcome(outcome, { ...outcome.failure, hash: '-' }).replace(/^\w+: /, '')
      : 'a request timed out';
    crashes.push(`${variant.label}: ${what}`);
  }
  if (crashes.length > 0)
    return { gate: 8, name, pass: false, detail: crashes.slice(0, 5).join('\n') };
  return { gate: 8, name, pass: true, detail: `${variants.length} neighbouring input(s) tried` };
}
