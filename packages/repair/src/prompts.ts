// Prompts for drafting and merging patches. Written for Pinpoint from the RSA paper's description
// (Venkatraman et al., 2025); no prompt text is copied from another project. Every prompt is a
// pure function of its inputs, so cassettes recorded once replay exactly.
import { type GateReport, type Patch, stableStringify } from '@pinpoint/core';
import type { ModelRequest } from '@pinpoint/llm';
import type { RepairContext } from './context';
import type { Edit } from './workspace/worktree';

export const REPAIR_SYSTEM = [
  'You fix bugs in web applications. You are given evidence gathered by a debugger: the failure',
  'signature, the shortest request sequence that reproduces it, the most suspicious source lines',
  'with their code, and any static-check findings.',
  '',
  'Reply with JSON only, in this shape:',
  '{"edits": [{"file": "<path from the evidence>", "search": "<exact text>", "replace": "<new text>"}],',
  ' "rationale": "<one or two sentences>"}',
  '',
  'Rules:',
  '- "search" must be copied exactly from the code shown (spaces included) and appear once in the file.',
  '- Fix the cause, not the symptom: never catch and hide the error, never answer an error with a',
  '  success, never delete the feature or the route, never special-case only the recorded input.',
  '- Keep the change small and in the style of the surrounding code.',
  '',
  'Your patch is checked by eight automatic gates: it must apply and type-check; the reproducing',
  'requests and the full recording must pass; requests that passed before must give the same',
  'responses; existing tests must pass; no new static-check findings; no swallowed errors or large',
  'deletions; nearby input values must not crash.',
].join('\n');

function evidence(ctx: RepairContext): string {
  return `Evidence (JSON):\n${stableStringify(ctx)}`;
}

/** Candidate `attempt` (0-based) of `of` independent drafts. */
export function draftPrompt(ctx: RepairContext, attempt: number, of: number): ModelRequest {
  const which =
    of > 1
      ? `This is independent attempt ${attempt + 1} of ${of}; other attempts are made separately.`
      : 'Propose your best fix.';
  return {
    system: REPAIR_SYSTEM,
    messages: [{ role: 'user', content: `${evidence(ctx)}\n\n${which}` }],
  };
}

export type ParentPatch = { patch: Patch; report: GateReport; edits?: readonly Edit[] };

/** Verified RSA's aggregation step: improve on K earlier candidates, given what the gates said. */
export function mergePrompt(ctx: RepairContext, parents: readonly ParentPatch[]): ModelRequest {
  const shown = parents.map((parent, i) => {
    const body =
      parent.patch.diff !== ''
        ? `\`\`\`diff\n${parent.patch.diff}\`\`\``
        : `(did not apply) edits:\n\`\`\`json\n${stableStringify(parent.edits ?? [])}\`\`\``;
    const gates = parent.report.results
      .map(
        (r) =>
          `- gate ${r.gate} ${r.name}: ${r.pass ? 'pass' : 'FAIL'}${r.detail ? ` (${r.detail.replaceAll('\n', '; ')})` : ''}`,
      )
      .join('\n');
    return `### Candidate ${i + 1} (${parent.patch.id})\n${body}\nGate results:\n${gates}`;
  });
  return {
    system: REPAIR_SYSTEM,
    messages: [
      {
        role: 'user',
        content: [
          evidence(ctx),
          '',
          `Here are ${parents.length} candidate patches and what the gates said about each.`,
          'Combine what works in them and fix what the gates rejected, to produce one better patch',
          'that passes every gate. Edits are against the original code, not against a candidate.',
          '',
          ...shown,
        ].join('\n'),
      },
    ],
  };
}
