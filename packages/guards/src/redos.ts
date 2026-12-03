import type { Finding } from '@pinpoint/core';
import { analyzeRegex, type RegexAnalysis, type RegexAttack } from './regex/analyze';
import { findRegexes } from './regex/find';
import { suggestRewrites, verifyRewrite } from './regex/rewrite';
import { classifyCurve, type TimingCurve, timeRegex } from './regex/time';

export type RedosOptions = {
  /** Attack sizes to time (default by complexity: 12..28 exponential, 1000..64000 polynomial). */
  sizes?: readonly number[];
  /** Per-size limit; a size that passes it ends the curve as timed out (default 2000 ms). */
  timeoutMs?: number;
};

const EXPONENTIAL_SIZES = [12, 16, 20, 24, 28];
const POLYNOMIAL_SIZES = [1000, 4000, 16000, 64000];
const DEFAULT_TIMEOUT_MS = 2000;
/** Strings any rewrite must match exactly like the original (with short attack shapes added). */
const GENERIC_SAMPLES = [
  '',
  'a',
  'ab',
  'a b',
  'A1',
  'a@b.cd',
  'x.y@z.co',
  'A@B.CO',
  '1@2.34',
  '-_.',
];

/**
 * One `high` finding per regular expression that recheck finds vulnerable and whose timing curve,
 * measured in workers, is super-linear. `proof` holds the complexity, the attack, the curve and
 * the rewrites that are linear and match the same samples.
 */
export async function checkRedos(
  files: readonly string[],
  root: string,
  opts: RedosOptions = {},
): Promise<Finding[]> {
  const analyses = new Map<string, Promise<RegexAnalysis>>();
  const findings: Finding[] = [];
  for (const site of await findRegexes(files, root)) {
    const key = `${site.flags}/${site.source}`;
    let pending = analyses.get(key);
    if (pending === undefined) {
      pending = analyzeRegex(site.source, site.flags);
      analyses.set(key, pending);
    }
    const analysis = await pending;
    if (analysis.status !== 'vulnerable' || analysis.attack === undefined) continue;
    const complexity = analysis.complexity ?? 'exponential';
    const curve = await timeRegex(site.source, site.flags, analysis.attack, {
      sizes: opts.sizes ?? (complexity === 'exponential' ? EXPONENTIAL_SIZES : POLYNOMIAL_SIZES),
      timeoutMs: opts.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    });
    if (classifyCurve(curve) !== 'super-linear') continue;

    const samples = [...GENERIC_SAMPLES, ...attackSamples(analysis.attack)];
    const rewrites: string[] = [];
    for (const candidate of suggestRewrites(site.source)) {
      const check = await verifyRewrite(site.source, candidate, site.flags, samples);
      if (check.linear && check.sameMatches) rewrites.push(candidate);
    }
    findings.push({
      id: `redos:${site.file}:${site.line}`,
      guard: 'redos',
      file: site.file,
      line: site.line,
      severity: 'high',
      message: message(site.source, site.flags, complexity, analysis.attack, curve),
      proof: { complexity, attack: analysis.attack, curve, rewrites },
    });
  }
  return findings;
}

/** Short inputs shaped like the attack (at most 3 pumps), safe to run on the original. */
function attackSamples(attack: RegexAttack): string[] {
  const samples: string[] = [];
  for (let n = 0; n <= 3; n += 1) {
    const pumped = attack.pump.repeat(n);
    samples.push(attack.prefix + pumped + attack.suffix, attack.prefix + pumped, pumped);
  }
  return samples;
}

function message(
  source: string,
  flags: string,
  complexity: string,
  attack: RegexAttack,
  curve: TimingCurve,
): string {
  const input = `${JSON.stringify(attack.prefix)} + ${JSON.stringify(attack.pump)} x n + ${JSON.stringify(attack.suffix)}`;
  const last = curve.points.at(-1);
  const measured = curve.timedOut
    ? `timed out at the next size${last === undefined ? '' : ` after n=${last.n} took ${last.ms} ms`}`
    : `n=${last?.n} took ${last?.ms} ms`;
  return `/${source}/${flags} backtracks in ${complexity} time on ${input} (${measured})`;
}
