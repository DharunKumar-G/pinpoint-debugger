import { Worker } from 'node:worker_threads';
import type { RegexAttack } from './analyze';
import { TIMING_WORKER } from './timing-worker';

export type TimingCurve = { points: { n: number; ms: number }[]; timedOut: boolean };

/** Timings below this are mostly noise and are not used to classify a curve. */
const MIN_MS = 5;
/** Super-linear when time grows faster than n^1.5 between the last two usable points. */
const MIN_EXPONENT = 1.5;

/**
 * Times `prefix + pump.repeat(n) + suffix` against the pattern for each size, one Worker per size,
 * never on the main thread. A size that passes `timeoutMs` terminates its worker, sets `timedOut`
 * and ends the curve.
 */
export async function timeRegex(
  source: string,
  flags: string,
  attack: RegexAttack,
  opts: { sizes: readonly number[]; timeoutMs: number },
): Promise<TimingCurve> {
  const points: TimingCurve['points'] = [];
  for (const n of opts.sizes) {
    const input = attack.prefix + attack.pump.repeat(n) + attack.suffix;
    const ms = await timeOnce(source, flags, input, opts.timeoutMs);
    if (ms === undefined) return { points, timedOut: true };
    points.push({ n, ms: Math.round(ms * 1000) / 1000 });
  }
  return { points, timedOut: false };
}

function timeOnce(
  source: string,
  flags: string,
  input: string,
  timeoutMs: number,
): Promise<number | undefined> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(TIMING_WORKER, { eval: true, workerData: { source, flags, input } });
    const timer = setTimeout(() => {
      worker.terminate().then(
        () => resolve(undefined),
        () => resolve(undefined),
      );
    }, timeoutMs);
    worker.once('message', (ms: number) => {
      clearTimeout(timer);
      worker.terminate().then(() => resolve(ms), reject);
    });
    worker.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

/**
 * 'super-linear' when the curve timed out, or when, between the last two points that took at
 * least 5 ms, time grows faster than n^1.5 (log-log slope; a linear regex has slope about 1, a
 * quadratic one 2, an exponential one far more). Pure.
 */
export function classifyCurve(curve: TimingCurve): 'linear' | 'super-linear' {
  if (curve.timedOut) return 'super-linear';
  const usable = curve.points.filter((point) => point.ms >= MIN_MS);
  const a = usable.at(-2);
  const b = usable.at(-1);
  if (a === undefined || b === undefined || b.n <= a.n) return 'linear';
  const exponent = Math.log(b.ms / a.ms) / Math.log(b.n / a.n);
  return exponent >= MIN_EXPONENT ? 'super-linear' : 'linear';
}
