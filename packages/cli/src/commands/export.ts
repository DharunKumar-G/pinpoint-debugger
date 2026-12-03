import { relative } from 'node:path';
import { type CaseStore, toPosix } from '@pinpoint/core';
import { writeRepro } from '@pinpoint/report';
import type { CliIO } from '../main';

/** Writes the case's regression test and prints its path, relative to the working directory. */
export async function exportCommand(
  store: CaseStore,
  id: string,
  io: CliIO,
  kind: 'http' | 'playwright',
): Promise<number> {
  const file = await writeRepro(await store.get(id), kind);
  io.stdout.write(`${toPosix(relative(io.cwd, file))}\n`);
  return 0;
}
