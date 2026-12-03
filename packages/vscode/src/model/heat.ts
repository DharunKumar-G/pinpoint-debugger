/** From cool to hot: five background colors for suspiciousness scores. */
const BUCKETS = [
  'rgba(59, 130, 246, 0.12)',
  'rgba(20, 184, 166, 0.16)',
  'rgba(234, 179, 8, 0.20)',
  'rgba(249, 115, 22, 0.24)',
  'rgba(239, 68, 68, 0.30)',
];

/** The heatmap color of a score in [0, 1]: five equal buckets, values outside clamped. */
export function heatColor(score: number): string {
  const clamped = Math.min(1, Math.max(0, Number.isFinite(score) ? score : 0));
  const bucket = Math.min(BUCKETS.length - 1, Math.floor(clamped * BUCKETS.length));
  return BUCKETS[bucket] ?? BUCKETS[0] ?? '';
}
