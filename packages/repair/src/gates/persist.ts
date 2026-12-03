import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { CaseHandle, GateReport, Patch } from '@pinpoint/core';

/** Saves a patch and its gate report: patches/<id>.json, patches/<id>.diff, patches/<id>.gates.json. */
export async function writePatch(
  handle: CaseHandle,
  patch: Patch,
  report: GateReport,
): Promise<void> {
  await handle.write(`patches/${patch.id}.json`, patch);
  await handle.write(`patches/${patch.id}.gates.json`, report);
  await writeFile(join(handle.dir, 'patches', `${patch.id}.diff`), patch.diff, 'utf8');
}
