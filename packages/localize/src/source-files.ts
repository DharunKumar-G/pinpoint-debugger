import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type FunctionSpan, functionSpans } from './functions';

export type SourceFile = { lines: string[]; spans: FunctionSpan[] };

/**
 * Reads project files once each, with their named functions. A file that can't be read (deleted
 * since the run, or not a text file) has no lines and no functions.
 */
export function sourceFiles(root: string): (file: string) => Promise<SourceFile> {
  const cache = new Map<string, Promise<SourceFile>>();
  return (file) => {
    let known = cache.get(file);
    if (known === undefined) {
      known = readFile(join(root, file), 'utf8').then(
        (text) => ({ lines: text.split(/\r?\n/), spans: functionSpans(text, file) }),
        () => ({ lines: [], spans: [] }),
      );
      cache.set(file, known);
    }
    return known;
  };
}
