import type { RankedLine } from '@pinpoint/core';

export type SuspectItem = {
  label: string;
  description: string;
  file: string;
  line: number;
  tooltip: string;
};

/** The top suspects for the tree view, in rank order: "fn · file.ts:line", the score, the reasons. */
export function suspectItems(ranked: readonly RankedLine[], limit = 10): SuspectItem[] {
  return ranked.slice(0, limit).map((suspect) => {
    const where = `${suspect.file.split('/').at(-1) ?? suspect.file}:${suspect.line}`;
    return {
      label: suspect.fn === undefined ? where : `${suspect.fn} · ${where}`,
      description: suspect.score.toFixed(3),
      file: suspect.file,
      line: suspect.line,
      tooltip: [`${suspect.file}:${suspect.line}`, ...suspect.reasons].join('\n'),
    };
  });
}
