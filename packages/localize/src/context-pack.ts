import type { RankedLine } from '@pinpoint/core';
import { innermostSpan } from './functions';
import { sourceFiles } from './source-files';

export type ContextEntry = { file: string; line: number; fn?: string; snippet: string };

/** Lines shown around a suspect line that is not inside a named function. */
const AROUND = 2;

/**
 * The top `k` suspects with their code, for a repair prompt: the text of the enclosing named
 * function, or the 5 lines around the line when there is none. Only files the spectrum named are
 * read, so nothing else in the project (such as an answer key) can end up in the pack.
 */
export async function contextPack(
  ranked: readonly RankedLine[],
  root: string,
  k = 5,
): Promise<ContextEntry[]> {
  const read = sourceFiles(root);
  const pack: ContextEntry[] = [];
  for (const suspect of ranked.slice(0, k)) {
    const { lines, spans } = await read(suspect.file);
    const span = innermostSpan(spans, suspect.line);
    const from = span?.startLine ?? Math.max(1, suspect.line - AROUND);
    const to = span?.endLine ?? Math.min(lines.length, suspect.line + AROUND);
    const fn = span?.name ?? suspect.fn;
    pack.push({
      file: suspect.file,
      line: suspect.line,
      ...(fn === undefined ? {} : { fn }),
      snippet: lines.slice(from - 1, to).join('\n'),
    });
  }
  return pack;
}
