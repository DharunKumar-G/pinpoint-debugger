// Static ReDoS analysis with recheck (registry entry redos-detect: use, recheck@4.6.2). recheck's
// default backend runs its native binary when the platform has one, else Java, else its pure
// JavaScript build, so it needs no JVM.
import { check } from 'recheck';

export type RegexAttack = { prefix: string; pump: string; suffix: string };

export type RegexAnalysis = {
  status: 'safe' | 'vulnerable' | 'unknown';
  complexity?: 'polynomial' | 'exponential';
  /** `prefix + pump.repeat(n) + suffix` takes super-linear time in n. */
  attack?: RegexAttack;
};

const CHECK_TIMEOUT_MS = 10_000;

/**
 * recheck's verdict on a pattern. For an attack with several pumps, the first is pumped and the
 * others are kept once, inside the suffix.
 */
export async function analyzeRegex(source: string, flags: string): Promise<RegexAnalysis> {
  const diagnostics = await check(source, flags, { timeout: CHECK_TIMEOUT_MS, randomSeed: 0 });
  if (diagnostics.status !== 'vulnerable') return { status: diagnostics.status };
  const [first, ...rest] = diagnostics.attack.pumps;
  return {
    status: 'vulnerable',
    complexity: diagnostics.complexity.type,
    ...(first === undefined
      ? {}
      : {
          attack: {
            prefix: first.prefix,
            pump: first.pump,
            suffix:
              rest.map((pump) => pump.prefix + pump.pump).join('') + diagnostics.attack.suffix,
          },
        }),
  };
}
