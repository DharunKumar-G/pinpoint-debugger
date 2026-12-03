// Spectrum-based fault localization scores (registry entry sbfl-ochiai: reimplemented, locked by
// parity vectors from debuggingbook 1.3.2 in bench/parity/sbfl-ochiai).
// Ochiai: Abreu, Zoeteweij and van Gemund, 2007. Tarantula: Jones and Harrold, ASE 2005.

/**
 * Ochiai suspiciousness: ef / sqrt(F * (ef + ep)), where ef and ep count the failing and passing
 * runs that executed the line and F counts all failing runs. 0 when the denominator is 0.
 */
export function ochiai(ef: number, ep: number, F: number): number {
  const denominator = Math.sqrt(F * (ef + ep));
  return denominator === 0 ? 0 : ef / denominator;
}

/**
 * Tarantula suspiciousness: (ef/F) / (ef/F + ep/P). A fraction whose divisor is 0 counts as 0,
 * and a line no failing run executed scores 0.
 */
export function tarantula(ef: number, ep: number, F: number, P: number): number {
  if (ef === 0) return 0;
  const failed = F === 0 ? 0 : ef / F;
  const passed = P === 0 ? 0 : ep / P;
  return failed + passed === 0 ? 0 : failed / (failed + passed);
}
