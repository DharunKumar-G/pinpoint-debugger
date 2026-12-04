import { PinpointError } from '@pinpoint/core';

/** One `@@` block of a unified (git) diff, with the header lines of the file it belongs to. */
export type Hunk = {
  /** The file's path after the change (before it, for a deleted file), POSIX. */
  file: string;
  /** "diff --git ..." through "+++ ...", shared by every hunk of the file. */
  fileHeader: string[];
  /** "@@ -a,b +c,d @@ context"; "" for a file change with no hunk (a rename or mode change). */
  header: string;
  /** The hunk's body lines (" ", "-", "+" and "\ No newline at end of file"). */
  lines: string[];
};

const HEADER = /^@@ -(\d+)(,\d+)? \+(\d+)(,\d+)? @@(.*)$/;

/** Splits a git diff into its hunks, in order. A binary file change throws E_BINARY_DIFF. */
export function splitHunks(diff: string): Hunk[] {
  const lines = diff.split('\n');
  if (lines.at(-1) === '') lines.pop();
  const hunks: Hunk[] = [];
  let fileHeader: string[] = [];
  let file = '';
  let current: Hunk | undefined;
  let fileHunks = 0;
  const closeFile = () => {
    if (fileHeader.length > 0 && fileHunks === 0) {
      if (
        fileHeader.some((line) => line.startsWith('Binary files ') || line === 'GIT binary patch')
      ) {
        throw new PinpointError('E_BINARY_DIFF', `${file} is a binary change; bisect needs text`);
      }
      hunks.push({ file, fileHeader, header: '', lines: [] });
    }
  };
  for (const line of lines) {
    if (line.startsWith('diff --git ')) {
      closeFile();
      fileHeader = [line];
      file = /^diff --git a\/(.*) b\/(.*)$/.exec(line)?.[2] ?? line;
      current = undefined;
      fileHunks = 0;
    } else if (line.startsWith('@@ ')) {
      current = { file, fileHeader, header: line, lines: [] };
      hunks.push(current);
      fileHunks += 1;
    } else if (current !== undefined) {
      current.lines.push(line);
    } else {
      fileHeader.push(line);
      if (line.startsWith('+++ ') && line !== '+++ /dev/null') file = stripPrefix(line.slice(4));
      if (line.startsWith('--- ') && line !== '--- /dev/null' && file === '') {
        file = stripPrefix(line.slice(4));
      }
    }
  }
  closeFile();
  return hunks;
}

/**
 * The diff of some hunks: each file's header once, at its first hunk, then its hunks in the given
 * order. New-side line numbers are recomputed from the hunks included before it in the same file,
 * so the patch applies cleanly without the left-out hunks.
 */
export function joinHunks(hunks: readonly Hunk[]): string {
  const byFile = new Map<string[], Hunk[]>();
  for (const hunk of hunks) {
    const list = byFile.get(hunk.fileHeader);
    if (list === undefined) byFile.set(hunk.fileHeader, [hunk]);
    else list.push(hunk);
  }
  const out: string[] = [];
  for (const [fileHeader, list] of byFile) {
    out.push(...fileHeader);
    let delta = 0;
    for (const hunk of list) {
      if (hunk.header === '') continue;
      const match = HEADER.exec(hunk.header);
      if (match === null) {
        throw new PinpointError('E_BAD_HUNK', `not a hunk header: ${hunk.header}`);
      }
      const [, oldStart, oldCount, , newCount, rest] = match;
      const oldLines = count(oldCount);
      const newLines = count(newCount);
      const start = Number(oldStart) + delta + (oldLines === 0 ? 1 : 0) - (newLines === 0 ? 1 : 0);
      out.push(
        `@@ -${oldStart}${oldCount ?? ''} +${start}${newCount ?? ''} @@${rest}`,
        ...hunk.lines,
      );
      delta += newLines - oldLines;
    }
  }
  return out.length === 0 ? '' : `${out.join('\n')}\n`;
}

/** A hunk header's count ("," + n, or absent for 1). */
function count(text: string | undefined): number {
  return text === undefined ? 1 : Number(text.slice(1));
}

function stripPrefix(path: string): string {
  return path.replace(/^[ab]\//, '');
}
