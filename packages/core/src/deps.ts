// Injected sources of time and randomness. Algorithm code takes these as parameters;
// only the CLI edge passes systemClock.

export interface Clock {
  now(): number;
}

/** Returns numbers in [0, 1). */
export interface Rng {
  next(): number;
}

export const systemClock: Clock = { now: () => Date.now() };

/** The first call returns `start`; each later call returns the previous value plus `stepMs`. */
export function fixedClock(start: number, stepMs = 0): Clock {
  let next = start;
  return {
    now() {
      const value = next;
      next += stepMs;
      return value;
    },
  };
}

/** mulberry32: gives the same sequence for a seed on every platform. */
export function seededRng(seed: number): Rng {
  let state = seed >>> 0;
  return {
    next() {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
  };
}
