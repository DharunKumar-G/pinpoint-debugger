// Naming and similarity heuristics for suspicious packages.
//
// Paper:   J. Spracklen et al., "We Have a Package for You! A Comprehensive Analysis of Package
//          Hallucinations by Code Generating LLMs", USENIX Security 2025.
// Source:  slopcheck 0.6.1 (PyPI), slopcheck/detect.py: HALLUCINATION_PREFIXES,
//          HALLUCINATION_SUFFIXES, _check_hallucination_pattern, _levenshtein, _find_similar.
// License: MIT. Copyright (c) 2026 ToxSec. The full MIT notice is in THIRD_PARTY_NOTICES.md.
// Ported to TypeScript for Pinpoint. Changes: npm only; the popular list comes from
// data/popular-npm.json; a near name must also be within a third of the name's length, so short
// names (ms, ws) are not near each other.

/** Name starts LLMs often put in front of a real package name. */
export const HALLUCINATION_PREFIXES = [
  'easy-',
  'simple-',
  'quick-',
  'fast-',
  'auto-',
  'smart-',
  'py-',
  'python-',
  'node-',
  'go-',
  'rust-',
  'ai-',
  'gpt-',
  'llm-',
  'ml-',
  'openai-',
  'langchain-',
];

/** Name ends LLMs often put after a real package name. */
export const HALLUCINATION_SUFFIXES = [
  '-helper',
  '-helpers',
  '-utils',
  '-util',
  '-tools',
  '-tool',
  '-wrapper',
  '-client',
  '-sdk',
  '-api',
  '-lib',
  '-ai',
  '-gpt',
  '-llm',
  '-ml',
  '-openai',
  '-easy',
  '-simple',
  '-fast',
  '-plus',
  '-pro',
  '-lite',
  '-extra',
  '-extended',
  '-enhanced',
  '-advanced',
];

/** Why a name looks like LLM output (a buzzy prefix or suffix on something), or undefined. */
export function hallucinationPattern(name: string): string | undefined {
  const lower = name.toLowerCase().replace(/^@[^/]+\//, '');
  for (const prefix of HALLUCINATION_PREFIXES) {
    if (lower.startsWith(prefix) && lower.length - prefix.length > 2) {
      return `the name starts with "${prefix}", a common pattern in made-up names`;
    }
  }
  for (const suffix of HALLUCINATION_SUFFIXES) {
    if (lower.endsWith(suffix) && lower.length - suffix.length > 2) {
      return `the name ends with "${suffix}", a common pattern in made-up names`;
    }
  }
  return undefined;
}

/** Textbook Levenshtein distance. */
export function levenshtein(a: string, b: string): number {
  if (a.length < b.length) return levenshtein(b, a);
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 0; i < a.length; i += 1) {
    const current = [i + 1];
    for (let j = 0; j < b.length; j += 1) {
      const cost = a[i] === b[j] ? 0 : 1;
      current.push(
        Math.min((current[j] ?? 0) + 1, (previous[j + 1] ?? 0) + 1, (previous[j] ?? 0) + cost),
      );
    }
    previous = current;
  }
  return previous[b.length] ?? 0;
}

/**
 * The closest popular name 1 or 2 edits away (and within a third of the name's length), or
 * undefined. A popular name is never near itself; ties go to the earlier (more popular) name.
 */
export function nearPopularName(name: string, popular: readonly string[]): string | undefined {
  const lower = name.toLowerCase();
  if (popular.some((known) => known.toLowerCase() === lower)) return undefined;
  let best: { name: string; distance: number } | undefined;
  for (const known of popular) {
    const distance = levenshtein(lower, known.toLowerCase());
    if (distance === 0 || distance > 2 || distance * 3 > lower.length) continue;
    if (best === undefined || distance < best.distance) best = { name: known, distance };
  }
  return best?.name;
}
