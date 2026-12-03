import { type CaseStore, PinpointError, type Rng, seededRng } from '@pinpoint/core';
import {
  buildContext,
  type Candidate,
  type CassetteMode,
  type GateFn,
  loadProjectConfig,
  type ModelProvider,
  providerFromSpec,
  repairLadder,
  withCassette,
} from '@pinpoint/repair';
import { type GateContext, runGates, writePatch } from '@pinpoint/repair/gates';
import type { CliIO } from '../main';

export type FixRun = {
  /** "provider:model" (default anthropic, i.e. claude-opus-5-5). */
  model?: string | undefined;
  strategy?: 'single' | 'best-of-n' | 'rsa' | undefined;
  N?: number | undefined;
  K?: number | undefined;
  T?: number | undefined;
  seed?: number | undefined;
  cassette?: string | undefined;
  cassetteMode?: CassetteMode | undefined;
};

/** Injection points for tests; production builds both from the run and the project config. */
export type FixDeps = { provider?: ModelProvider; gates?: GateFn; rng?: Rng };

const DEFAULT_MODEL = 'anthropic';

/**
 * `pinpoint fix`: drafts patches with a model (single shot, best of N, Verified RSA) and checks
 * each with the eight gates in a throwaway worktree. Every candidate is saved under patches/.
 * Exit 0 when a patch is all green, 1 otherwise.
 */
export async function fixCommand(
  store: CaseStore,
  id: string,
  io: CliIO,
  run: FixRun,
  deps: FixDeps = {},
): Promise<number> {
  const handle = await store.get(id);
  const ctx = await buildContext(handle, io.cwd);
  let provider = deps.provider ?? providerFromSpec(run.model ?? DEFAULT_MODEL);
  if (run.cassette !== undefined) {
    provider = withCassette(provider, run.cassette, run.cassetteMode ?? 'auto');
  }
  let gates = deps.gates;
  if (gates === undefined) {
    const gateCtx: GateContext = { root: io.cwd, handle, config: await loadProjectConfig(io.cwd) };
    gates = (edits) => runGates({ edits }, gateCtx);
  }
  const result = await repairLadder(ctx, provider, gates, {
    strategy: run.strategy ?? 'rsa',
    N: run.N ?? 4,
    K: run.K ?? 2,
    T: run.T ?? 2,
    rng: deps.rng ?? seededRng(run.seed ?? 1),
    onCandidate: async (candidate) => {
      await writePatch(handle, candidate.patch, candidate.report);
      io.stdout.write(`${line(candidate)}\n`);
    },
  });
  const best = result.best;
  if (best?.report.allGreen) {
    io.stdout.write(
      `all green: ${best.patch.id} (${result.candidates.length} candidate(s)); diff in .pinpoint/cases/${handle.id}/patches/${best.patch.id}.diff\n`,
    );
    return 0;
  }
  throw new PinpointError(
    'E_NO_FIX',
    `no all-green patch after ${result.candidates.length} candidate(s)${best ? `; closest: ${best.patch.id}` : ''}`,
  );
}

/** "p1a2b3c4d  rsa r1  1✓ 2✓ 3✓ 4✓ 5✓ 6✓ 7✓ 8✗". */
function line(candidate: Candidate): string {
  const { patch, report } = candidate;
  const where = `${patch.origin}${patch.round === undefined ? '' : ` r${patch.round}`}`;
  const gates = report.results.map((r) => `${r.gate}${r.pass ? '✓' : '✗'}`).join(' ');
  return `${patch.id}\t${where}\t${gates}`;
}
