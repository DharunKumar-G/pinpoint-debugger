export { checkApis } from './api/check-apis';
export { checkPackages, type PackageCheckInput } from './packages/check-packages';
export {
  HALLUCINATION_PREFIXES,
  HALLUCINATION_SUFFIXES,
  hallucinationPattern,
  levenshtein,
  nearPopularName,
} from './packages/heuristics';
export { importedPackages, type PackageUse, packageName } from './packages/imports';
export { loadPopularNpm } from './packages/popular';
export { npmRegistryClient, type Packument, type RegistryClient } from './packages/registry';
export { checkRedos, type RedosOptions } from './redos';
export { analyzeRegex, type RegexAnalysis, type RegexAttack } from './regex/analyze';
export { findRegexes, type RegexSite } from './regex/find';
export { suggestRewrites, verifyRewrite } from './regex/rewrite';
export { classifyCurve, type TimingCurve, timeRegex } from './regex/time';
export { loadTypeScript } from './ts-api';
