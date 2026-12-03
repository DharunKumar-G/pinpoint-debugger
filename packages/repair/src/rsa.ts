// Verified RSA and the repair ladder.
// Recursive Self-Aggregation: Venkatraman et al., "Recursive Self-Aggregation Unlocks Deep Thinking
// in Large Language Models", 2025, https://arxiv.org/abs/2509.26626. Reimplemented for Pinpoint from
// the paper (its official code has no license). Pinpoint's change ("Verified"): every candidate goes
// through the eight gates, the merge prompt carries their verdicts, and the loop stops at the first
// all-green patch.
import type { GateReport, Patch, Rng } from '@pinpoint/core';
import type { ModelProvider, ModelRequest } from '@pinpoint/llm';
import type { RepairContext } from './context';
import { parseEdits } from './edits';
import { patchIdOf, rejectedReport } from './gates/run';
import { draftPrompt, mergePrompt } from './prompts';
import type { Edit } from './workspace/worktree';

/** Applies edits in a worktree and runs the gates (runGates in production, a fake in tests). */
export type GateFn = (edits: readonly Edit[]) => Promise<{ diff: string; report: GateReport }>;

export type Candidate = { patch: Patch; report: GateReport; edits?: Edit[] };

export type RsaOptions = {
  /** Population size (paper default 16). */
  N: number;
  /** Parents per merge (paper default 4). */
  K: number;
  /** Aggregation rounds (paper default 10). */
  T: number;
  rng: Rng;
  onCandidate?: (candidate: Candidate) => void | Promise<void>;
};

export type RepairResult = {
  /** The first all-green candidate, else the one passing most gates (earliest on ties). */
  best: Candidate | undefined;
  candidates: Candidate[];
};

type Origin = { origin: Patch['origin']; round?: number; parents?: string[] };

/** One model call, parsed and gated. A reply that does not parse is a gate-1 failure. */
async function attempt(
  provider: ModelProvider,
  request: ModelRequest,
  gates: GateFn,
  origin: Origin,
  onCandidate: RsaOptions['onCandidate'],
): Promise<Candidate> {
  const text = await provider.complete(request);
  let candidate: Candidate;
  try {
    const edits = parseEdits(text);
    const { diff, report } = await gates(edits);
    candidate = { patch: { id: report.patchId, diff, ...origin }, report, edits };
  } catch (error) {
    if (!(error instanceof Error) || !('code' in error) || typeof error.code !== 'string')
      throw error;
    if (!/^E_(REPLY|EDIT)_/.test(error.code)) throw error;
    const id = patchIdOf(text);
    candidate = {
      patch: { id, diff: '', ...origin },
      report: rejectedReport(id, `${error.code}: ${error.message}`),
    };
  }
  await onCandidate?.(candidate);
  return candidate;
}

/**
 * Verified RSA: an initial population of N drafts (or `initial`), then T rounds in which each of N
 * new candidates merges K parents sampled from the previous population. Stops at the first
 * all-green candidate.
 */
export async function verifiedRsa(
  ctx: RepairContext,
  provider: ModelProvider,
  gates: GateFn,
  opts: RsaOptions & { initial?: Candidate[] },
): Promise<RepairResult> {
  const all: Candidate[] = [...(opts.initial ?? [])];
  const done = () => ({ best: bestOf(all), candidates: all });
  if (all.some((c) => c.report.allGreen)) return done();

  let population: Candidate[] = [...all];
  for (let i = population.length; i < opts.N; i += 1) {
    const c = await attempt(
      provider,
      draftPrompt(ctx, i, opts.N),
      gates,
      { origin: 'rsa', round: 0 },
      opts.onCandidate,
    );
    all.push(c);
    population.push(c);
    if (c.report.allGreen) return done();
  }
  for (let round = 1; round <= opts.T; round += 1) {
    const next: Candidate[] = [];
    for (let i = 0; i < opts.N; i += 1) {
      const parents = sample(population, opts.K, opts.rng);
      const c = await attempt(
        provider,
        mergePrompt(ctx, parents),
        gates,
        { origin: 'rsa', round, parents: parents.map((p) => p.patch.id) },
        opts.onCandidate,
      );
      all.push(c);
      next.push(c);
      if (c.report.allGreen) return done();
    }
    population = next;
  }
  return done();
}

export type LadderOptions = RsaOptions & { strategy: 'single' | 'best-of-n' | 'rsa' };

/**
 * Single shot, then best of N, then Verified RSA seeded with the best-of-N drafts; stops at the
 * first all-green patch or after the rung `strategy` names.
 */
export async function repairLadder(
  ctx: RepairContext,
  provider: ModelProvider,
  gates: GateFn,
  opts: LadderOptions,
): Promise<RepairResult> {
  const single = await attempt(
    provider,
    draftPrompt(ctx, 0, 1),
    gates,
    { origin: 'single' },
    opts.onCandidate,
  );
  const all = [single];
  if (single.report.allGreen || opts.strategy === 'single')
    return { best: bestOf(all), candidates: all };

  const drafts: Candidate[] = [];
  for (let i = 0; i < opts.N; i += 1) {
    const c = await attempt(
      provider,
      draftPrompt(ctx, i, opts.N),
      gates,
      { origin: 'best-of-n' },
      opts.onCandidate,
    );
    drafts.push(c);
    all.push(c);
    if (c.report.allGreen || (opts.strategy === 'best-of-n' && i === opts.N - 1)) {
      return { best: bestOf(all), candidates: all };
    }
  }
  const rsa = await verifiedRsa(ctx, provider, gates, { ...opts, initial: drafts });
  const merged = [single, ...rsa.candidates];
  return { best: bestOf(merged), candidates: merged };
}

/** K distinct members (all when K >= size), by a partial Fisher-Yates shuffle with `rng`. */
function sample<T>(items: readonly T[], k: number, rng: Rng): T[] {
  const pool = [...items];
  const n = Math.min(k, pool.length);
  for (let i = 0; i < n; i += 1) {
    const j = i + Math.floor(rng.next() * (pool.length - i));
    [pool[i], pool[j]] = [pool[j] as T, pool[i] as T];
  }
  return pool.slice(0, n);
}

function bestOf(candidates: readonly Candidate[]): Candidate | undefined {
  let best: Candidate | undefined;
  let bestScore = -1;
  for (const c of candidates) {
    if (c.report.allGreen) return c;
    const score = c.report.results.filter((r) => r.pass).length;
    if (score > bestScore) {
      best = c;
      bestScore = score;
    }
  }
  return best;
}
