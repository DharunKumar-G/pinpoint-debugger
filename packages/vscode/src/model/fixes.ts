import type { GateReport, Patch } from '@pinpoint/core';

export type FixItem = { patchId: string; label: string; description: string; detail: string };

/**
 * QuickPick items for "Apply verified fix": only patches that passed all eight gates, each with
 * where it came from, the files it changes, and its gate checklist. AI-made code is offered only
 * after the deterministic gates said yes.
 */
export function fixItems(patches: readonly { patch: Patch; report: GateReport }[]): FixItem[] {
  return patches
    .filter(({ report }) => report.allGreen && report.results.length === 8)
    .map(({ patch, report }) => {
      const origin =
        patch.round === undefined ? patch.origin : `${patch.origin} round ${patch.round}`;
      return {
        patchId: patch.id,
        label: patch.id,
        description: [origin, ...filesOf(patch.diff)].join(' · '),
        detail: report.results.map((r) => `${r.pass ? '✓' : '✗'}${r.gate}`).join(' '),
      };
    });
}

function filesOf(diff: string): string[] {
  return [...diff.matchAll(/^\+\+\+ b\/(.+)$/gm)].map((match) => match[1] ?? '').sort();
}
