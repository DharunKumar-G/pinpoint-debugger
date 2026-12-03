import { analyzeRegex } from './analyze';

/** One atom: a character class, an escaped character, or a single literal character. */
const ATOM = String.raw`(?:\[(?:\\.|[^\]\\])*\]|\\.|[^()|\\[\]+*?{}^$])`;
const RULES: { pattern: RegExp; replace: string }[] = [
  // (X+)+ -> X+
  { pattern: new RegExp(String.raw`\((${ATOM})\+\)\+`, 'g'), replace: '$1+' },
  // (X+Y?)+ -> X+(YX+)*Y?  (unambiguous, and it matches the same strings)
  {
    pattern: new RegExp(String.raw`\((${ATOM})\+(${ATOM})\?\)\+`, 'g'),
    replace: '$1+($2$1+)*$2?',
  },
];
const BACKREFERENCE = /\\[1-9]|\\k</;

/**
 * Rule-based rewrites of nested quantifiers: each rule applied everywhere, then all rules
 * together. A pattern with backreferences gets none (removing a group renumbers the others).
 */
export function suggestRewrites(source: string): string[] {
  if (BACKREFERENCE.test(source)) return [];
  const candidates = RULES.map(({ pattern, replace }) => source.replace(pattern, replace));
  candidates.push(
    RULES.reduce((text, { pattern, replace }) => text.replace(pattern, replace), source),
  );
  return [...new Set(candidates)].filter((candidate) => candidate !== source);
}

/**
 * Checks a rewrite: `linear` when recheck finds it safe, `sameMatches` when it matches exactly the
 * samples the original matches. Samples are run on this thread, so they must be short.
 */
export async function verifyRewrite(
  original: string,
  candidate: string,
  flags: string,
  samples: readonly string[],
): Promise<{ linear: boolean; sameMatches: boolean; mismatches: string[] }> {
  const linear = (await analyzeRegex(candidate, flags)).status === 'safe';
  const before = new RegExp(original, flags.replace(/[gy]/g, ''));
  const after = new RegExp(candidate, flags.replace(/[gy]/g, ''));
  const mismatches = samples.filter((sample) => before.test(sample) !== after.test(sample));
  return { linear, sameMatches: mismatches.length === 0, mismatches };
}
